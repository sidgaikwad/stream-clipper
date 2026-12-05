import { mkdir, readdir, rm } from "node:fs/promises"
import { join, relative, sep } from "node:path"

import type { AiBackend } from "@/ai"
import type { ChatMessage } from "@/chat"
import { cutFile } from "@/cutter"
import {
  chatDeviation,
  defaultDetectorOptions,
  heldByRaid,
  isChatSpike,
  isRaidMessage,
  raidStarts,
  spikeStrength,
  type DetectorOptions,
  type Spike,
} from "@/detector"
import type { StoredClip } from "@/library"
import {
  defaultLoudnessOptions,
  measureLoudness,
  median,
  type LoudnessOptions,
  type LoudnessSample,
} from "@/loudness"
import { offsetStamp, saveClip, type ClipMeta } from "@/output"
import { sourceSlug, type VodSource } from "@/sources"
import { downloadYoutubeChatReplay } from "@/youtube-chat"

export type VodSection = {
  end: number
  start: number
}

export type VodOptions = {
  ai: AiBackend
  detector?: Partial<DetectorOptions>
  keep?: boolean
  loudness?: Partial<LoudnessOptions>
  maxClips?: number
  ollamaModel?: string
  onClip?: (clip: StoredClip) => Promise<void> | void
  onInfo?: (info: { channel: string; title: string }) => void
  onProgress?: (message: string) => void
  out: string
  postRollMs?: number
  preRollMs?: number
  section?: VodSection
  signal?: AbortSignal
  source: VodSource
}

const MIN_CHAT_MESSAGES = 200

// A VOD is ranked rather than gated: every moment that stands out at all is a candidate and the strongest ones win, so the bar sits lower than the live detector's and the learning period is shorter.
export const vodDetectorOptions: DetectorOptions = {
  ...defaultDetectorOptions,
  threshold: 3,
  warmupMs: 60_000,
}

const firstAfter = (times: number[], t: number) => {
  let lo = 0
  let hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid]! <= t) lo = mid + 1
    else hi = mid
  }
  return lo
}

export const selectPeaks = (candidates: Spike[], separationMs: number) => {
  const chosen: Spike[] = []
  for (const candidate of [...candidates].sort((a, b) => spikeStrength(b) - spikeStrength(a))) {
    if (chosen.every((s) => Math.abs(s.at - candidate.at) >= separationMs)) chosen.push(candidate)
  }
  return chosen.sort((a, b) => a.at - b.at)
}

export const chatSpikes = (chat: ChatMessage[], durationMs: number, options: DetectorOptions) => {
  const { baselineMs, cooldownMs, warmupMs, windowMs } = options
  const times = chat.map((m) => m.at).sort((a, b) => a - b)
  const between = (from: number, to: number) => firstAfter(times, to) - firstAfter(times, from)
  const raids = raidStarts(chat.filter((m) => isRaidMessage(m.text)).map((m) => m.at))
  const candidates: Spike[] = []
  for (let now = Math.max(warmupMs, windowMs + 2_000); now <= durationMs; now += 2_000) {
    const windowStart = now - windowMs
    const messages = between(windowStart, now)
    // The same windows the live detector keeps: as many full ones as fit in the baseline before this window.
    const buckets = Math.floor(Math.min(baselineMs, windowStart) / windowMs)
    const counts = Array.from({ length: buckets }, (_, bucket) =>
      between(windowStart - (bucket + 1) * windowMs, windowStart - bucket * windowMs),
    )
    const norm = chatDeviation(messages, counts)
    if (isChatSpike(messages, norm, options) && !heldByRaid(windowStart, now, raids)) {
      candidates.push({
        at: windowStart,
        baseline: norm.baseline,
        detectedAt: now,
        signal: "chat",
        strength: norm.strength,
        value: messages,
      })
    }
  }
  return selectPeaks(candidates, cooldownMs)
}

