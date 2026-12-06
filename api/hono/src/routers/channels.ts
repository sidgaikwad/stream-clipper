import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import {
  channel,
  CLIP_PLATFORMS,
  db,
  STREAM_LANGUAGES,
  type FacecamBox,
  type StreamLanguage,
} from "@packages/db"
import { and, asc, eq } from "drizzle-orm"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { readChannel } from "@/lib/channels"
import {
  ApiError,
  authErrorResponses,
  conflictErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { facecamSchema } from "@/lib/facecam"
import { paging, pagingFields } from "@/lib/paging"
import { statusOf, syncRecorder } from "@/lib/recorder"
import { RECORDING_STATUSES } from "@/lib/recording"

const channelSchema = z.object({
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-04T14:22:54.000Z" }),
  enabled: z.boolean().meta({ example: true }),
  // Where the streamer's camera sits, saved by the facecam stack; null until marked.
  facecam: facecamSchema.nullable(),
  id: z.string().meta({ example: "2f0c1f0e-6f0b-4a53-9d0c-5f5f1c1f7a11" }),
  // What their Shorts are written in; null finds it from what they say.
  language: z.enum(STREAM_LANGUAGES).nullable().meta({ example: "hi-Latn" }),
  name: z.string().meta({ example: "xqc" }),
  platform: z.enum(CLIP_PLATFORMS).meta({ example: "kick" }),
  status: z.enum(RECORDING_STATUSES).meta({ example: "live" }),
})

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(100),
})

const createSchema = z.object({
  source: z.string().trim().min(1).max(200),
})

// Any of: pause or resume, set or clear (null) the facecam box, and set the language or go back to finding it (null).
const updateSchema = z
  .object({
    enabled: z.boolean().optional(),
    facecam: facecamSchema.nullable().optional(),
    language: z.enum(STREAM_LANGUAGES).nullable().optional(),
  })
  .refine(
    (body) =>
      body.enabled !== undefined || body.facecam !== undefined || body.language !== undefined,
    { message: "Send enabled, facecam, language or any of them." },
  )

const columns = {
  createdAt: channel.createdAt,
  enabled: channel.enabled,
  facecam: channel.facecam,
  id: channel.id,
  language: channel.language,
  name: channel.name,
  platform: channel.platform,
}

type ChannelRow = {
  createdAt: Date
  enabled: boolean
  facecam: FacecamBox | null
  id: string
  language: StreamLanguage | null
  name: string
  platform: (typeof CLIP_PLATFORMS)[number]
}

// Spread is safe here: the row is selected A to Z and status sorts last.
const withStatus = (row: ChannelRow) => ({ ...row, status: statusOf(row) })

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

const channelResponse = {
  200: {
    description: "OK",
    content: {
      "application/json": {
        schema: resolver(z.object({ data: z.object({ channel: channelSchema }) })),
      },
    },
  },
}

export const channelsRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/",
    describeRoute({
      tags: ["Channels"],
      description: "List the streamers you track, by platform then name",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.channels.$get({ query: {} }))`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({ data: z.object({ channels: z.array(channelSchema), ...pagingFields }) }),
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
      const where = eq(channel.userId, c.get("user").id)

      const [rows, total] = await Promise.all([
        db
          .select(columns)
          .from(channel)
          .where(where)
          .orderBy(asc(channel.platform), asc(channel.name), asc(channel.id))
          .limit(perPage)
          .offset((page - 1) * perPage),
        db.$count(channel, where),
      ])

      const data = { channels: rows.map(withStatus), ...paging({ page, perPage, total }) }
      return c.json({ data })
    },
  )
  .post(
    "/",
    describeRoute({
      tags: ["Channels"],
      description:
        "Track a streamer. Takes what the clipper takes: a bare Twitch name, kick:name, youtube:@handle, or a channel link",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.channels.$post({ json: { source: "kick:xqc" } }),
)`,
          },
        ],
      } as object),
      responses: {
        ...channelResponse,
        ...validationErrorResponses,
        ...authErrorResponses,
        ...conflictErrorResponses,
      },
    }),
    sValidator("json", createSchema, invalid),
    async (c) => {
      const parsed = readChannel(c.req.valid("json").source)
      // The unique constraint is the authority, so two adds of the same channel cannot both land; the loser gets no row back.
      const [created] = await db
        .insert(channel)
        .values({ ...parsed, userId: c.get("user").id })
        .onConflictDoNothing()
        .returning(columns)
      if (!created) {
        throw new ApiError(
          409,
          "CONFLICT",
          `You already track ${parsed.name} on ${parsed.platform}.`,
        )
      }
      await syncRecorder()
      return c.json({ data: { channel: withStatus(created) } })
    },
  )
  .patch(
    "/:id",
    describeRoute({
      tags: ["Channels"],
      description:
        "Pause or resume a streamer (a paused channel keeps its clips and is not recorded), set or clear (null) where their camera sits for the facecam stack, and set the language their Shorts are written in (hi-Latn is Hinglish) or null to find it from what they say",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.channels[":id"].$patch({ param: { id }, json: { enabled: false } }),
)`,
          },
        ],
      } as object),
      responses: {
        ...channelResponse,
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", updateSchema, invalid),
    async (c) => {
      const { enabled, facecam, language } = c.req.valid("json")
      const [updated] = await db
        .update(channel)
        .set({ enabled, facecam, language })
        .where(and(eq(channel.id, c.req.param("id")), eq(channel.userId, c.get("user").id)))
        .returning(columns)
      if (!updated) throw new ApiError(404, "NOT_FOUND", "Not found")
      await syncRecorder()
      return c.json({ data: { channel: withStatus(updated) } })
    },
  )
  .delete(
    "/:id",
    describeRoute({
      tags: ["Channels"],
      description: "Stop tracking a streamer. Its clips stay, no longer linked to a channel",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.channels[":id"].$delete({ param: { id } }))`,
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
      const [removed] = await db
        .delete(channel)
        .where(and(eq(channel.id, c.req.param("id")), eq(channel.userId, c.get("user").id)))
        .returning({ id: channel.id })
      if (!removed) throw new ApiError(404, "NOT_FOUND", "Not found")
      await syncRecorder()
      return c.json({ data: { id: removed.id } })
    },
  )
