import { mkdir, readdir } from "node:fs/promises"
import { join } from "node:path"

import { db, instagramAccount } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq } from "drizzle-orm"

import { connectStates } from "@/lib/connect"
import {
  containerStatus,
  coverLink,
  createReelContainer,
  exchangeCode,
  linkedAccounts,
  permalinkOf,
  publishContainer,
  uploadReelBytes,
  type MetaApp,
} from "@/lib/instagram"
import { findShort, shortsAvailable, shortsDir, shortVideo } from "@/lib/short-runner"
import { chosenThumbnailBytes } from "@/lib/short-thumbnails"
import { onShutdown } from "@/lib/shutdown"
import { errorSummary } from "@/lib/vods"

export const POST_STATUSES = ["done", "failed", "queued", "running"] as const
export type PostStatus = (typeof POST_STATUSES)[number]

export const POST_COVERS = ["sent", "unreachable"] as const
// What became of the Short's chosen thumbnail: sent as a link Instagram fetched for the cover, or not sent because this server has no public address for Instagram to fetch it from.
export type PostCover = (typeof POST_COVERS)[number]

export type InstagramPost = {
  accountId: string
  // Null when the Short had no thumbnail chosen.
  cover: PostCover | null
  createdAt: Date
  error: string | null
  finishedAt: Date | null
  id: string
  permalink: string | null
  progress: string | null
  shortId: string
  status: PostStatus
  userId: string
  username: string
}

declare global {
  var instagramAborts: Map<string, AbortController> | undefined
  var instagramCovers: Map<string, { expiresAt: number; image: Uint8Array }> | undefined
  var instagramPosts: Map<string, InstagramPost> | undefined
  var instagramPostsRestored: Promise<void> | undefined
}

const posts = (globalThis.instagramPosts ??= new Map<string, InstagramPost>())
const aborts = (globalThis.instagramAborts ??= new Map<string, AbortController>())
const captions = new Map<string, string>()

// Covers Instagram may fetch, each behind its own unguessable link, good until the post is done or for an hour at most.
const covers = (globalThis.instagramCovers ??= new Map<
  string,
  { expiresAt: number; image: Uint8Array }
>())
const COVER_LINK_MS = 60 * 60_000

const coverToken = (image: Uint8Array) => {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")
  covers.set(token, { expiresAt: Date.now() + COVER_LINK_MS, image })
  return token
}

// The cover behind a link, or null for one that never was, has expired, or whose post is done.
export const coverImage = (token: string) => {
  const cover = covers.get(token)
  if (!cover) return null
  if (cover.expiresAt < Date.now()) {
    covers.delete(token)
    return null
  }
  return cover.image
}

// Meta asks for the status to be checked at a gentle pace; a Short processes well within this.
const POLL_MS = 15_000
const MAX_POLLS = 40

// The OAuth round trips to Facebook in flight.
export const instagramStates = connectStates("instagram")

export const metaApp = (): MetaApp | null =>
  env.META_APP_ID && env.META_APP_SECRET
    ? {
        appId: env.META_APP_ID,
        appSecret: env.META_APP_SECRET,
        redirectUri: `${env.HONO_APP_URL.replace(/\/$/, "")}/api/instagram/callback`,
      }
    : null

// Stores every Instagram account linked to a Page the person manages. Answers the usernames, or throws when there is none.
export const finishConnect = async (app: MetaApp, userId: string, code: string) => {
  const userToken = await exchangeCode(app, code)
  const accounts = await linkedAccounts(userToken)
  if (!accounts.length) {
    throw new Error(
      "No Instagram professional account is linked to a Facebook Page you manage. Switch the account to Creator or Business and link it to a Page, then connect again.",
    )
  }
  for (const account of accounts) {
    await db
      .insert(instagramAccount)
      .values({ ...account, tokenExpiresAt: null, userId })
      .onConflictDoUpdate({
        set: { accessToken: account.accessToken, tokenExpiresAt: null, username: account.username },
        target: [instagramAccount.userId, instagramAccount.igUserId],
      })
  }
  return accounts.map((account) => account.username)
}

export const listAccounts = (userId: string) =>
  db
    .select({
      createdAt: instagramAccount.createdAt,
      id: instagramAccount.id,
      igUserId: instagramAccount.igUserId,
      username: instagramAccount.username,
    })
    .from(instagramAccount)
    .where(eq(instagramAccount.userId, userId))
    .orderBy(instagramAccount.username)

// Forgets the account here. Meta keeps the app listed under the person's Business Integrations until they remove it there.
export const disconnectAccount = async (userId: string, id: string) => {
  const [removed] = await db
    .delete(instagramAccount)
    .where(and(eq(instagramAccount.id, id), eq(instagramAccount.userId, userId)))
    .returning({ id: instagramAccount.id })
  return Boolean(removed)
}

const postsDir = () => join(shortsDir(), "instagram")
const postRecord = (id: string) => join(postsDir(), `${id}.json`)

// Null for a file that is not one of ours.
export const restoredPost = (value: unknown): InstagramPost | null => {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const createdAt = new Date(String(record.createdAt))
  const strings = ["accountId", "id", "shortId", "userId", "username"]
  if (strings.some((key) => typeof record[key] !== "string") || Number.isNaN(createdAt.getTime())) {
    return null
  }
  return {
    accountId: String(record.accountId),
    cover: POST_COVERS.find((entry) => entry === record.cover) ?? null,
    createdAt,
    error: null,
    finishedAt: new Date(String(record.finishedAt ?? record.createdAt)),
    id: String(record.id),
    permalink: typeof record.permalink === "string" ? record.permalink : null,
    progress: null,
    shortId: String(record.shortId),
    status: "done",
    userId: String(record.userId),
    username: String(record.username),
  }
}

