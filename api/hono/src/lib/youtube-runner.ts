import { mkdir, readdir } from "node:fs/promises"
import { join } from "node:path"

import { db, youtubeChannel } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq } from "drizzle-orm"

import { connectStates } from "@/lib/connect"
import { findShort, shortsAvailable, shortsDir, shortVideo } from "@/lib/short-runner"
import { chosenThumbnailBytes } from "@/lib/short-thumbnails"
import { onShutdown } from "@/lib/shutdown"
import { errorSummary } from "@/lib/vods"
import {
  exchangeCode,
  myChannel,
  refreshAccess,
  restoredThumbnail,
  revokeToken,
  sendThumbnailWhenProcessed,
  uploadVideo,
  YOUTUBE_PRIVACY,
  type OAuthClient,
  type UploadThumbnail,
  type YoutubePrivacy,
} from "@/lib/youtube"

export const UPLOAD_STATUSES = ["done", "failed", "queued", "running"] as const
export type UploadStatus = (typeof UPLOAD_STATUSES)[number]

export type Upload = {
  channelId: string
  channelTitle: string
  createdAt: Date
  error: string | null
  finishedAt: Date | null
  id: string
  // What YouTube applied, which is private for any upload until the project passes its audit, whatever was asked for.
  privacy: YoutubePrivacy | null
  requestedPrivacy: YoutubePrivacy
  shortId: string
  status: UploadStatus
  // The Short's chosen thumbnail, sent once YouTube has processed the video; null when none was chosen.
  thumbnail: UploadThumbnail | null
  title: string
  userId: string
  videoId: string | null
}

type UploadPlan = { description: string; tags: string[] }

declare global {
  var youtubeAborts: Map<string, AbortController> | undefined
  var youtubeUploads: Map<string, Upload> | undefined
  var youtubeUploadsRestored: Promise<void> | undefined
}

const uploads = (globalThis.youtubeUploads ??= new Map<string, Upload>())
const aborts = (globalThis.youtubeAborts ??= new Map<string, AbortController>())
const plans = new Map<string, UploadPlan>()

export const youtubeClient = (): OAuthClient | null =>
  env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET
    ? {
        clientId: env.YOUTUBE_CLIENT_ID,
        clientSecret: env.YOUTUBE_CLIENT_SECRET,
        redirectUri: `${env.HONO_APP_URL.replace(/\/$/, "")}/api/youtube/callback`,
      }
    : null

// The OAuth round trips to Google in flight.
export const youtubeStates = connectStates("youtube")

export const finishConnect = async (client: OAuthClient, userId: string, code: string) => {
  const tokens = await exchangeCode(client, code)
  const channel = await myChannel(tokens.accessToken)
  await db
    .insert(youtubeChannel)
    .values({ ...channel, refreshToken: tokens.refreshToken, userId })
    .onConflictDoUpdate({
      set: { refreshToken: tokens.refreshToken, title: channel.title },
      target: [youtubeChannel.userId, youtubeChannel.channelId],
    })
  return channel
}

export const listChannels = (userId: string) =>
  db
    .select({
      channelId: youtubeChannel.channelId,
      createdAt: youtubeChannel.createdAt,
      id: youtubeChannel.id,
      title: youtubeChannel.title,
    })
    .from(youtubeChannel)
    .where(eq(youtubeChannel.userId, userId))
    .orderBy(youtubeChannel.title)

// Forgets the channel and asks Google to revoke its access, so the app no longer shows under the account's connected apps.
export const disconnectChannel = async (userId: string, id: string) => {
  const [removed] = await db
    .delete(youtubeChannel)
    .where(and(eq(youtubeChannel.id, id), eq(youtubeChannel.userId, userId)))
    .returning({ refreshToken: youtubeChannel.refreshToken })
  if (!removed) return false
  await revokeToken(removed.refreshToken)
  return true
}

const uploadsDir = () => join(shortsDir(), "uploads")
const uploadRecord = (id: string) => join(uploadsDir(), `${id}.json`)

const saved = (upload: Upload) => ({
  ...upload,
  createdAt: upload.createdAt.toISOString(),
  finishedAt: upload.finishedAt ? upload.finishedAt.toISOString() : null,
})

// Null for a file that is not one of ours.
export const restoredUpload = (value: unknown): Upload | null => {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const createdAt = new Date(String(record.createdAt))
  const strings = ["channelId", "channelTitle", "id", "shortId", "title", "userId", "videoId"]
  if (strings.some((key) => typeof record[key] !== "string") || Number.isNaN(createdAt.getTime())) {
    return null
  }
  const privacy = YOUTUBE_PRIVACY.find((entry) => entry === record.privacy)
  const requested = YOUTUBE_PRIVACY.find((entry) => entry === record.requestedPrivacy)
  if (!privacy || !requested) return null
  return {
    channelId: String(record.channelId),
    channelTitle: String(record.channelTitle),
    createdAt,
    error: null,
    finishedAt: new Date(String(record.finishedAt ?? record.createdAt)),
    id: String(record.id),
    privacy,
    requestedPrivacy: requested,
    shortId: String(record.shortId),
    status: "done",
    thumbnail: restoredThumbnail(record.thumbnail),
    title: String(record.title),
    userId: String(record.userId),
    videoId: String(record.videoId),
  }
}

