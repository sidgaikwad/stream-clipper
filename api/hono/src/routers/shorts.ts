import { dirname, join } from "node:path"

import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { askClaude } from "@packages/clipper"
import { clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq, inArray } from "drizzle-orm"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { clipPath } from "@/lib/clips"
import {
  ApiError,
  authErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { paging, pagingFields } from "@/lib/paging"
import {
  basicCopy,
  chatSample,
  copyPrompt,
  copySchema,
  finishCopy,
  type ClaudeCopy,
  type CopyClip,
} from "@/lib/publish-copy"
import {
  enqueueShort,
  findShort,
  listBackgrounds,
  listShorts,
  removeShort,
  shortsAvailable,
  shortVideo,
} from "@/lib/short-runner"
import {
  MAX_ENTRIES,
  SHORT_STATUSES,
  SHORT_TEMPLATES,
  shortProblem,
  type ShortJob,
} from "@/lib/shorts"
import { videoResponse, videoResponses } from "@/lib/stream"
import { errorSummary } from "@/lib/vods"

const shortSchema = z.object({
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-04T16:40:00.000Z" }),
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
  title: z.string().meta({ example: "Top 6 moments this week" }),
})

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
})

const createSchema = z.object({
  background: z.string().trim().max(200).optional(),
  entries: z
    .array(
      z.object({
        clipId: z.string().min(1).max(64),
        label: z.string().trim().max(40).optional(),
        startSeconds: z.number().min(0).max(3600).optional(),
      }),
    )
    .min(1)
    .max(MAX_ENTRIES),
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
const asShort = (job: ShortJob) => ({
  createdAt: job.createdAt.toISOString(),
  entryCount: job.entryCount,
  error: job.error,
  finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
  id: job.id,
  progress: job.progress,
  status: job.status,
  template: job.template,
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

// What the clips in a Short have to say: who, where, the AI's notes, and the chat beside each clip's video. A clip removed since is left out.
const copyClips = async (userId: string, clipIds: string[]): Promise<CopyClip[]> => {
  if (!clipIds.length) return []
  const rows = await db
    .select({
      channelName: clip.channelName,
      fileKey: clip.fileKey,
      id: clip.id,
      platform: clip.platform,
      reviewReason: clip.reviewReason,
      reviewTitle: clip.reviewTitle,
    })
    .from(clip)
    .where(and(eq(clip.userId, userId), inArray(clip.id, clipIds)))
  const byId = new Map(rows.map((row) => [row.id, row]))
  const clips: CopyClip[] = []
  for (const id of clipIds) {
    const row = byId.get(id)
    if (!row) continue
    const video = env.CLIPS_DIR ? clipPath(env.CLIPS_DIR, row.fileKey) : null
    const meta = video ? Bun.file(join(dirname(video), "meta.json")) : null
    const saved =
      meta && (await meta.exists())
        ? ((await meta.json().catch(() => null)) as { chat?: { text?: string }[] } | null)
        : null
    const chat = (saved?.chat ?? []).map((message) => String(message.text ?? ""))
    clips.push({
      channelName: row.channelName,
      chat: chatSample(chat),
      platform: row.platform,
      reviewReason: row.reviewReason,
      reviewTitle: row.reviewTitle,
    })
  }
  return clips
}

const whyNoAi = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  if (/ENOENT|not found|No such file/i.test(message) && !/claude:/.test(message)) {
    return "The Claude CLI is not installed on this machine."
  }
  if (/authenticate|login|logged in|expired/i.test(message)) {
    return "Claude is not signed in on this machine. Run claude, then /login."
  }
  return `Claude could not write it: ${errorSummary(error)}`
}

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
        "List your Shorts, newest first: the finished ones and any still queued or rendering",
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
      const { page, perPage } = c.req.valid("query")
      const all = await listShorts(c.get("user").id)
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
        "Render a Short from a template and your clips. top and float are countdowns of 2 to 10 clips given first place first; full and split take one clip, and split also needs background footage. Renders run one at a time",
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
      const problem = shortProblem(request, await listBackgrounds())
      if (problem) throw new ApiError(400, "VALIDATION_ERROR", problem)

      const userId = c.get("user").id
      const rows = await db
        .select({ channelName: clip.channelName, fileKey: clip.fileKey, id: clip.id })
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
      const entries = []
      for (const entry of request.entries) {
        const row = byId.get(entry.clipId)
        const file = row ? clipPath(env.CLIPS_DIR, row.fileKey) : null
        if (!row || !file || !(await Bun.file(file).exists())) {
          throw new ApiError(400, "VALIDATION_ERROR", "One of the clips is not in your library.")
        }
        entries.push({
          file,
          label: entry.label ? entry.label : row.channelName.replace(/^@/, ""),
          startMs: entry.startSeconds === undefined ? undefined : entry.startSeconds * 1000,
        })
      }

      const job: ShortJob = {
        clipIds: request.entries.map((entry) => entry.clipId),
        createdAt: new Date(),
        entryCount: entries.length,
        error: null,
        finishedAt: null,
        id: crypto.randomUUID(),
        progress: null,
        status: "queued",
        template: request.template,
        title: request.title ?? "",
        userId,
      }
      enqueueShort(job, {
        background: request.background,
        entries,
        secondsPerEntry: request.secondsPerEntry,
        subtitle: request.subtitle ? request.subtitle : entries[0]?.label,
      })
      return c.json({ data: { short: asShort(job) } })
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
        )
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
  .delete(
    "/:id",
    describeRoute({
      tags: ["Shorts"],
      description:
        "Delete a Short and its video, stopping the render first if it is still queued or running. The clips it was made from are untouched",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.shorts[":id"].$delete({ param: { id } }))`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ id: z.string() }) })),
            },
          },
        },
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      const id = c.req.param("id")
      if (!(await removeShort(c.get("user").id, id))) {
        throw new ApiError(404, "NOT_FOUND", "Not found")
      }
      return c.json({ data: { id } })
    },
  )
