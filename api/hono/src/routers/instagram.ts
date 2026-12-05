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
import { authorizeUrl, captionProblem, MAX_CAPTION } from "@/lib/instagram"
import {
  disconnectAccount,
  enqueuePost,
  coverImage,
  finishConnect,
  instagramStates,
  listAccounts,
  listPosts,
  metaApp,
  POST_COVERS,
  POST_STATUSES,
  type InstagramPost,
} from "@/lib/instagram-runner"
import { paging, pagingFields } from "@/lib/paging"
import { shortsAvailable } from "@/lib/short-runner"
import { errorSummary } from "@/lib/vods"

const accountSchema = z.object({
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-05T10:10:00.000Z" }),
  id: z.string().meta({ example: "3b1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a77" }),
  igUserId: z.string().meta({ example: "17841405309211844" }),
  username: z.string().meta({ example: "streamclipsdaily" }),
})

const postSchema = z.object({
  cover: z.enum(POST_COVERS).nullable().meta({ example: "sent" }),
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-05T10:12:00.000Z" }),
  error: z.string().nullable().meta({ example: null }),
  finishedAt: z
    .string()
    .nullable()
    .meta({ format: "date-time", example: "2026-12-05T10:13:30.000Z" }),
  id: z.string().meta({ example: "6a1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a88" }),
  permalink: z.string().nullable().meta({ example: "https://www.instagram.com/reel/C0abcdEFG/" }),
  progress: z.string().nullable().meta({ example: "Instagram is processing the video" }),
  shortId: z.string().meta({ example: "8c1f6c0e-7a0b-4a53-9d0c-2f5f1c1f7a44" }),
  status: z.enum(POST_STATUSES).meta({ example: "done" }),
  username: z.string().meta({ example: "streamclipsdaily" }),
})

const postCreateSchema = z.object({
  accountId: z.string().min(1).max(64),
  caption: z
    .string()
    .max(MAX_CAPTION * 4)
    .default(""),
  shortId: z.string().min(1).max(64),
})

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

const notSetUp = () => new ApiError(404, "NOT_FOUND", "Instagram is not set up on this server.")

// Named field by field: the post also carries its owner and account row, which the reply does not document.
const asPost = (post: InstagramPost) => ({
  cover: post.cover,
  createdAt: post.createdAt.toISOString(),
  error: post.error,
  finishedAt: post.finishedAt ? post.finishedAt.toISOString() : null,
  id: post.id,
  permalink: post.permalink,
  progress: post.progress,
  shortId: post.shortId,
  status: post.status,
  username: post.username,
})

const codeSample = (source: string) =>
  ({ "x-codeSamples": [{ label: "hono/client", lang: "typescript", source }] }) as object