// Finished uploads keep a record in the shorts folder, read back once after a restart.
const restore = () =>
  (globalThis.youtubeUploadsRestored ??= (async () => {
    if (!shortsAvailable()) return
    const names = await readdir(uploadsDir()).catch(() => [] as string[])
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      const record = await Bun.file(join(uploadsDir(), name))
        .json()
        .catch(() => null)
      const upload = restoredUpload(record)
      if (upload && !uploads.has(upload.id)) uploads.set(upload.id, upload)
    }
  })())

// When each finished upload went up, whoever made it.
export const uploadedShorts = async () => {
  await restore()
  return [...uploads.values()].flatMap(({ finishedAt, shortId, status }) =>
    status === "done" && finishedAt ? [{ postedAt: finishedAt, shortId }] : [],
  )
}

export const listUploads = async (userId: string) => {
  await restore()
  return [...uploads.values()]
    .filter((upload) => upload.userId === userId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
}

const saveUpload = async (upload: Upload) => {
  await mkdir(uploadsDir(), { recursive: true })
  await Bun.write(uploadRecord(upload.id), JSON.stringify(saved(upload), null, 2))
}

// Sends the thumbnail once YouTube has processed the video and records how it went.
const finishThumbnail = async (
  upload: Upload,
  accessToken: string,
  videoId: string,
  image: Blob,
) => {
  upload.thumbnail = await sendThumbnailWhenProcessed({ accessToken, image, videoId })
  await saveUpload(upload).catch(() => undefined)
}

const run = async (upload: Upload, plan: UploadPlan) => {
  const abort = new AbortController()
  aborts.set(upload.id, abort)
  upload.status = "running"
  try {
    const client = youtubeClient()
    if (!client) throw new Error("YouTube is not set up on this server.")
    const [channel] = await db
      .select({ refreshToken: youtubeChannel.refreshToken })
      .from(youtubeChannel)
      .where(and(eq(youtubeChannel.id, upload.channelId), eq(youtubeChannel.userId, upload.userId)))
      .limit(1)
    if (!channel) throw new Error("That channel is no longer connected.")
    const file = Bun.file(shortVideo(upload.shortId))
    if (!(await file.exists())) throw new Error("The Short's video file is gone.")
    const bytes = await chosenThumbnailBytes(upload.userId, upload.shortId)
    const image = bytes ? new Blob([bytes], { type: "image/jpeg" }) : null
    const accessToken = await refreshAccess(client, channel.refreshToken)
    const result = await uploadVideo({
      accessToken,
      description: plan.description,
      file,
      privacy: upload.requestedPrivacy,
      signal: abort.signal,
      tags: plan.tags,
      title: upload.title,
    })
    upload.privacy = result.privacy
    upload.videoId = result.videoId
    upload.status = "done"
    upload.finishedAt = new Date()
    if (image) upload.thumbnail = { error: null, status: "waiting" }
    await saveUpload(upload)
    // The next upload need not wait while YouTube processes this one.
    if (image) void finishThumbnail(upload, accessToken, result.videoId, image)
  } catch (error) {
    upload.error = abort.signal.aborted ? "Stopped before it finished." : errorSummary(error)
    upload.status = "failed"
  } finally {
    upload.finishedAt ??= new Date()
    aborts.delete(upload.id)
  }
}

// One upload at a time, oldest first, so a batch does not saturate the connection the recorder also uses.
const pump = () => {
  if ([...uploads.values()].some((upload) => upload.status === "running")) return
  const next = [...uploads.values()]
    .filter((upload) => upload.status === "queued")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0]
  const plan = next ? plans.get(next.id) : undefined
  if (!next || !plan) return
  plans.delete(next.id)
  void run(next, plan).finally(pump)
}

const abortAll = () => {
  for (const abort of aborts.values()) abort.abort()
}

// The queued upload, or a sentence saying why it cannot be queued.
export const enqueueUpload = async (input: {
  channelId: string
  description: string
  privacy: YoutubePrivacy
  shortId: string
  tags: string[]
  title: string
  userId: string
}): Promise<string | Upload> => {
  const short = await findShort(input.userId, input.shortId)
  if (!short || short.status !== "done") return "That Short is not finished."
  const [channel] = await db
    .select({ title: youtubeChannel.title })
    .from(youtubeChannel)
    .where(and(eq(youtubeChannel.id, input.channelId), eq(youtubeChannel.userId, input.userId)))
    .limit(1)
  if (!channel) return "Connect that YouTube channel first."
  const upload: Upload = {
    channelId: input.channelId,
    channelTitle: channel.title,
    createdAt: new Date(),
    error: null,
    finishedAt: null,
    id: crypto.randomUUID(),
    privacy: null,
    requestedPrivacy: input.privacy,
    shortId: input.shortId,
    status: "queued",
    thumbnail: null,
    title: input.title.trim(),
    userId: input.userId,
    videoId: null,
  }
  uploads.set(upload.id, upload)
  plans.set(upload.id, { description: input.description, tags: input.tags })
  onShutdown(abortAll)
  pump()
  return upload
}
