import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { readLibrary } from "@packages/clipper"
import { channel, clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, asc, eq, sql } from "drizzle-orm"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { clipPath, clipValues, parseRange } from "@/lib/clips"
import {
  ApiError,
  authErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { paging, pagingFields } from "@/lib/paging"

const PLATFORMS = ["kick", "twitch", "youtube"] as const

const clipSchema = z.object({
  channelId: z.string().nullable().meta({ example: "2f0c1f0e-6f0b-4a53-9d0c-5f5f1c1f7a11" }),
  channelName: z.string().meta({ example: "xqc" }),
  createdAt: z.string().meta({ format: "date-time", example: "2026-11-03T14:22:54.000Z" }),
  durationMs: z.number().meta({ example: 49000 }),
  id: z.string().meta({ example: "9a1d6f0e-0c1b-4a53-8d0c-1f5f1c1f7a22" }),
  platform: z.enum(PLATFORMS).meta({ example: "kick" }),
  reviewReason: z.string().nullable().meta({ example: "Chat erupts after a clutch play." }),
  reviewScore: z.number().nullable().meta({ example: 8 }),
  reviewTitle: z.string().nullable().meta({ example: "He actually hit that" }),
  signal: z.enum(["audio", "chat"]).meta({ example: "audio" }),
  sourceOffsetMs: z.number().nullable().meta({ example: null }),
  sourceUrl: z.string().nullable().meta({ example: null }),
  spikeBaseline: z.number().meta({ example: -31.2 }),
  spikeValue: z.number().meta({ example: -19.4 }),
  startedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-11-03T14:22:05.000Z" }),
})

const listQuerySchema = z.object({
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(24),
  platform: z.enum(PLATFORMS).optional(),
  sort: z.enum(["createdAt", "reviewScore"]).default("createdAt"),
})

const sortColumns = {
  createdAt: clip.createdAt,
  reviewScore: clip.reviewScore,
}

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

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
      description: "List your clips, newest first by default, optionally one platform only",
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
      const { dir, page, perPage, platform, sort } = c.req.valid("query")
      const where = and(
        eq(clip.userId, c.get("user").id),
        platform ? eq(clip.platform, platform) : undefined,
      )

      const [rows, total] = await Promise.all([
        db
          .select({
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
          })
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

      const data = { clips: rows, ...paging({ page, perPage, total }) }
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
  .get(
    "/:id/video",
    describeRoute({
      tags: ["Clips"],
      description:
        "Stream one of your clips as MP4. Honors a Range header, which is what lets a player seek",
      responses: {
        200: { description: "The whole file", content: { "video/mp4": {} } },
        206: { description: "The requested byte range", content: { "video/mp4": {} } },
        ...authErrorResponses,
        ...notFoundErrorResponses,
        416: { description: "The range starts past the end of the file" },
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

      const headers = { "accept-ranges": "bytes", "content-type": "video/mp4" }
      const range = parseRange(c.req.header("range"), file.size)
      if (range === "unsatisfiable") {
        return c.body(null, 416, { ...headers, "content-range": `bytes */${file.size}` })
      }
      // Streamed rather than handed over as a Bun.file: Bun answers a sliced file that starts at byte 0 with the whole file.
      if (!range) return c.body(file.stream(), 200, headers)
      return c.body(file.slice(range.start, range.end + 1).stream(), 206, {
        ...headers,
        "content-length": String(range.end - range.start + 1),
        "content-range": `bytes ${range.start}-${range.end}/${file.size}`,
      })
    },
  )
