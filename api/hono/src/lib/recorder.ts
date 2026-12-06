import { watch, type Platform, type StoredClip } from "@packages/clipper"
import { channel, clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq } from "drizzle-orm"

import { clipValues } from "@/lib/clips"
import { planRecording, recordingStatus, streamKey } from "@/lib/recording"
import { onShutdown } from "@/lib/shutdown"
import { queueTranscripts } from "@/lib/transcript-runner"

type Recording = {
  live: boolean
  stop: () => void
}

declare global {
  var recordings: Map<string, Recording> | undefined
}

// Kept on the global so a hot reload of this module finds the recordings it already started instead of starting a second set.
const recordings = (globalThis.recordings ??= new Map<string, Recording>())

// Recording needs a long-lived process with ffmpeg and streamlink and a disk to write to, so it is opt-in and stays off on a serverless host.
export const recorderAvailable = () => env.RECORDER_ENABLED && Boolean(env.CLIPS_DIR)

export const statusOf = (row: { enabled: boolean; name: string; platform: string }) =>
  recordingStatus(row, {
    available: recorderAvailable(),
    live: new Set([...recordings].filter(([, entry]) => entry.live).map(([key]) => key)),
  })

// A clip belongs to everyone tracking the stream when it was cut, each with their own row over the one file. Answers the rows it added.
const storeClip = async (platform: Platform, name: string, stored: StoredClip) => {
  const trackers = await db
    .select({ id: channel.id, userId: channel.userId })
    .from(channel)
    .where(and(eq(channel.enabled, true), eq(channel.name, name), eq(channel.platform, platform)))
  if (!trackers.length) return []
  return db
    .insert(clip)
    .values(
      trackers.map((tracker) =>
        clipValues(tracker.userId, new Map([[streamKey({ name, platform }), tracker.id]]), stored),
      ),
    )
    .onConflictDoNothing({ target: [clip.userId, clip.fileKey] })
    .returning({ clipId: clip.id, userId: clip.userId })
}

const start = (platform: Platform, name: string, out: string) => {
  const key = streamKey({ name, platform })
  const entry: Recording = { live: false, stop: () => {} }
  entry.stop = watch({
    ai: "claude",
    onClip: async (stored) => {
      const owners = await storeClip(platform, name, stored).catch((error) => {
        console.error(`[recorder] ${key}: clip not stored: ${error}`)
        return []
      })
      if (owners.length) queueTranscripts([stored.fileKey])
    },
    onStatus: (status) => {
      entry.live = status === "live"
    },
    out,
    source: { channel: name, kind: "live", platform },
  })
  recordings.set(key, entry)
}

// Makes the running recordings match the enabled channels. Called at boot and after every change to a channel.
export const syncRecorder = async () => {
  if (!recorderAvailable() || !env.CLIPS_DIR) return
  const rows = await db
    .selectDistinct({ name: channel.name, platform: channel.platform })
    .from(channel)
    .where(eq(channel.enabled, true))
  const wanted = new Map(rows.map((row) => [streamKey(row), row]))
  const plan = planRecording(recordings.keys(), wanted.keys())
  for (const key of plan.stop) {
    recordings.get(key)?.stop()
    recordings.delete(key)
  }
  for (const key of plan.start) {
    const row = wanted.get(key)
    if (row) start(row.platform, row.name, env.CLIPS_DIR)
  }
}

export const stopRecorder = () => {
  for (const entry of recordings.values()) entry.stop()
  recordings.clear()
}

// The recordings are child processes of this one, and a plain kill would orphan them, so the shutdown hook stops them first.
export const startRecorder = () => {
  if (!recorderAvailable()) return
  onShutdown(stopRecorder)
  syncRecorder().catch((error) => console.error(`[recorder] could not start: ${error}`))
}
