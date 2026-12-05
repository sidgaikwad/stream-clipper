import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { shortsPage } from "@/lib/connect"
import {
  ApiError,
  authErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { paging, pagingFields } from "@/lib/paging"
import { shortsAvailable } from "@/lib/short-runner"
import { errorSummary } from "@/lib/vods"
import {
  MAX_DESCRIPTION,
  MAX_TITLE,
  THUMBNAIL_STATUSES,
  YOUTUBE_PRIVACY,
  authorizeUrl,
  uploadTextProblem,
  videoUrl,
} from "@/lib/youtube"
import {
  UPLOAD_STATUSES,
  disconnectChannel,
  enqueueUpload,
  finishConnect,
  listChannels,
  listUploads,
  youtubeStates,
  youtubeClient,
  type Upload,
} from "@/lib/youtube-runner"

const channelSchema = z.object({
  channelId: z.string().meta({ example: "UCx1aBcDeFgHiJkLmNoPqRs" }),
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-04T17:10:00.000Z" }),
  id: z.string().meta({ example: "4b1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a55" }),
  title: z.string().meta({ example: "Stream Clips Daily" }),
})

const uploadSchema = z.object({
  channelTitle: z.string().meta({ example: "Stream Clips Daily" }),
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-04T17:12:00.000Z" }),
  error: z.string().nullable().meta({ example: null }),
  finishedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-12-04T17:12:30.000Z" }),
  id: z.string().meta({ example: "7a1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a66" }),
  privacy: z.enum(YOUTUBE_PRIVACY).nullable().meta({ example: "private" }),
  requestedPrivacy: z.enum(YOUTUBE_PRIVACY).meta({ example: "public" }),
  shortId: z.string().meta({ example: "8c1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a44" }),
  status: z.enum(UPLOAD_STATUSES).meta({ example: "done" }),
  thumbnail: z
    .object({
      error: z.string().nullable().meta({ example: null }),
      status: z.enum(THUMBNAIL_STATUSES).meta({ example: "set" }),
    })
    .nullable()
    .meta({ example: { error: null, status: "set" } }),
  title: z.string().meta({ example: "He did not see that coming #shorts" }),
  videoUrl: z.string().nullable().meta({ example: "https://www.youtube.com/shorts/dQw4w9WgXcQ" }),
})

const uploadCreateSchema = z.object({
  channelId: z.string().min(1).max(64),
  description: z.string().max(MAX_DESCRIPTION).default(""),
  privacy: z.enum(YOUTUBE_PRIVACY).default("private"),
  shortId: z.string().min(1).max(64),
  tags: z.array(z.string().trim().min(1).max(100)).max(60).default([]),
  title: z.string().max(MAX_TITLE * 4),
})

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

const notSetUp = () => new ApiError(404, "NOT_FOUND", "YouTube is not set up on this server.")

// Named field by field: the upload also carries its owner, which the reply does not document.
const asUpload = (upload: Upload) => ({
  channelTitle: upload.channelTitle,
  createdAt: upload.createdAt.toISOString(),
  error: upload.error,
  finishedAt: upload.finishedAt ? upload.finishedAt.toISOString() : null,
  id: upload.id,
  privacy: upload.privacy,
  requestedPrivacy: upload.requestedPrivacy,
  shortId: upload.shortId,
  status: upload.status,
  thumbnail: upload.thumbnail && { error: upload.thumbnail.error, status: upload.thumbnail.status },
  title: upload.title,
  videoUrl: upload.videoId ? videoUrl(upload.videoId) : null,
})

const codeSample = (source: string) =>
  ({ "x-codeSamples": [{ label: "hono/client", lang: "typescript", source }] }) as object

export const youtubeRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/channels",
    describeRoute({
      tags: ["YouTube"],
      description:
        "List the YouTube channels you connected for uploads, and whether this server can connect one at all",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.youtube.channels.$get())`),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({
                  data: z.object({
                    channels: z.array(channelSchema),
                    configured: z.boolean().meta({ example: true }),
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
      const rows = await listChannels(c.get("user").id)
      const total = rows.length
      const data = {
        channels: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
        configured: youtubeClient() !== null,
        ...paging({ page: 1, perPage: Math.max(total, 1), total }),
      }
      return c.json({ data })
    },
  )
  .post(
    "/connect",
    describeRoute({
      tags: ["YouTube"],
      description:
        "Start connecting a YouTube channel: answers the Google consent page to send the browser to. Google sends it back to /api/youtube/callback, which returns to the Shorts page",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.youtube.connect.$post())
if (data) window.location.assign(data.url)`),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({
                  data: z.object({
                    url: z.string().meta({
                      example: "https://accounts.google.com/o/oauth2/v2/auth?client_id=...",
                    }),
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
    (c) => {
      const client = youtubeClient()
      if (!client) throw notSetUp()
      return c.json({ data: { url: authorizeUrl(client, youtubeStates.start(c.get("user").id)) } })
    },
  )
  .delete(
    "/channels/:id",
    describeRoute({
      tags: ["YouTube"],
      description:
        "Disconnect a channel: forget it here and ask Google to revoke this app's access. Videos already uploaded stay on YouTube",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.youtube.channels[":id"].$delete({ param: { id } }),
)`),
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
      if (!(await disconnectChannel(c.get("user").id, id))) {
        throw new ApiError(404, "NOT_FOUND", "Not found")
      }
      return c.json({ data: { id } })
    },
  )
  .get(
    "/uploads",
    describeRoute({
      tags: ["YouTube"],
      description:
        "List your uploads, newest first: finished ones with their link, and any still queued, uploading or failed",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.youtube.uploads.$get())`),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({ data: z.object({ uploads: z.array(uploadSchema), ...pagingFields }) }),
              ),
            },
          },
        },
        ...authErrorResponses,
      },
    }),
    async (c) => {
      const all = await listUploads(c.get("user").id)
      const total = all.length
      const data = {
        uploads: all.map(asUpload),
        ...paging({ page: 1, perPage: Math.max(total, 1), total }),
      }
      return c.json({ data })
    },
  )
  .post(
    "/uploads",
    describeRoute({
      tags: ["YouTube"],
      description:
        "Upload a finished Short to a connected channel, with an optional list of tags (500 characters in all, as YouTube counts them). Uploads run one at a time. Until the Google project passes YouTube's audit, YouTube keeps every upload private whatever privacy is asked for; the reply's privacy says what it applied. When the Short has a chosen thumbnail it is sent once YouTube has processed the video, and thumbnail says whether YouTube took it (it needs a verified channel)",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.youtube.uploads.$post({
    json: { channelId, privacy: "private", shortId, title: "He did not see that coming #shorts" },
  }),
)`),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ upload: uploadSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", uploadCreateSchema, invalid),
    async (c) => {
      if (!youtubeClient() || !shortsAvailable()) throw notSetUp()
      const request = c.req.valid("json")
      const problem = uploadTextProblem(request.title, request.description, request.tags)
      if (problem) throw new ApiError(400, "VALIDATION_ERROR", problem)
      const result = await enqueueUpload({ ...request, userId: c.get("user").id })
      if (typeof result === "string") throw new ApiError(400, "VALIDATION_ERROR", result)
      return c.json({ data: { upload: asUpload(result) } })
    },
  )

// Public, because Google sends the browser here and the session cookie cannot be relied on to travel with that redirect; the one-use state says whose channel it is.
export const youtubeCallbackRouter = new Hono().get(
  "/callback",
  describeRoute({
    tags: ["YouTube"],
    description:
      "Where Google returns after the consent page. Stores the channel and sends the browser back to the Shorts page with youtube=connected or youtube=error",
    responses: { 302: { description: "Back to the Shorts page" } },
  }),
  async (c) => {
    const back = (params: Record<string, string>) => c.redirect(shortsPage(params), 302)
    const client = youtubeClient()
    const code = c.req.query("code")
    const error = c.req.query("error")
    const state = c.req.query("state")
    if (!client) return back({ message: "YouTube is not set up on this server.", youtube: "error" })
    if (error) {
      return back({
        message: error === "access_denied" ? "Google access was not granted." : error,
        youtube: "error",
      })
    }
    const userId = state ? youtubeStates.take(state) : null
    if (!userId || !code) {
      return back({ message: "That sign-in link expired. Try connecting again.", youtube: "error" })
    }
    try {
      const channel = await finishConnect(client, userId, code)
      return back({ channel: channel.title, youtube: "connected" })
    } catch (failure) {
      return back({ message: errorSummary(failure), youtube: "error" })
    }
  },
)
