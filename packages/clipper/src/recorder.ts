import { mkdir, readdir, rm } from "node:fs/promises"
import { join } from "node:path"

import type { Segment } from "@/cutter"

export const SEGMENT_SECONDS = 10

export type RecorderOptions = {
  bufferMs: number
  dir: string
  log: (message: string) => void
  name: string
  onStatus?: (status: RecorderStatus) => void
  quality: string
  url: string
}

export type RecorderStatus = "live" | "offline"

const LIVE_AFTER_MS = 15_000

export const listSegments = async (dir: string): Promise<Segment[]> => {
  const names = await readdir(dir).catch(() => [] as string[])
  return names
    .filter((name) => /^\d+\.ts$/.test(name))
    .map((name) => ({ path: join(dir, name), start: Number.parseInt(name, 10) * 1000 }))
    .sort((a, b) => a.start - b.start)
}

export const startRecorder = ({
  bufferMs,
  dir,
  log,
  name,
  onStatus,
  quality,
  url,
}: RecorderOptions) => {
  let stopped = false
  let streamlink: Bun.Subprocess | undefined
  let ffmpeg: Bun.Subprocess | undefined

  const record = async () => {
    await mkdir(dir, { recursive: true })
    while (!stopped) {
      streamlink = Bun.spawn(["streamlink", "--stdout", "--twitch-disable-ads", url, quality], {
        stderr: "ignore",
        stdout: "pipe",
      })
      ffmpeg = Bun.spawn(
        [
          "ffmpeg",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          "pipe:0",
          "-c",
          "copy",
          "-f",
          "segment",
          "-segment_time",
          String(SEGMENT_SECONDS),
          "-reset_timestamps",
          "1",
          "-strftime",
          "1",
          join(dir, "%s.ts"),
        ],
        { stderr: "inherit", stdin: streamlink.stdout as ReadableStream },
      )
      log(`recording ${name} (${quality})`)
      // An offline channel ends streamlink within seconds, so a process that outlives this is writing video.
      const live = setTimeout(() => onStatus?.("live"), LIVE_AFTER_MS)
      await ffmpeg.exited
      clearTimeout(live)
      onStatus?.("offline")
      streamlink.kill()
      if (stopped) break
      log(`${name} is offline or the stream dropped, retrying in 60s`)
      await Bun.sleep(60_000)
    }
  }

  const prune = setInterval(async () => {
    const cutoff = Date.now() - bufferMs
    for (const segment of await listSegments(dir)) {
      if (segment.start < cutoff) await rm(segment.path, { force: true })
    }
  }, 30_000)

  void record()

  return () => {
    stopped = true
    clearInterval(prune)
    streamlink?.kill()
    ffmpeg?.kill()
  }
}
