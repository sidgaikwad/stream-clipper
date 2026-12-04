import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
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
import { enqueueJob, listJobs, removeJob, vodsAvailable } from "@/lib/vod-runner"
import { VOD_STATUSES, vodFromInput, vodSection, type VodJob } from "@/lib/vods"

const jobSchema = z.object({
  clipCount: z.number().meta({ example: 3 }),
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-04T15:10:00.000Z" }),
  error: z.string().nullable().meta({ example: null }),
  finishedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-12-04T15:18:30.000Z" }),
  id: z.string().meta({ example: "5d1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a33" }),
  maxClips: z.number().meta({ example: 5 }),
  platform: z.enum(CLIP_PLATFORMS).meta({ example: "youtube" }),
  progress: z.string().nullable().meta({ example: "Cutting clip 2 of 5" }),
  sectionEnd: z.number().nullable().meta({ example: 5400 }),
  sectionStart: z.number().nullable().meta({ example: 3600 }),
  sourceUrl: z.string().meta({ example: "https://www.youtube.com/watch?v=IkhjzYsvCmw" }),
  startedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-12-04T15:10:02.000Z" }),
  status: z.enum(VOD_STATUSES).meta({ example: "running" }),
  title: z.string().nullable().meta({ example: "IRL stream in Tokyo" }),
})

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
})

// The furthest into a stream a section may reach: 48 hours, the longest VOD a platform keeps.
const MAX_OFFSET_SECONDS = 48 * 60 * 60

const createSchema = z.object({
  maxClips: z.number().int().min(1).max(20).default(5),
  sectionEnd: z.number().int().min(1).max(MAX_OFFSET_SECONDS).optional(),
  sectionStart: z.number().int().min(0).max(MAX_OFFSET_SECONDS).optional(),
  url: z.string().trim().min(1).max(500),
})

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

// Named field by field: the job also carries its owner and the VOD id, which the reply does not document.
const asJob = (job: VodJob) => ({
  clipCount: job.clipCount,
  createdAt: job.createdAt.toISOString(),
  error: job.error,
  finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
  id: job.id,
  maxClips: job.maxClips,
  platform: job.platform,
  progress: job.progress,
  sectionEnd: job.sectionEnd,
  sectionStart: job.sectionStart,
  sourceUrl: job.sourceUrl,
  startedAt: job.startedAt ? job.startedAt.toISOString() : null,
  status: job.status,
  title: job.title,
})

export const vodsRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/",
    describeRoute({
      tags: ["VODs"],
      description:
        "List your past-stream jobs, newest first. Jobs live in the server's memory, so the list starts empty after a restart; the clips they cut are kept",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.vods.$get({ query: {} }))`,
          },
        ],
      } as object),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({ data: z.object({ jobs: z.array(jobSchema), ...pagingFields }) }),
              ),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
      },
    }),
    sValidator("query", listQuerySchema, invalid),
    (c) => {
      const { page, perPage } = c.req.valid("query")
      const all = listJobs(c.get("user").id)
      const data = {
        jobs: all.slice((page - 1) * perPage, page * perPage).map(asJob),
        ...paging({ page, perPage, total: all.length }),
      }
      return c.json({ data })
    },
  )
  .post(
    "/",
    describeRoute({
      tags: ["VODs"],
      description:
        "Clip a past stream: queue a YouTube, Twitch or Kick VOD link, optionally only a section of it in seconds. Jobs run one at a time and their clips land in your library as they are cut",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.vods.$post({
    json: { sectionEnd: 5400, sectionStart: 3600, url: "https://www.youtube.com/watch?v=..." },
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
              schema: resolver(z.object({ data: z.object({ job: jobSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", createSchema, invalid),
    (c) => {
      if (!vodsAvailable()) {
        throw new ApiError(404, "NOT_FOUND", "This server does not process past streams.")
      }
      const { maxClips, sectionEnd, sectionStart, url } = c.req.valid("json")
      const source = vodFromInput(url)
      if (!source) {
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          "Paste a link to a past stream on YouTube, Twitch or Kick.",
        )
      }
      const section = vodSection(sectionStart, sectionEnd)
      if (section === null) {
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          "Give both a start and an end, with the end after the start, or leave both empty.",
        )
      }
      const job: VodJob = {
        clipCount: 0,
        createdAt: new Date(),
        error: null,
        finishedAt: null,
        id: crypto.randomUUID(),
        maxClips,
        platform: source.platform,
        progress: null,
        sectionEnd: section ? section.end : null,
        sectionStart: section ? section.start : null,
        sourceUrl: source.url,
        startedAt: null,
        status: "queued",
        title: null,
        userId: c.get("user").id,
        vodId: source.id,
      }
      enqueueJob(job)
      return c.json({ data: { job: asJob(job) } })
    },
  )
  .delete(
    "/:id",
    describeRoute({
      tags: ["VODs"],
      description:
        "Remove a job from the list, stopping it first if it is still queued or running. Clips it already cut stay in your library",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.vods[":id"].$delete({ param: { id } }))`,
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
    (c) => {
      const id = c.req.param("id")
      if (!removeJob(c.get("user").id, id)) throw new ApiError(404, "NOT_FOUND", "Not found")
      return c.json({ data: { id } })
    },
  )