export const audioSpikes = (samples: LoudnessSample[], options: LoudnessOptions) => {
  const { baselineMs, cooldownMs, minDb, thresholdDb, warmupMs, windowMs } = options
  const sorted = [...samples].sort((a, b) => a.at - b.at)
  const times = sorted.map((s) => s.at)
  const levels = (from: number, to: number) =>
    sorted.slice(firstAfter(times, from), firstAfter(times, to)).map((s) => s.db)
  const candidates: Spike[] = []
  for (const { at: now } of sorted) {
    if (now < warmupMs) continue
    const windowStart = now - windowMs
    const window = levels(windowStart, now)
    const before = levels(windowStart - baselineMs, windowStart)
    if (window.length < (windowMs / 1000) * 0.75 || before.length < 30) continue
    const value = window.reduce((sum, db) => sum + db, 0) / window.length
    const baseline = median(before)
    if (value >= minDb && value - baseline >= thresholdDb) {
      candidates.push({ at: windowStart, baseline, detectedAt: now, signal: "audio", value })
    }
  }
  return selectPeaks(candidates, cooldownMs)
}

// Tops up the chosen moments with the strongest extra ones, skipping any that sit on top of a moment already chosen. The two lists are ranked by different measures, so the chosen ones are never displaced.
export const fillPeaks = (chosen: Spike[], extra: Spike[], max: number, separationMs: number) => {
  const filled = [...chosen]
  for (const candidate of [...extra].sort((a, b) => spikeStrength(b) - spikeStrength(a))) {
    if (filled.length >= max) break
    if (filled.every((s) => Math.abs(s.at - candidate.at) >= separationMs)) filled.push(candidate)
  }
  return filled.sort((a, b) => a.at - b.at)
}

export const pickBest = (spikes: Spike[], max: number) =>
  [...spikes]
    .sort((a, b) => spikeStrength(b) - spikeStrength(a))
    .slice(0, max)
    .sort((a, b) => a.at - b.at)

// yt-dlp downloads a section through an ffmpeg child, which a kill of yt-dlp alone leaves running to the end of the download.
export const killTree = (pid: number) => {
  const children = Bun.spawnSync(["pgrep", "-P", String(pid)]).stdout.toString()
  for (const child of children.split("\n").filter(Boolean)) killTree(Number(child))
  try {
    process.kill(pid)
  } catch {
    return
  }
}

const run = async (args: string[], quiet = true, signal?: AbortSignal) => {
  signal?.throwIfAborted()
  const proc = Bun.spawn(args, { stderr: "pipe", stdout: quiet ? "pipe" : "inherit" })
  const kill = () => killTree(proc.pid)
  signal?.addEventListener("abort", kill, { once: true })
  const stdout = quiet ? await new Response(proc.stdout as ReadableStream).text() : ""
  const code = await proc.exited
  signal?.removeEventListener("abort", kill)
  signal?.throwIfAborted()
  if (code !== 0) throw new Error(`${args[0]} failed: ${await new Response(proc.stderr).text()}`)
  return stdout
}

