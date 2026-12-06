import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { VOICE_LANGUAGES } from "@packages/clipper"
import { STREAM_LANGUAGES } from "@packages/db"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { makeAutoShorts } from "@/lib/auto-shorts"
import { batchInput, batchResponseSchema, refused, uniqueIds, type BatchOutcome } from "@/lib/batch"
import { PLAN_KINDS } from "@/lib/edit-plan"
import {
  ApiError,
  authErrorResponses,
  conflictErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { writeHookText } from "@/lib/hook-writer"
import { paging, pagingFields } from "@/lib/paging"
import { writePublishCopy, writeVoiceover } from "@/lib/short-copy"
import { queueShort, shortRequestSchema } from "@/lib/short-queue"
import {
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
  filterShorts,
  MAX_ENTRIES,
  SHORT_EDITS,
  SHORT_SORTS,
  SHORT_STATUSES,
  SHORT_TEMPLATES,
  sortShorts,
  THUMBNAIL_LAYOUTS,
  type ShortJob,
  type ShortThumbnails,
} from "@/lib/shorts"
import { videoResponse, videoResponses } from "@/lib/stream"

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

const shortSchema = z.object({
  // Set on a Short the app made on its own from a suggestion: its kind and why it should hold viewers.
  auto: z
    .object({
      kind: z.enum(PLAN_KINDS).meta({ example: "countdown" }),
      reason: z
        .string()
        .meta({ example: "Three rage moments, worst last, so viewers stay for it." }),
    })
    .nullable()
    .meta({ example: null }),
  // Written once it rendered, for a Short the app made on its own; null until then and for the rest.
  copy: suggestionSchema.nullable().meta({ example: null }),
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
  id: z.string().meta({ example: "8c1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a44" }),
  progress: z.string().nullable().meta({ example: "Rendering place 3 of 6" }),
  status: z.enum(SHORT_STATUSES).meta({ example: "running" }),
  template: z.enum(SHORT_TEMPLATES).meta({ example: "float" }),
  thumbnails: thumbnailsSchema.nullable().meta({ example: null }),
  title: z.string().meta({ example: "Top 6 moments this week" }),
})

const listQuerySchema = z.object({
  // true lists only the Shorts the app made on its own, false only the rest.
  auto: z.enum(["false", "true"]).optional(),
  dir: z.enum(["asc", "desc"]).default("desc"),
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
  auto: job.auto ? { kind: job.auto.kind, reason: job.auto.reason } : null,
  copy: job.copy ? ordered(job.copy) : null,
  createdAt: job.createdAt.toISOString(),
  edits: job.edits,
  entryCount: job.entryCount,
  error: job.error,
  finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
  id: job.id,
  progress: job.progress,
  status: job.status,
  template: job.template,
  thumbnails: job.thumbnails ? asThumbnails(job.thumbnails) : null,
  title: job.title,
})

const hookTextRequestSchema = z.object({
  clipIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_ENTRIES),
  // Written in this rather than the clips' own language.
  language: z.enum(STREAM_LANGUAGES).optional(),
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
  // Written for the voice to speak in this rather than the clips' own language.
  language: z.enum(VOICE_LANGUAGES).optional(),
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
        "List your Shorts, newest first by default: the finished ones and any still queued or rendering. auto=true lists only the ones the app made on its own from your newest clips, every few hours, auto=false only the rest. q finds every word in the title; sort orders by createdAt or title",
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
      const { auto, dir, page, perPage, q, sort } = c.req.valid("query")
      const all = sortShorts(
        filterShorts(await listShorts(c.get("user").id), {
          auto: auto === undefined ? undefined : auto === "true",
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
    sValidator("json", shortRequestSchema, invalid),
    async (c) => {
      const job = await queueShort(c.get("user").id, c.req.valid("json"))
      return c.json({ data: { short: asShort(job) } })
    },
  )
  .post(
    "/auto",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Make Shorts on your own clips now, as the app does on its own every 3 hours: it plans from your newest clips that none of its Shorts use yet (at least 3, viral clips added by hand left out), queues the strongest few with every edit their template takes, and writes each one's thumbnails and title, description and tags once it renders, so it is ready to post. At most 3 a run and 9 a day. queued says how many were queued, and reason why none were, or that the plan was made without AI",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.shorts.auto.$post())`,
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
                    queued: z.number().meta({ example: 3 }),
                    reason: z
                      .string()
                      .nullable()
                      .meta({ example: "Waiting for 3 new clips; there are 1." }),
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
      const run = await makeAutoShorts(c.get("user").id)
      return c.json({ data: { queued: run.queued, reason: run.reason } })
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
      const { clipIds, language, template, title } = c.req.valid("json")
      const written = await writeHookText(c.get("user").id, clipIds, title, template, language)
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
        "Write the voiceover for a Short from its clips: a hook read over the start and a line to close on, each at most 10 words, and for a countdown or a story a line of at most 8 words read as each clip starts, in the order the clips are given, for every clip but the one played first, which opens on the hook, or for a versus a line for each side, top first. Claude writes them from the clips, their notes, their chat and what is said in them when the Claude CLI is signed in on this machine; otherwise plain lines are built from who is in it, and reason says why",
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
      const { clipIds, language, template, title } = c.req.valid("json")
      const written = await writeVoiceover(c.get("user").id, clipIds, title, template, language)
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
        "Suggest a title, description and tags for publishing a finished Short. Claude writes them from the clips, their notes, their chat and what is said in them when the Claude CLI is signed in on this machine; otherwise they are put together from the clips, and reason says why. Either way the streamers are credited with links in the description",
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
      return c.json({ data: { suggestion: ordered(await writePublishCopy(userId, job)) } })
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