// Finished posts keep a record in the shorts folder, read back once after a restart.
const restore = () =>
  (globalThis.instagramPostsRestored ??= (async () => {
    if (!shortsAvailable()) return
    const names = await readdir(postsDir()).catch(() => [] as string[])
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      const record = await Bun.file(join(postsDir(), name))
        .json()
        .catch(() => null)
      const post = restoredPost(record)
      if (post && !posts.has(post.id)) posts.set(post.id, post)
    }
  })())

// When each finished Reel went up, whoever posted it.
export const postedShorts = async () => {
  await restore()
  return [...posts.values()].flatMap(({ finishedAt, shortId, status }) =>
    status === "done" && finishedAt ? [{ postedAt: finishedAt, shortId }] : [],
  )
}

export const listPosts = async (userId: string) => {
  await restore()
  return [...posts.values()]
    .filter((post) => post.userId === userId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener("abort", () => {
      clearTimeout(timer)
      resolve()
    })
  })

const run = async (post: InstagramPost, caption: string) => {
  const abort = new AbortController()
  aborts.set(post.id, abort)
  post.status = "running"
  let token: string | null = null
  let cover: string | undefined
  try {
    const [account] = await db
      .select({ accessToken: instagramAccount.accessToken, igUserId: instagramAccount.igUserId })
      .from(instagramAccount)
      .where(and(eq(instagramAccount.id, post.accountId), eq(instagramAccount.userId, post.userId)))
      .limit(1)
    if (!account) throw new Error("That Instagram account is no longer connected.")
    const file = Bun.file(shortVideo(post.shortId))
    if (!(await file.exists())) throw new Error("The Short's video file is gone.")

    const image = await chosenThumbnailBytes(post.userId, post.shortId)
    if (image) {
      token = coverToken(image)
      const link = coverLink(env.HONO_APP_URL, token)
      post.cover = link ? "sent" : "unreachable"
      if (link) cover = link
    }

    post.progress = "Uploading"
    const container = await createReelContainer({
      ...account,
      caption,
      coverUrl: cover,
      signal: abort.signal,
    })
    await uploadReelBytes({
      accessToken: account.accessToken,
      file,
      signal: abort.signal,
      uploadUrl: container.uploadUrl,
    })

    post.progress = "Instagram is processing the video"
    let ready = false
    for (let poll = 0; poll < MAX_POLLS && !ready; poll += 1) {
      await wait(POLL_MS, abort.signal)
      abort.signal.throwIfAborted()
      const { detail, status } = await containerStatus(account.accessToken, container.containerId)
      if (status === "ERROR" || status === "EXPIRED") {
        throw new Error(`Instagram could not process the video${detail ? `: ${detail}` : "."}`)
      }
      ready = status === "FINISHED" || status === "PUBLISHED"
    }
    if (!ready) throw new Error("Instagram took more than 10 minutes to process the video.")

    post.progress = "Publishing"
    const mediaId = await publishContainer({
      accessToken: account.accessToken,
      containerId: container.containerId,
      igUserId: account.igUserId,
      signal: abort.signal,
    })
    post.permalink = await permalinkOf(account.accessToken, mediaId)
    post.status = "done"
    post.finishedAt = new Date()
    await mkdir(postsDir(), { recursive: true })
    await Bun.write(
      postRecord(post.id),
      JSON.stringify(
        {
          ...post,
          createdAt: post.createdAt.toISOString(),
          finishedAt: post.finishedAt.toISOString(),
        },
        null,
        2,
      ),
    )
  } catch (error) {
    post.error = abort.signal.aborted ? "Stopped before it finished." : errorSummary(error)
    post.status = "failed"
  } finally {
    post.finishedAt ??= new Date()
    post.progress = null
    aborts.delete(post.id)
    if (token) covers.delete(token)
  }
}

// One post at a time, oldest first.
const pump = () => {
  if ([...posts.values()].some((post) => post.status === "running")) return
  const next = [...posts.values()]
    .filter((post) => post.status === "queued")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0]
  const caption = next ? captions.get(next.id) : undefined
  if (!next || caption === undefined) return
  captions.delete(next.id)
  void run(next, caption).finally(pump)
}

const abortAll = () => {
  for (const abort of aborts.values()) abort.abort()
}

// The queued post, or a sentence saying why it cannot be queued.
export const enqueuePost = async (input: {
  accountId: string
  caption: string
  shortId: string
  userId: string
}): Promise<InstagramPost | string> => {
  const short = await findShort(input.userId, input.shortId)
  if (!short || short.status !== "done") return "That Short is not finished."
  const [account] = await db
    .select({ username: instagramAccount.username })
    .from(instagramAccount)
    .where(and(eq(instagramAccount.id, input.accountId), eq(instagramAccount.userId, input.userId)))
    .limit(1)
  if (!account) return "Connect that Instagram account first."
  const post: InstagramPost = {
    accountId: input.accountId,
    cover: null,
    createdAt: new Date(),
    error: null,
    finishedAt: null,
    id: crypto.randomUUID(),
    permalink: null,
    progress: null,
    shortId: input.shortId,
    status: "queued",
    userId: input.userId,
    username: account.username,
  }
  posts.set(post.id, post)
  captions.set(post.id, input.caption)
  onShutdown(abortAll)
  pump()
  return post
}
