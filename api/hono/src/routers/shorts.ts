import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { askClaude, DEFAULT_VOICE, VOICES, type VoiceId } from "@packages/clipper"
import { channel, clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq, inArray } from "drizzle-orm"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { batchInput, batchResponseSchema, refused, uniqueIds, type BatchOutcome } from "@/lib/batch"
import { clipPath } from "@/lib/clips"
import {
  ApiError,
  authErrorResponses,
  conflictErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { facecamSchema } from "@/lib/facecam"
import { MAX_HOOK_CHARS } from "@/lib/hook-text"
import { writeHookText } from "@/lib/hook-writer"
import { paging, pagingFields } from "@/lib/paging"
import {
  basicCopy,
  copyPrompt,
  copySchema,
  finishCopy,
  isNonAnswer,
  type ClaudeCopy,
} from "@/lib/publish-copy"
import { copyClips, whyNoAi, writeVoiceover } from "@/lib/short-copy"
import {
  enqueueShort,
  findShort,
  listBackgrounds,
  listShorts,
  removeShort,
  shortsAvailable,
  shortThumbnail,
  shortVideo,
} from "@/lib/short-runner"
import { chooseThumbnail, makeShortThumbnails } from "@/lib/short-thumbnails"
import {
  editNames,
  filterShorts,
  MAX_ENTRIES,
  MAX_LENGTH_SECONDS,
  MIN_LENGTH_SECONDS,
  savedFacecam,
  SHORT_EDITS,
  SHORT_SORTS,
  SHORT_STATUSES,
  SHORT_TEMPLATES,
  shortProblem,
  sortShorts,
  THUMBNAIL_LAYOUTS,
  type ShortJob,
  type ShortThumbnails,
} from "@/lib/shorts"
import { videoResponse, videoResponses } from "@/lib/stream"
import { MAX_LINE_WORDS } from "@/lib/voiceover"

const VOICE_IDS = VOICES.map((voice) => voice.id) as [VoiceId, ...VoiceId[]]

const thumbnailsSchema = z.object({
  chosen: z.number().int().nullable().meta({ example: 1 }),
  items: z.array(
    z.object({
      atMs: z.number().meta({ example: 31250 }),
      layout: z.enum(THUMBNAIL_LAYOUTS).meta({ example: "cover" }),
      text: z.string().meta({ example: "CHAT LOST IT" }),
    }),
  ),
  madeAt: z.string().meta({ format: "date-time", example: "2026-12-05T10:40:00.000Z" }),
  reason: z
    .string()
    .nullable()
    .meta({ example: "Claude is not signed in on this machine. Run claude, then /login." }),
  source: z.enum(["ai", "basic"]).meta({ example: "ai" }),
})

const shortSchema = z.object({
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-04T16:40:00.000Z" }),
  edits: z
    .array(z.enum(SHORT_EDITS))
    .meta({ example: ["captions", "coldOpen", "cuts", "hookText", "voiceover"] }),
  entryCount: z.number().meta({ example: 6 }),
  error: z.string().nullable().meta({ example: null }),
  finishedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-12-04T16:40:20.000Z" }),
  hype: z
    .object({
      channelName: z.string().meta({ example: "zackrawrr" }),
      strength: z.number().meta({ example: 10.4 }),
    })
    .nullable()
    .meta({ example: null }),
  id: z.string().meta({ example: "8c1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a44" }),
  progress: z.string().nullable().meta({ example: "Rendering place 3 of 6" }),
  status: z.enum(SHORT_STATUSES).meta({ example: "running" }),
  template: z.enum(SHORT_TEMPLATES).meta({ example: "float" }),
  thumbnails: thumbnailsSchema.nullable().meta({ example: null }),
  title: z.string().meta({ example: "Top 6 moments this week" }),
})

const listQuerySchema = z.object({
  dir: z.enum(["asc", "desc"]).default("desc"),
  // true lists only the Shorts the recorder made from hyped clips, false only the rest.
  hyped: z.enum(["false", "true"]).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(SHORT_SORTS).default("createdAt"),
})

const deleteBodySchema = batchInput({})

const choiceSchema = z.object({
  number: z.number().int().min(1).max(THUMBNAIL_LAYOUTS.length).nullable(),
})

const thumbnailParamSchema = z.object({
  id: z.string().min(1).max(64),
  number: z.coerce.number().int().min(1).max(THUMBNAIL_LAYOUTS.length),
})

// A line is held to the words a voice reads in about three seconds; the characters allow for long words.
const lineSchema = z
  .string()
  .trim()
  .max(MAX_LINE_WORDS * 16)
  .default("")

const createSchema = z.object({
  background: z.string().trim().max(200).optional(),
  edits: z
    .object({
      captions: z.boolean().default(false),
      coldOpen: z.boolean().default(false),
      cuts: z.boolean().default(false),
      // Left empty, it is written when the render starts, by Claude when it is signed in.
      hookText: z.object({ text: z.string().trim().max(MAX_HOOK_CHARS).default("") }).optional(),
      // Lines left empty are written when the render starts, by Claude when it is signed in. A countdown or a story takes a line for each clip but the one played first, in the order the clips are given; a versus takes the top side's then the bottom's.
      voiceover: z
        .object({
          intro: lineSchema,
          outro: lineSchema,
          places: z
            .array(lineSchema)
            .max(MAX_ENTRIES - 1)
            .default([]),
          voice: z.enum(VOICE_IDS).default(DEFAULT_VOICE),
        })
        .optional(),
    })
    .optional(),
  entries: z
    .array(
      z.object({
        // ranked only: a few words drawn where the camera meets the gameplay while the clip plays.
        caption: z.string().trim().max(40).optional(),
        clipId: z.string().min(1).max(64),
        endSeconds: z.number().min(0).max(3600).optional(),
        label: z.string().trim().max(40).optional(),
        startSeconds: z.number().min(0).max(3600).optional(),
      }),
    )
    .min(1)
    .max(MAX_ENTRIES),
  // facecam only: where the streamer's camera is. Left out, the box saved for the clip's streamer is used; sent, it is saved for them.
  facecam: facecamSchema.optional(),
  // One-clip templates only: how long the Short runs, cold open included. Left out, the whole clip plays, or about 15 seconds of it with fast cuts.
  lengthSeconds: z.number().int().min(MIN_LENGTH_SECONDS).max(MAX_LENGTH_SECONDS).optional(),
  secondsPerEntry: z.number().int().min(3).max(20).default(8),
  subtitle: z.string().trim().max(40).optional(),
  template: z.enum(SHORT_TEMPLATES),
  title: z.string().trim().max(80).optional(),
})

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

const unavailable = () => new ApiError(404, "NOT_FOUND", "This server does not render Shorts.")

// Named field by field: the job also carries its owner, which the reply does not document.
// Key by key, A to Z, with its time as text.
const asThumbnails = (thumbnails: ShortThumbnails) => ({
  chosen: thumbnails.chosen,
  items: thumbnails.items.map(({ atMs, layout, text }) => ({ atMs, layout, text })),
  madeAt: thumbnails.madeAt.toISOString(),
  reason: thumbnails.reason,
  source: thumbnails.source,
})

const asShort = (job: ShortJob) => ({
  createdAt: job.createdAt.toISOString(),
  edits: job.edits,
  entryCount: job.entryCount,
  error: job.error,
  finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
  hype: job.hype,
  id: job.id,
  progress: job.progress,
  status: job.status,
  template: job.template,
  thumbnails: job.thumbnails ? asThumbnails(job.thumbnails) : null,
  title: job.title,
})

const suggestionSchema = z.object({
  description: z
    .string()
    .meta({ example: "Chat could not believe it.\n\nWatch them live:\nxqc: https://kick.com/xqc" }),
  reason: z
    .string()
    .nullable()
    .meta({ example: "Claude is not signed in on this machine. Run claude, then /login." }),
  source: z.enum(["ai", "basic"]).meta({ example: "ai" }),
  tags: z.array(z.string()).meta({ example: ["xqc", "xqc clips", "stream highlights"] }),
  title: z.string().meta({ example: "xQc did not see that coming #shorts" }),
})

const hookTextRequestSchema = z.object({
  clipIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_ENTRIES),
  template: z.enum(SHORT_TEMPLATES),
  title: z.string().trim().max(80).default(""),
})