export const instagramRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/accounts",
    describeRoute({
      tags: ["Instagram"],
      description:
        "List the Instagram accounts you connected for posting Reels, and whether this server can connect one at all",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.instagram.accounts.$get())`),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({
                  data: z.object({
                    accounts: z.array(accountSchema),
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
      const rows = await listAccounts(c.get("user").id)
      const total = rows.length
      const data = {
        accounts: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
        configured: metaApp() !== null,
        ...paging({ page: 1, perPage: Math.max(total, 1), total }),
      }
      return c.json({ data })
    },
  )
  .post(
    "/connect",
    describeRoute({
      tags: ["Instagram"],
      description:
        "Start connecting Instagram: answers the Facebook Login page to send the browser to. Facebook sends it back to /api/instagram/callback, which stores every Instagram professional account linked to a Page you manage and returns to the Shorts page",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.instagram.connect.$post())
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
                      example: "https://www.facebook.com/v27.0/dialog/oauth?client_id=...",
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
      const app = metaApp()
      if (!app) throw notSetUp()
      return c.json({ data: { url: authorizeUrl(app, instagramStates.start(c.get("user").id)) } })
    },
  )
  .delete(
    "/accounts/:id",
    describeRoute({
      tags: ["Instagram"],
      description:
        "Disconnect an Instagram account here. Reels already posted stay on Instagram, and Facebook keeps the app under your Business Integrations until you remove it there",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.instagram.accounts[":id"].$delete({ param: { id } }),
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
      if (!(await disconnectAccount(c.get("user").id, id))) {
        throw new ApiError(404, "NOT_FOUND", "Not found")
      }
      return c.json({ data: { id } })
    },
  )
  .get(
    "/posts",
    describeRoute({
      tags: ["Instagram"],
      description:
        "List your Reels posted from Shorts, newest first: finished ones with their link, and any still queued, posting or failed",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.instagram.posts.$get())`),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(
                z.object({ data: z.object({ posts: z.array(postSchema), ...pagingFields }) }),
              ),
            },
          },
        },
        ...authErrorResponses,
      },
    }),
    async (c) => {
      const all = await listPosts(c.get("user").id)
      const total = all.length
      const data = {
        posts: all.map(asPost),
        ...paging({ page: 1, perPage: Math.max(total, 1), total }),
      }
      return c.json({ data })
    },
  )
  .post(
    "/posts",
    describeRoute({
      tags: ["Instagram"],
      description:
        "Post a finished Short to a connected Instagram account as a Reel, sending the video straight from this machine. Posts run one at a time and take a minute or two, most of it Instagram processing the video. Instagram allows 50 posts through the API in 24 hours",
      ...codeSample(`import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(
  apiClient.v1.instagram.posts.$post({ json: { accountId, caption, shortId } }),
)`),
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": {
              schema: resolver(z.object({ data: z.object({ post: postSchema }) })),
            },
          },
        },
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", postCreateSchema, invalid),
    async (c) => {
      if (!metaApp() || !shortsAvailable()) throw notSetUp()
      const request = c.req.valid("json")
      const problem = captionProblem(request.caption)
      if (problem) throw new ApiError(400, "VALIDATION_ERROR", problem)
      const result = await enqueuePost({ ...request, userId: c.get("user").id })
      if (typeof result === "string") throw new ApiError(400, "VALIDATION_ERROR", result)
      return c.json({ data: { post: asPost(result) } })
    },
  )

// Public, because Facebook sends the browser here and the session cookie cannot be relied on to travel with that redirect; the one-use state says whose account it is. The cover route is public too: Instagram fetches a Reel's cover itself, and the unguessable link is what lets it.
export const instagramCallbackRouter = new Hono()
  .get(
    "/cover/:token",
    describeRoute({
      tags: ["Instagram"],
      description:
        "A Reel's cover as a JPEG, for Instagram to fetch while it processes the Reel. Each link is unguessable and works only until its post is done, an hour at most",
      responses: {
        200: { description: "The cover", content: { "image/jpeg": {} } },
        404: { description: "No such link, or it has expired" },
      },
    }),
    (c) => {
      const image = coverImage(c.req.param("token"))
      if (!image) throw new ApiError(404, "NOT_FOUND", "Not found")
      return c.body(image.slice().buffer, 200, {
        "cache-control": "no-store",
        "content-type": "image/jpeg",
      })
    },
  )
  .get(
    "/callback",
    describeRoute({
      tags: ["Instagram"],
      description:
        "Where Facebook returns after its login page. Stores the linked Instagram accounts and sends the browser back to the Shorts page with instagram=connected or instagram=error",
      responses: { 302: { description: "Back to the Shorts page" } },
    }),
    async (c) => {
      const back = (params: Record<string, string>) => c.redirect(shortsPage(params), 302)
      const app = metaApp()
      const code = c.req.query("code")
      const error = c.req.query("error")
      const reason = c.req.query("error_reason")
      const state = c.req.query("state")
      if (!app)
        return back({ instagram: "error", message: "Instagram is not set up on this server." })
      if (error) {
        return back({
          instagram: "error",
          message: reason === "user_denied" ? "Facebook access was not granted." : error,
        })
      }
      const userId = state ? instagramStates.take(state) : null
      if (!userId || !code) {
        return back({
          instagram: "error",
          message: "That sign-in link expired. Try connecting again.",
        })
      }
      try {
        const usernames = await finishConnect(app, userId, code)
        return back({ account: usernames.join(", "), instagram: "connected" })
      } catch (failure) {
        return back({ instagram: "error", message: errorSummary(failure) })
      }
    },
  )