export const processVod = async (options: VodOptions) => {
  const {
    ai,
    maxClips = 10,
    out,
    postRollMs = 15_000,
    preRollMs = 30_000,
    section,
    signal,
    source,
  } = options
  const log = (message: string) =>
    console.log(
      `[${new Date().toLocaleTimeString()}] [${source.platform} vod ${source.id}] ${message}`,
    )
  const progress = (message: string) => {
    signal?.throwIfAborted()
    options.onProgress?.(message)
  }
  const root = join(out, sourceSlug(source))
  const work = join(root, ".work")
  await mkdir(work, { recursive: true })

  try {
    progress("Reading the stream's details")
    const info = JSON.parse(await run(["yt-dlp", "-J", "--no-warnings", source.url], true, signal))
    const channel = String(info.uploader_id ?? info.uploader ?? info.channel ?? source.platform)
    options.onInfo?.({ channel, title: String(info.title ?? "") })
    const startMs = (section?.start ?? 0) * 1000
    const durationMs = ((section?.end ?? info.duration ?? 0) - (section?.start ?? 0)) * 1000
    log(
      `"${info.title}" by ${channel}, downloading ${Math.round(durationMs / 60_000)} min of video...`,
    )
    progress(`Downloading ${Math.round(durationMs / 60_000)} min of video`)

    await run(
      [
        "yt-dlp",
        "--no-warnings",
        "--progress",
        "--no-part",
        "-f",
        "bv*[height<=720]+ba/b[height<=720]/b",
        "--merge-output-format",
        "mp4",
        ...(section ? ["--download-sections", `*${section.start}-${section.end}`] : []),
        "-o",
        join(work, "source.%(ext)s"),
        source.url,
      ],
      false,
      signal,
    )
    const name = (await readdir(work)).find((f) => f.startsWith("source.") && f.endsWith(".mp4"))
    if (!name) throw new Error("yt-dlp did not produce source.mp4")
    const file = join(work, name)

    let chat: ChatMessage[] = []
    if (source.platform === "youtube") {
      log("downloading chat replay...")
      progress("Downloading the chat replay")
      chat = (await downloadYoutubeChatReplay(source.url, work, signal))
        .map((m) => ({ ...m, at: m.at - startMs }))
        .filter((m) => m.at >= 0 && m.at <= durationMs)
    }

    progress("Finding the best moments")
    const detector = { ...vodDetectorOptions, ...options.detector }
    let best: Spike[] = []
    if (chat.length >= MIN_CHAT_MESSAGES) {
      log(`finding chat peaks in ${chat.length} messages...`)
      best = pickBest(chatSpikes(chat, durationMs, detector), maxClips)
      log(`chat gave ${best.length} of ${maxClips} moments`)
    } else {
      log(chat.length ? "too little chat to judge by" : "no chat replay")
    }
    // A chat that is already flat out cannot rise much, so it may name fewer moments than were asked for; the loudest moments fill the rest.
    if (best.length < maxClips) {
      log("finding audio peaks...")
      const audio = audioSpikes(await measureLoudness(file), {
        ...defaultLoudnessOptions,
        thresholdDb: 4,
        warmupMs: 60_000,
        ...options.loudness,
      })
      const filled = fillPeaks(best, audio, maxClips, detector.cooldownMs)
      log(`audio added ${filled.length - best.length} of ${audio.length} peaks`)
      best = filled
    }
    log(`cutting ${best.length} clips`)

    const clips: ClipMeta[] = []
    for (const [index, spike] of best.entries()) {
      progress(`Cutting clip ${index + 1} of ${best.length}`)
      const from = Math.max(0, spike.at - preRollMs)
      const to = Math.min(durationMs, spike.detectedAt + postRollMs)
      const dir = join(root, offsetStamp(startMs + from))
      await mkdir(dir, { recursive: true })
      const clipFile = join(dir, "clip.mp4")
      await cutFile(file, from, to, clipFile)
      const meta = await saveClip({
        ai,
        channel,
        chat: chat
          .filter((m) => m.at >= from && m.at <= to)
          .map((m) => ({ ...m, at: m.at + startMs })),
        dir,
        file: clipFile,
        from: startMs + from,
        log,
        ollamaModel: options.ollamaModel,
        platform: source.platform,
        spike,
        to: startMs + to,
        vod: { id: source.id, title: String(info.title ?? ""), url: source.url },
      })
      clips.push(meta)
      await options.onClip?.({
        fileKey: relative(out, clipFile).split(sep).join("/"),
        meta,
        savedAt: Date.now(),
      })
    }

    log(`done: ${clips.length} clips in ${root}`)
    return clips
  } finally {
    // Also on a failure or a cancel, so a job that dies does not leave gigabytes of source video behind.
    if (!options.keep) await rm(work, { force: true, recursive: true })
  }
}
