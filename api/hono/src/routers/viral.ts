import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { VIRAL_RANGES, type ViralMeta } from "@packages/clipper"
import { CLIP_PLATFORMS } from "@packages/db"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import {
  ApiError,
  authErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { paging, pagingFields } from "@/lib/paging"
import { videoResponse, videoResponses } from "@/lib/stream"
import { viralId, type ViralFetch } from "@/lib/viral"
import {
  deleteViral,
  findViral,
  listViral,
  startViralFetch,
  viralAvailable,
  viralFetchState,
  writeViralStory,
} from "@/lib/viral-runner"

const storySchema = z.object({
  by: z.enum(["ai", "basic"]).meta({ example: "ai" }),
  hook: z.string().meta({ example: 'Opens mid-argument: "I am not wrong about this."' }),
  payoff: z.string().meta({ example: "At 0:24 the replay proves her right and chat explodes." }),
  setup: z.string().meta({ example: "Chat spams that she is wrong while she pulls up the clip." }),
  template: z.string().meta({
    example: "[Streamer] insists [claim] -> chat doubts it -> [proof] in the last 3s",
  }),
  titleIdea: z.string().meta({ example: "[Streamer] was right about [thing] all along" }),
  transcript: z.string().meta({ example: "[0:00] I am not wrong about this" }),
  whyItWorked: z
    .string()
    .meta({ example: "A clear bet in the first second, paid off at the end." }),
})

const viralClipSchema = z.object({
  channel: z.string().meta({ example: "pokimane" }),
  createdAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-11-29T15:11:15.000Z" }),
  durationMs: z.number().nullable().meta({ example: 30000 }),
  id: z.string().meta({ example: "dHdpdGNoL3Bva2ltYW5lLzI5Nzg0MzUzNzI" }),
  platform: z.enum(CLIP_PLATFORMS).meta({ example: "twitch" }),
  savedAt: z.string().meta({ format: "date-time", example: "2026-12-05T10:02:11.000Z" }),
  story: storySchema.nullable(),
  title: z
    .string()
    .meta({ example: "i do not think ive ever seen a person more full of themselves." }),
  url: z.string().meta({ example: "https://www.twitch.tv/pokimane/clip/PluckySmoothPigeonBIRB" }),
  views: z.number().meta({ example: 453 }),
})

const fetchSchema = z.object({
  channelsDone: z.number().meta({ example: 3 }),
  channelsTotal: z.number().meta({ example: 12 }),
  current: z.string().nullable().meta({ example: "twitch:pokimane" }),
  error: z.string().nullable().meta({ example: null }),
  failed: z.number().meta({ example: 0 }),
  finishedAt: z.string().nullable().meta({ format: "date-time", example: null }),
  saved: z.number().meta({ example: 9 }),
  startedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-12-05T10:00:00.000Z" }),
  status: z.enum(["done", "idle", "running"]).meta({ example: "running" }),
})

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(24),
  platform: z.enum(CLIP_PLATFORMS).optional(),
})

const fetchBodySchema = z.object({
  range: z.enum(VIRAL_RANGES).default("7d"),
  top: z.number().int().min(1).max(20).default(5),
})

const storyBodySchema = z.object({
  fresh: z.boolean().default(false),
})

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

const unavailable = () =>
  new ApiError(404, "NOT_FOUND", "This server does not download viral clips.")

// Named field by field, A to Z, so the response never carries whatever else a meta file holds.
const toClip = (fileKey: string, meta: ViralMeta) => ({
  channel: meta.channel,
  createdAt: meta.createdAt,
  durationMs: meta.durationMs,
  id: viralId(fileKey),
  platform: meta.platform,
  savedAt: meta.savedAt,
  story: meta.story ?? null,
  title: meta.title,
  url: meta.url,
  views: meta.views,
})

const toFetch = (state: ViralFetch) => ({
  ...state,
  finishedAt: state.finishedAt?.toISOString() ?? null,
  startedAt: state.startedAt?.toISOString() ?? null,
})

