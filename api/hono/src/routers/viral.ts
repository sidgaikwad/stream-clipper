import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { VIRAL_RANGES, type ViralMeta } from "@packages/clipper"
import { CLIP_PLATFORMS } from "@packages/db"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { batchInput, batchResponseSchema, refused, uniqueIds, type BatchOutcome } from "@/lib/batch"
import {
  ApiError,
  authErrorResponses,
  conflictErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { paging, pagingFields } from "@/lib/paging"
import { videoResponse, videoResponses } from "@/lib/stream"
import {
  filterViral,
  sortViral,
  VIRAL_MIN_VIEWS,
  VIRAL_SORTS,
  viralId,
  type ViralFetch,
} from "@/lib/viral"
import {
  addViralClip,
  deleteViral,
  findViral,
  listViral,
  startViralFetch,
  stopViralFetch,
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
  skipped: z.number().meta({ example: 4 }),
  startedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-12-05T10:00:00.000Z" }),
  status: z.enum(["done", "idle", "running", "stopped"]).meta({ example: "running" }),
})

const minViews = z.coerce.number().int().min(0).max(1_000_000_000)

const listQuerySchema = z.object({
  dir: z.enum(["asc", "desc"]).default("desc"),
  minViews: minViews.default(0),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(24),
  platform: z.enum(CLIP_PLATFORMS).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(VIRAL_SORTS).default("views"),
})

const fetchBodySchema = z.object({
  minViews: minViews.default(VIRAL_MIN_VIEWS),
  range: z.enum(VIRAL_RANGES).default("7d"),
  top: z.number().int().min(1).max(20).default(5),
})

const deleteBodySchema = batchInput({})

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
      description:
        "List the downloaded viral clips of the streamers you track, most viewed first by default; narrow by platform, a views floor, or words in the title or streamer name",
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
      const { dir, minViews, page, perPage, platform, q, sort } = c.req.valid("query")
      const all = viralAvailable() ? await listViral(c.get("user").id) : []
      const rows = sortViral(filterViral(all, { minViews, platform, q }), sort, dir)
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
        "Download the most viewed clips of every streamer you track, paused ones included, leaving out any under minViews (10,000 by default). Runs in the background; a clip saved before is skipped",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.viral.fetch.$post({ json: { minViews: 10000, range: "7d", top: 5 } }),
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
  .post(
    "/fetch/stop",
    describeRoute({
      tags: ["Viral"],
      description:
        "Stop your running viral clip fetch. The clips it saved stay, and fetching again skips them, so it picks up where it stopped",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.viral.fetch.stop.$post())`,
          },
        ],
      } as object),
      responses: { ...fetchResponse, ...authErrorResponses },
    }),
    async (c) => c.json({ data: { fetch: toFetch(await stopViralFetch(c.get("user").id)) } }),
  )
  .post(
    "/delete",
    describeRoute({
      tags: ["Viral"],
      description:
        "Delete downloaded viral clips by id, one outcome each. A later fetch downloads one again if it is still on top",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.viral.delete.$post({ json: { ids: [id] } }))`,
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
      if (!viralAvailable()) throw unavailable()
      const userId = c.get("user").id
      const results: BatchOutcome[] = []
      for (const id of uniqueIds(c.req.valid("json").ids)) {
        results.push(
          (await deleteViral(userId, id))
            ? { id, ok: true }
            : refused(id, "NOT_FOUND", "This clip is already gone."),
        )
      }
      return c.json({ data: { results } })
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
    "/:id/clip",
    describeRoute({
      tags: ["Viral"],
      description:
        "Add a viral clip to your clips, so the Shorts editor can make it into a Short of yours. Copies the video into the clips folder and answers the new clip's id; safe to repeat, since a clip added already answers the same id with created false",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.viral[":id"].clip.$post({ param: { id } }))`,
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
                    clipId: z.string().meta({ example: "9a1d6f0e-0c1b-4a53-8d0c-1f5f1c1f7a22" }),
                    created: z.boolean().meta({ example: true }),
                  }),
                }),
              ),
            },
          },
        },
        ...authErrorResponses,
        ...conflictErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    async (c) => {
      if (!viralAvailable()) throw unavailable()
      const added = await addViralClip(c.get("user").id, c.req.param("id"))
      if (added === "gone") throw new ApiError(404, "NOT_FOUND", "Not found")
      if (added === "unreadable") {
        throw new ApiError(
          409,
          "CONFLICT",
          "This clip's length could not be read. Delete it and fetch it again.",
        )
      }
      return c.json({ data: added })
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