const hookTextSchema = z.object({
  text: z.string().meta({ example: "Nobody saw this shot coming" }),
  reason: z
    .string()
    .nullable()
    .meta({ example: "Claude is not signed in on this machine. Run claude, then /login." }),
  source: z.enum(["ai", "basic"]).meta({ example: "ai" }),
})

const voiceoverRequestSchema = z.object({
  clipIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_ENTRIES),
  template: z.enum(SHORT_TEMPLATES),
  title: z.string().trim().max(80).default(""),
})

const voiceoverSchema = z.object({
  intro: z.string().meta({ example: "Nobody in xqc's chat saw this coming." }),
  outro: z.string().meta({ example: "Chat is still recovering." }),
  places: z
    .array(z.string())
    .meta({ example: ["And number one, chat broke.", "Number two, he really thought he had it."] }),
  reason: z
    .string()
    .nullable()
    .meta({ example: "Claude is not signed in on this machine. Run claude, then /login." }),
  source: z.enum(["ai", "basic"]).meta({ example: "ai" }),
})

// Key by key, A to Z, so the reply reads the same whichever path wrote it.
const ordered = (suggestion: {
  description: string
  reason: string | null
  source: "ai" | "basic"
  tags: string[]
  title: string
}) => ({
  description: suggestion.description,
  reason: suggestion.reason,
  source: suggestion.source,
  tags: suggestion.tags,
  title: suggestion.title,
})

