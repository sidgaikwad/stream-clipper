import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { readLibrary } from "@packages/clipper"
import { channel, clip, CLIP_PLATFORMS, CLIP_SIGNALS, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, asc, eq, ilike, or, sql } from "drizzle-orm"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { batchInput, batchResponseSchema, refused, uniqueIds, type BatchOutcome } from "@/lib/batch"
import { deleteClips } from "@/lib/clip-cleanup"
import { clipMoment } from "@/lib/clip-moment"
import { clipPath, clipValues, searchWords } from "@/lib/clips"
import {
  ApiError,
  authErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { paging, pagingFields } from "@/lib/paging"
import { shortClips, shortsAvailable } from "@/lib/short-runner"
import { escapeLike } from "@/lib/sql"
import { videoResponse, videoResponses } from "@/lib/stream"

const clipSchema = z.object({
  channelId: z.string().nullable().meta({ example: "2f0c1f0e-6f0b-4a53-9d0c-5f5f1c1f7a11" }),
  channelName: z.string().meta({ example: "xqc" }),
  createdAt: z.string().meta({ format: "date-time", example: "2026-11-03T14:22:54.000Z" }),
  durationMs: z.number().meta({ example: 49000 }),
  id: z.string().meta({ example: "9a1d6f0e-0c1b-4a53-8d0c-1f5f1c1f7a22" }),
  // Whether a Short was made from this clip: deleting it leaves the Short's video playing, but writing that Short's title and description no longer reads its chat.
  inShort: z.boolean().meta({ example: false }),
  platform: z.enum(CLIP_PLATFORMS).meta({ example: "kick" }),
  reviewReason: z.string().nullable().meta({ example: "Chat erupts after a clutch play." }),
  reviewScore: z.number().nullable().meta({ example: 8 }),
  reviewTitle: z.string().nullable().meta({ example: "He actually hit that" }),
  signal: z.enum(CLIP_SIGNALS).meta({ example: "audio" }),
  sourceOffsetMs: z.number().nullable().meta({ example: null }),
  sourceUrl: z.string().nullable().meta({ example: null }),
  spikeBaseline: z.number().meta({ example: -31.2 }),
  spikeValue: z.number().meta({ example: -19.4 }),
  startedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-11-03T14:22:05.000Z" }),
})

const momentSchema = z.object({
  durationMs: z.number().meta({ example: 55000 }),
  peakMs: z.number().meta({ example: 28500 }),
})

const listQuerySchema = z.object({
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(24),
  platform: z.enum(CLIP_PLATFORMS).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(["channelName", "createdAt", "durationMs", "reviewScore"]).default("createdAt"),
})

const sortColumns = {
  channelName: clip.channelName,
  createdAt: clip.createdAt,
  durationMs: clip.durationMs,
  reviewScore: clip.reviewScore,
}

const deleteBodySchema = batchInput({})

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

const clipColumns = {
  channelId: clip.channelId,
  channelName: clip.channelName,
  createdAt: clip.createdAt,
  durationMs: clip.durationMs,
  id: clip.id,
  platform: clip.platform,
  reviewReason: clip.reviewReason,
  reviewScore: clip.reviewScore,
  reviewTitle: clip.reviewTitle,
  signal: clip.signal,
  sourceOffsetMs: clip.sourceOffsetMs,
  sourceUrl: clip.sourceUrl,
  spikeBaseline: clip.spikeBaseline,
  spikeValue: clip.spikeValue,
  startedAt: clip.startedAt,
}

const clipsInShorts = async () => new Set((await shortClips()).flatMap((short) => short.clipIds))

type ClipRow = Pick<typeof clip.$inferSelect, keyof typeof clipColumns>

// inShort in its A to Z place among the row's own fields.
const withInShort = (
  { channelId, channelName, createdAt, durationMs, id, ...rest }: ClipRow,
  inShorts: Set<string>,
) => ({ channelId, channelName, createdAt, durationMs, id, inShort: inShorts.has(id), ...rest })

// Unset wherever clips are not on this machine's disk, and then nothing here can reach a file.
const clipsDir = () => {
  if (!env.CLIPS_DIR) throw new ApiError(404, "NOT_FOUND", "CLIPS_DIR is not set on this server")
  return env.CLIPS_DIR
}

export const clipsRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/",
    describeRoute({
      tags: ["Clips"],
      description:
        "List your clips, newest first by default. `q` finds every word in the AI title, the streamer's name or the AI's reason; `platform` narrows; `sort` orders by `createdAt`, `reviewScore`, `durationMs` or `channelName`",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.clips.$get({ query: { page: "1", perPage: "24" } }),
)`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({ data: z.object({ clips: z.array(clipSchema), ...pagingFields }) }),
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
      const { dir, page, perPage, platform, q, sort } = c.req.valid("query")
      // Every word has to turn up in the AI title, the streamer's name, or the AI's reason.
      const words = searchWords(q).map((word) => {
        const like = `%${escapeLike(word)}%`
        return or(
          ilike(clip.reviewTitle, like),
          ilike(clip.channelName, like),
          ilike(clip.reviewReason, like),
        )
      })
      const where = and(
        eq(clip.userId, c.get("user").id),
        platform ? eq(clip.platform, platform) : undefined,
        ...words,
      )

      const [rows, total] = await Promise.all([
        db
          .select(clipColumns)
          .from(clip)
          .where(where)
          .orderBy(
            sql`${sortColumns[sort]} ${sql.raw(dir === "asc" ? "asc" : "desc")} nulls last`,
            asc(clip.id),
          )
          .limit(perPage)
          .offset((page - 1) * perPage),
        db.$count(clip, where),
      ])

      const inShorts = await clipsInShorts()
      const clips = rows.map((row) => withInShort(row, inShorts))
      const data = { clips, ...paging({ page, perPage, total }) }
      return c.json({ data })
    },
  )
  .post(
    "/import",
    describeRoute({
      tags: ["Clips"],
      description:
        "Add every clip found in the server's clips folder that you do not have yet. Safe to repeat: a clip already imported is skipped",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.clips.import.$post())`,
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
                    found: z.number().meta({ example: 12 }),
                    imported: z.number().meta({ example: 3 }),
                  }),
                }),
              ),
            },
          },
        },
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      const userId = c.get("user").id
      const stored = await readLibrary(clipsDir())
      const channels = await db
        .select({ id: channel.id, name: channel.name, platform: channel.platform })
        .from(channel)
        .where(eq(channel.userId, userId))
      const channelIds = new Map(channels.map((row) => [`${row.platform}:${row.name}`, row.id]))

      const inserted = stored.length
        ? await db
            .insert(clip)
            .values(stored.map((entry) => clipValues(userId, channelIds, entry)))
            .onConflictDoNothing({ target: [clip.userId, clip.fileKey] })
            .returning({ id: clip.id })
        : []

      const data = { found: stored.length, imported: inserted.length }
      return c.json({ data })
    },
  )
  .post(
    "/delete",
    describeRoute({
      tags: ["Clips"],
      description:
        "Delete your clips by id, one outcome each. A video leaves the disk once nobody else has the clip; a Short made from one keeps playing",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.clips.delete.$post({ json: { ids: [id] } }))`,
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
      const ids = uniqueIds(c.req.valid("json").ids)
      const deleted = await deleteClips(c.get("user").id, ids)
      const results: BatchOutcome[] = ids.map((id) =>
        deleted.has(id) ? { id, ok: true } : refused(id, "NOT_FOUND", "This clip is already gone."),
      )
      return c.json({ data: { results } })
    },
  )
  .get(
    "/:id",
    describeRoute({
      tags: ["Clips"],
      description: "One of your clips, as the list shows it",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.clips[":id"].$get({ param: { id } }))`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ clip: clipSchema }) })),
            },
          },
        },
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      const [row] = await db
        .select(clipColumns)
        .from(clip)
        .where(and(eq(clip.id, c.req.param("id")), eq(clip.userId, c.get("user").id)))
        .limit(1)
      if (!row) throw new ApiError(404, "NOT_FOUND", "Not found")
      return c.json({ data: { clip: withInShort(row, await clipsInShorts()) } })
    },
  )
  .get(
    "/:id/video",
    describeRoute({
      tags: ["Clips"],
      description:
        "Stream one of your clips as MP4. Honors a Range header, which is what lets a player seek",
      responses: {
        ...videoResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      const [row] = await db
        .select({ fileKey: clip.fileKey })
        .from(clip)
        .where(and(eq(clip.id, c.req.param("id")), eq(clip.userId, c.get("user").id)))
        .limit(1)
      const path = row ? clipPath(clipsDir(), row.fileKey) : null
      const file = path ? Bun.file(path) : null
      if (!file || !(await file.exists())) throw new ApiError(404, "NOT_FOUND", "Not found")

      return videoResponse(c, file)
    },
  )
  .get(
    "/:id/moment",
    describeRoute({
      tags: ["Clips"],
      description:
        "Where one of your clips' moment is, found the way a Short's render finds it: the clip's length and the peak, in ms from its start. The Shorts editor starts each clip's stretch from it. Read once per clip and kept until the file changes",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.clips[":id"].moment.$get({ param: { id } }))`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ moment: momentSchema }) })),
            },
          },
        },
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      if (!shortsAvailable()) {
        throw new ApiError(404, "NOT_FOUND", "This server does not render Shorts.")
      }
      const id = c.req.param("id")
      const [row] = await db
        .select({ fileKey: clip.fileKey })
        .from(clip)
        .where(and(eq(clip.id, id), eq(clip.userId, c.get("user").id)))
        .limit(1)
      const path = row ? clipPath(clipsDir(), row.fileKey) : null
      if (!path || !(await Bun.file(path).exists()))
        throw new ApiError(404, "NOT_FOUND", "Not found")
      return c.json({ data: { moment: await clipMoment(id, path) } })
    },
  )