const fetchResponse = {
  200: {
    description: "OK",
    content: {
      "application/json": {
        schema: resolver(z.object({ data: z.object({ fetch: fetchSchema }) })),
      },
    },
  },
}

export const viralRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/",
    describeRoute({
      tags: ["Viral"],
      description: "List the downloaded viral clips of the streamers you track, most viewed first",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.viral.$get({ query: {} }))`,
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
                  data: z.object({ clips: z.array(viralClipSchema), ...pagingFields }),
                }),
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
      const { page, perPage, platform } = c.req.valid("query")
      const all = viralAvailable() ? await listViral(c.get("user").id) : []
      const rows = platform ? all.filter((row) => row.meta.platform === platform) : all
      const clips = rows
        .slice((page - 1) * perPage, page * perPage)
        .map((row) => toClip(row.fileKey, row.meta))
      return c.json({ data: { clips, ...paging({ page, perPage, total: rows.length }) } })
    },
  )
  .get(
    "/fetch",
    describeRoute({
      tags: ["Viral"],
      description: "How your latest viral clip fetch stands",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.viral.fetch.$get())`,
          },
        ],
      } as object),
      responses: { ...fetchResponse, ...authErrorResponses },
    }),
    (c) => c.json({ data: { fetch: toFetch(viralFetchState(c.get("user").id)) } }),
  )
  .post(
    "/fetch",
    describeRoute({
      tags: ["Viral"],
      description:
        "Download the most viewed clips of every streamer you track, paused ones included. Runs in the background; a clip saved before is skipped",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.viral.fetch.$post({ json: { range: "7d", top: 5 } }),
)`,
          },
        ],
      } as object),
      responses: {
        ...fetchResponse,
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", fetchBodySchema, invalid),
    async (c) => {
      if (!viralAvailable()) throw unavailable()
      const state = await startViralFetch(c.get("user").id, c.req.valid("json"))
      return c.json({ data: { fetch: toFetch(state) } })
    },
  )
  .get(
    "/:id/video",
    describeRoute({
      tags: ["Viral"],
      description:
        "Stream one viral clip as MP4. Honors a Range header, which is what lets a player seek",
      responses: { ...videoResponses, ...authErrorResponses, ...notFoundErrorResponses },
    }),
    async (c) => {
      const found = viralAvailable() ? await findViral(c.get("user").id, c.req.param("id")) : null
      if (!found) throw new ApiError(404, "NOT_FOUND", "Not found")
      return videoResponse(c, Bun.file(found.video))
    },
  )
  .post(
    "/:id/story",
    describeRoute({
      tags: ["Viral"],
      description:
        "Break down why a clip took off (hook, setup, payoff, a reusable template) from what is said in it. Written once and kept; fresh writes it again. Without a signed-in Claude it is put together from the words alone, and reason says why",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.viral[":id"].story.$post({ param: { id }, json: { fresh: false } }),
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
                z.object({
                  data: z.object({
                    story: storySchema,
                    reason: z
                      .string()
                      .nullable()
                      .meta({ example: "Claude is not signed in on this machine." }),
                  }),
                }),
              ),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", storyBodySchema, invalid),
    async (c) => {
      if (!viralAvailable()) throw unavailable()
      const written = await writeViralStory(
        c.get("user").id,
        c.req.param("id"),
        c.req.valid("json").fresh,
      )
      if (!written) throw new ApiError(404, "NOT_FOUND", "Not found")
      return c.json({ data: { story: written.story, reason: written.reason } })
    },
  )
  .delete(
    "/:id",
    describeRoute({
      tags: ["Viral"],
      description:
        "Delete a downloaded viral clip. A later fetch downloads it again if it is still on top",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.viral[":id"].$delete({ param: { id } }))`,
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
      if (!viralAvailable() || !(await deleteViral(c.get("user").id, id))) {
        throw new ApiError(404, "NOT_FOUND", "Not found")
      }
      return c.json({ data: { id } })
    },
  )