export const shortsRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/",
    describeRoute({
      tags: ["Shorts"],
      description:
        "List your Shorts, newest first by default: the finished ones and any still queued or rendering. hyped=true lists only the ones the recorder made on its own from clips where chat went crazy, hyped=false only the rest. q finds every word in the title or a hyped one's streamer; sort orders by createdAt, title or hype",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.shorts.$get({ query: {} }))`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({ data: z.object({ shorts: z.array(shortSchema), ...pagingFields }) }),
              ),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
      },
    }),
    sValidator("query", listQuerySchema, invalid),
    async (c) => {
      const { dir, hyped, page, perPage, q, sort } = c.req.valid("query")
      const all = sortShorts(
        filterShorts(await listShorts(c.get("user").id), {
          hyped: hyped === undefined ? undefined : hyped === "true",
          q,
        }),
        sort,
        dir,
      )
      const data = {
        shorts: all.slice((page - 1) * perPage, page * perPage).map(asShort),
        ...paging({ page, perPage, total: all.length }),
      }
      return c.json({ data })
    },
  )
  .get(
    "/backgrounds",
    describeRoute({
      tags: ["Shorts"],
      description:
        "List the background footage on the server, for the split template: the video files in the backgrounds folder beside the clips folder",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.shorts.backgrounds.$get())`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({
                  data: z.object({
                    backgrounds: z.array(z.string().meta({ example: "gameplay.mp4" })),
                    ...pagingFields,
                  }),
                }),
              ),
            },
          },
        },
        ...authErrorResponses,
      },
    }),
    async (c) => {
      const backgrounds = await listBackgrounds()
      const total = backgrounds.length
      const data = { backgrounds, ...paging({ page: 1, perPage: Math.max(total, 1), total }) }
      return c.json({ data })
    },
  )
  .post(
    "/",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Render a Short from a template and your clips. top, float and ranked are countdowns of 2 to 10 clips given first place first, ranked cutting each clip's camera out with the box saved for its streamer (a streamer with none has their clip fill the panel) and drawing an entry's caption where the camera meets the gameplay; story plays 2 to 4 clips back to back in the order given, each filling the frame; versus stacks 2 streamers' clips of the same moment, top first, each started at its startSeconds or 4 seconds before its moment so both land together, for secondsPerEntry seconds; full, smart, split and facecam take one clip, smart following the streamer's face as it crops to fill the frame, split also needs background footage, and facecam needs the facecam box, where the streamer's camera is in the clip, unless one was saved for that streamer (a box sent is saved for them). lengthSeconds sets how long a one-clip Short runs, cold open included, cut from around its moment (with fast cuts, the stretch kept widens until the cut version runs that long); left out, the whole clip plays, or about 15 seconds of it with fast cuts, and a clip shorter than asked plays whole. secondsPerEntry and each entry's startSeconds set the stretch a countdown or story plays of each clip, and an entry with endSeconds too plays exactly that stretch, on every template: a versus then runs for the shorter of its two sides, and a one-clip template trims to it first, with fast cuts and the cold open working inside it and lengthSeconds ignored. edits turns on fast cuts (not on a countdown or a versus), a cold open (one-clip templates), hook text over the first two seconds (written when the render starts if left empty), word-by-word captions, and an AI voiceover whose lines are written when the render starts if left empty; a countdown's or a story's voiceover also takes places, a line read as each clip starts, in the order the clips are given, for every clip but the one played first (a countdown's last place, a story's first part), and a versus's takes the top side's line then the bottom's, read once the reactions have landed. Renders run one at a time",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.shorts.$post({
    json: {
      entries: [{ clipId: first }, { clipId: second }],
      template: "float",
      title: "Top 2 moments this week",
    },
  }),
)`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ short: shortSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", createSchema, invalid),
    async (c) => {
      if (!shortsAvailable() || !env.CLIPS_DIR) throw unavailable()
      const request = c.req.valid("json")
      const userId = c.get("user").id
      const rows = await db
        .select({
          channelName: clip.channelName,
          fileKey: clip.fileKey,
          id: clip.id,
          platform: clip.platform,
        })
        .from(clip)
        .where(
          and(
            eq(clip.userId, userId),
            inArray(
              clip.id,
              request.entries.map((entry) => entry.clipId),
            ),
          ),
        )
      const byId = new Map(rows.map((row) => [row.id, row]))
      // A facecam stack's streamer, found by platform and handle like an imported clip, so a clip saved before they were tracked finds them too. Their saved box stands in for one not sent, and they keep the one that is.
      const camClip =
        request.template === "facecam" ? byId.get(request.entries[0]?.clipId ?? "") : null
      const [streamer] = camClip
        ? await db
            .select({ facecam: channel.facecam, id: channel.id })
            .from(channel)
            .where(
              and(
                eq(channel.userId, userId),
                eq(channel.platform, camClip.platform),
                eq(channel.name, camClip.channelName),
              ),
            )
        : []
      const facecam = request.facecam ?? streamer?.facecam ?? undefined
      // A ranked stack cuts each clip's camera out with the box saved for its streamer.
      const camBoxes =
        request.template === "ranked" && rows.length
          ? await db
              .select({ facecam: channel.facecam, name: channel.name, platform: channel.platform })
              .from(channel)
              .where(
                and(
                  eq(channel.userId, userId),
                  inArray(
                    channel.name,
                    rows.map((row) => row.channelName),
                  ),
                ),
              )
          : []
      const problem = shortProblem({ ...request, facecam }, await listBackgrounds())
      if (problem) throw new ApiError(400, "VALIDATION_ERROR", problem)

      const entries = []
      for (const entry of request.entries) {
        const row = byId.get(entry.clipId)
        const file = row ? clipPath(env.CLIPS_DIR, row.fileKey) : null
        if (!row || !file || !(await Bun.file(file).exists())) {
          throw new ApiError(400, "VALIDATION_ERROR", "One of the clips is not in your library.")
        }
        entries.push({
          caption: entry.caption ? entry.caption : undefined,
          endMs: entry.endSeconds === undefined ? undefined : entry.endSeconds * 1000,
          facecam: savedFacecam(camBoxes, row) ?? undefined,
          file,
          label: entry.label ? entry.label : row.channelName.replace(/^@/, ""),
          startMs: entry.startSeconds === undefined ? undefined : entry.startSeconds * 1000,
        })
      }

      if (streamer && request.facecam) {
        await db
          .update(channel)
          .set({ facecam: request.facecam })
          .where(and(eq(channel.id, streamer.id), eq(channel.userId, userId)))
      }

      const clipIds = request.entries.map((entry) => entry.clipId)
      const title = request.title ?? ""
      const job: ShortJob = {
        clipIds,
        createdAt: new Date(),
        edits: request.edits ? editNames(request.edits) : [],
        entryCount: entries.length,
        error: null,
        finishedAt: null,
        hype: null,
        id: crypto.randomUUID(),
        progress: null,
        status: "queued",
        template: request.template,
        thumbnails: null,
        title,
        userId,
      }
      const hookText = request.edits?.hookText
      const voiceover = request.edits?.voiceover
      enqueueShort(job, {
        background: request.background,
        edits: request.edits && {
          captions: request.edits.captions,
          coldOpen: request.edits.coldOpen,
          cuts: request.edits.cuts,
          hookText: hookText
            ? {
                text: async () =>
                  hookText.text
                    ? hookText.text
                    : (await writeHookText(userId, clipIds, title, request.template)).text,
              }
            : null,
          voiceover: voiceover
            ? {
                lines: async () =>
                  voiceover.intro || voiceover.outro || voiceover.places.some(Boolean)
                    ? voiceover
                    : writeVoiceover(userId, clipIds, title, request.template),
                voice: voiceover.voice,
              }
            : null,
        },
        entries,
        facecam,
        lengthMs: request.lengthSeconds === undefined ? undefined : request.lengthSeconds * 1000,
        secondsPerEntry: request.secondsPerEntry,
        subtitle: request.subtitle ? request.subtitle : entries[0]?.label,
      })
      return c.json({ data: { short: asShort(job) } })
    },
  )
  .post(
    "/hook-text",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Write the hook text for a Short from its clips: 3 to 6 words drawn big over its first two seconds. Claude writes it from the clips, their notes and their chat, with the hooks of saved viral clips' stories as examples, when the Claude CLI is signed in on this machine; otherwise a plain line is built from the clips, and reason says why",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.shorts["hook-text"].$post({
    json: { clipIds: [clipId], template: "full", title: "He did not see that coming" },
  }),
)`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ hookText: hookTextSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
      },
    }),
    sValidator("json", hookTextRequestSchema, invalid),
    async (c) => {
      const { clipIds, template, title } = c.req.valid("json")
      const written = await writeHookText(c.get("user").id, clipIds, title, template)
      return c.json({
        data: {
          hookText: { text: written.text, reason: written.reason, source: written.source },
        },
      })
    },
  )
  .post(
    "/voiceover",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Write the voiceover for a Short from its clips: a hook read over the start and a line to close on, each at most 10 words, and for a countdown or a story a line of at most 8 words read as each clip starts, in the order the clips are given, for every clip but the one played first, which opens on the hook, or for a versus a line for each side, top first. Claude writes them from the clips, their notes and their chat when the Claude CLI is signed in on this machine; otherwise plain lines are built from who is in it, and reason says why",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.shorts.voiceover.$post({
    json: { clipIds: [clipId], template: "full", title: "He did not see that coming" },
  }),
)`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ voiceover: voiceoverSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
      },
    }),
    sValidator("json", voiceoverRequestSchema, invalid),
    async (c) => {
      const { clipIds, template, title } = c.req.valid("json")
      const written = await writeVoiceover(c.get("user").id, clipIds, title, template)
      return c.json({
        data: {
          voiceover: {
            intro: written.intro,
            outro: written.outro,
            places: written.places,
            reason: written.reason,
            source: written.source,
          },
        },
      })
    },
  )
  .post(
    "/:id/suggestion",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Suggest a title, description and tags for publishing a finished Short. Claude writes them from the clips, their notes and their chat when the Claude CLI is signed in on this machine; otherwise they are put together from the clips, and reason says why. Either way the streamers are credited with links in the description",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.shorts[":id"].suggestion.$post({ param: { id } }),
)`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ suggestion: suggestionSchema }) })),
            },
          },
        },
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      const userId = c.get("user").id
      const job = await findShort(userId, c.req.param("id"))
      if (!job || job.status !== "done") throw new ApiError(404, "NOT_FOUND", "Not found")
      const clips = await copyClips(userId, job.clipIds)
      try {
        const answer = await askClaude<ClaudeCopy>(
          copyPrompt(job.title, job.template, clips),
          copySchema,
          { thinking: false },
        )
        if (isNonAnswer(answer.title) || isNonAnswer(answer.description)) {
          throw new Error("Claude wrote about missing details instead of the Short")
        }
        const suggestion = { ...finishCopy(answer, clips), reason: null, source: "ai" as const }
        return c.json({ data: { suggestion: ordered(suggestion) } })
      } catch (error) {
        const suggestion = {
          ...basicCopy(job.title, clips),
          reason: whyNoAi(error),
          source: "basic" as const,
        }
        return c.json({ data: { suggestion: ordered(suggestion) } })
      }
    },
  )
  .post(
    "/:id/thumbnails",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Make three 1080x1920 thumbnails for a finished Short from real frames around the moment in its first clip, one per layout (cover, framed, split), replacing any made before. Claude picks the frames and writes the words when the Claude CLI is signed in on this machine; otherwise the loudest, sharpest frames are used with stock words, and reason says why. The first is chosen to go up with the Short. Takes about half a minute",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.shorts[":id"].thumbnails.$post({ param: { id } }),
)`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ thumbnails: thumbnailsSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
        ...conflictErrorResponses,
      },
    }),
    async (c) => {
      if (!shortsAvailable()) throw unavailable()
      const job = await findShort(c.get("user").id, c.req.param("id"))
      if (!job || job.status !== "done") throw new ApiError(404, "NOT_FOUND", "Not found")
      const thumbnails = await makeShortThumbnails(job)
      return c.json({ data: { thumbnails: asThumbnails(thumbnails) } })
    },
  )
  .post(
    "/:id/thumbnails/choice",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Choose which of a Short's thumbnails goes up with it, counted from 1, or null for none, which leaves YouTube and Instagram to pick a frame",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.shorts[":id"].thumbnails.choice.$post({ param: { id }, json: { number: 2 } }),
)`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ thumbnails: thumbnailsSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", choiceSchema, invalid),
    async (c) => {
      const job = await findShort(c.get("user").id, c.req.param("id"))
      if (!job || job.status !== "done") throw new ApiError(404, "NOT_FOUND", "Not found")
      const thumbnails = await chooseThumbnail(job, c.req.valid("json").number)
      return c.json({ data: { thumbnails: asThumbnails(thumbnails) } })
    },
  )
  .get(
    "/:id/thumbnails/:number",
    describeRoute({
      tags: ["Shorts"],
      description: "One of a Short's thumbnails as a JPEG, counted from 1",
      responses: {
        200: { description: "The thumbnail", content: { "image/jpeg": {} } },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("param", thumbnailParamSchema, invalid),
    async (c) => {
      const { id, number } = c.req.valid("param")
      const job = await findShort(c.get("user").id, id)
      const file =
        job?.thumbnails && number <= job.thumbnails.items.length
          ? Bun.file(shortThumbnail(job.id, number))
          : null
      if (!file || !(await file.exists())) throw new ApiError(404, "NOT_FOUND", "Not found")
      // Each set of thumbnails is asked for with the time it was made, so a cached copy is never stale.
      return c.body(await file.arrayBuffer(), 200, {
        "cache-control": "private, max-age=86400",
        "content-type": "image/jpeg",
      })
    },
  )
  .get(
    "/:id/video",
    describeRoute({
      tags: ["Shorts"],
      description: "Stream one of your finished Shorts as MP4, honoring a Range header",
      responses: {
        ...videoResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      const job = await findShort(c.get("user").id, c.req.param("id"))
      const file = job && job.status === "done" ? Bun.file(shortVideo(job.id)) : null
      if (!file || !(await file.exists())) throw new ApiError(404, "NOT_FOUND", "Not found")
      return videoResponse(c, file)
    },
  )
  .post(
    "/delete",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Delete your Shorts by id, one outcome each. A Short still rendering is canceled first",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.shorts.delete.$post({ json: { ids: [id] } }))`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: { "application/json": { schema: resolver(batchResponseSchema) } },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
      },
    }),
    sValidator("json", deleteBodySchema, invalid),
    async (c) => {
      const userId = c.get("user").id
      const results: BatchOutcome[] = []
      for (const id of uniqueIds(c.req.valid("json").ids)) {
        results.push(
          (await removeShort(userId, id))
            ? { id, ok: true }
            : refused(id, "NOT_FOUND", "This Short is already gone."),
        )
      }
      return c.json({ data: { results } })
    },
  )
