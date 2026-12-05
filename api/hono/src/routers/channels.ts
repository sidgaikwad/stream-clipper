import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { channel, CLIP_PLATFORMS, db, type FacecamBox } from "@packages/db"
import { and, asc, eq } from "drizzle-orm"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { channelFromInput } from "@/lib/channels"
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

// Either or both: pause or resume, and set or clear (null) the facecam box.
const updateSchema = z
  .object({
    enabled: z.boolean().optional(),
    facecam: facecamSchema.nullable().optional(),
  })
  .refine((body) => body.enabled !== undefined || body.facecam !== undefined, {
    message: "Send enabled, facecam or both.",
  })

const columns = {
  createdAt: channel.createdAt,
  enabled: channel.enabled,
  facecam: channel.facecam,
  id: channel.id,
  name: channel.name,
  platform: channel.platform,
}

type ChannelRow = {
  createdAt: Date
  enabled: boolean
  facecam: FacecamBox | null
  id: string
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
      const parsed = channelFromInput(c.req.valid("json").source)
      if (!parsed) {
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          "Enter a channel like xqc, kick:xqc, youtube:@handle, or a channel link.",
        )
      }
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
        "Pause or resume a streamer (a paused channel keeps its clips and is not recorded), and set or clear (null) where their camera sits for the facecam stack",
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
      const { enabled, facecam } = c.req.valid("json")
      const [updated] = await db
        .update(channel)
        .set({ enabled, facecam })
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
