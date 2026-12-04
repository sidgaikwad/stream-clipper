import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { concatArgs, concatList, coverArgs, framedArgs, splitArgs } from "@/shorts/graph"
import {
  floatingOverlay,
  FULL_CLIP_Y,
  fullOverlay,
  splitOverlay,
  TOP_CLIP_Y,
  topOverlay,
} from "@/shorts/layout"
import { loadFont } from "@/shorts/text"

export type TopEntry = {
  file: string
  label: string
  // Where in the clip its moment starts; the clipper keeps 30 seconds before a spike, so the reaction sits a little before that.
  startMs?: number
}

export type TopOptions = {
  // First place first. The Short plays them from last place up to first.
  entries: TopEntry[]
  log?: (message: string) => void
  output: string
  secondsPerEntry?: number
  // "below" keeps the whole clip and lists the places under it; "floating" fills the frame with the clip and floats the list over it.
  style?: "below" | "floating"
  title: string
}

export type FullOptions = {
  clip: string
  output: string
  subtitle?: string
  title: string
}

export type SplitRenderOptions = {
  background: string
  clip: string
  output: string
  title?: string
}

const DEFAULT_ENTRY_START_MS = 24_000

const ffmpeg = async (args: string[]) => {
  const proc = Bun.spawn(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", ...args], {
    stderr: "pipe",
    stdout: "ignore",
  })
  const errors = await new Response(proc.stderr).text()
  if ((await proc.exited) !== 0) throw new Error(`ffmpeg failed: ${errors.trim().slice(-600)}`)
}

export const probeDurationMs = async (file: string) => {
  const proc = Bun.spawn(
    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { stderr: "ignore", stdout: "pipe" },
  )
  const seconds = Number((await new Response(proc.stdout).text()).trim())
  if ((await proc.exited) !== 0 || !Number.isFinite(seconds)) {
    throw new Error(`could not read the length of ${file}`)
  }
  return seconds * 1000
}

// Loaded by name at run time so a bundler never follows it: sharp is a native module, and only a machine that renders needs it.
const rasterize = async (svg: string, file: string) => {
  const name = "sharp"
  const { default: sharp } = (await import(name)) as typeof import("sharp")
  await sharp(Buffer.from(svg)).png().toFile(file)
}

const withWork = async <T>(output: string, run: (work: string) => Promise<T>) => {
  await mkdir(dirname(output), { recursive: true })
  const work = await mkdtemp(join(tmpdir(), "short-"))
  try {
    return await run(work)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}

// The countdown: each entry is rendered as its own segment with the list as it stands at that point, then the segments are joined.
export const renderTop = ({
  entries,
  log,
  output,
  secondsPerEntry = 8,
  style = "below",
  title,
}: TopOptions) =>
  withWork(output, async (work) => {
    const font = await loadFont()
    const labels = entries.map((entry) => entry.label)
    const segments: string[] = []
    for (let current = entries.length - 1; current >= 0; current -= 1) {
      const entry = entries[current]!
      log?.(`place ${current + 1} of ${entries.length}: ${entry.label}`)
      const overlay = join(work, `overlay-${current}.png`)
      const draw = style === "floating" ? floatingOverlay : topOverlay
      await rasterize(draw({ current, font, labels, title }), overlay)
      const lengthMs = await probeDurationMs(entry.file)
      const durationMs = Math.min(secondsPerEntry * 1000, lengthMs)
      const startMs = Math.min(entry.startMs ?? DEFAULT_ENTRY_START_MS, lengthMs - durationMs)
      const segment = join(work, `segment-${current}.mp4`)
      const cut = {
        clip: entry.file,
        durationMs,
        output: segment,
        overlay,
        startMs: Math.max(0, startMs),
      }
      await ffmpeg(
        style === "floating" ? coverArgs(cut) : framedArgs({ ...cut, clipY: TOP_CLIP_Y }),
      )
      segments.push(segment)
    }
    const list = join(work, "segments.txt")
    await Bun.write(list, concatList(segments))
    await ffmpeg(concatArgs(list, output))
    return output
  })

export const renderFull = ({ clip, output, subtitle, title }: FullOptions) =>
  withWork(output, async (work) => {
    const overlay = join(work, "overlay.png")
    await rasterize(fullOverlay({ font: await loadFont(), subtitle, title }), overlay)
    await ffmpeg(
      framedArgs({
        clip,
        clipY: FULL_CLIP_Y,
        durationMs: await probeDurationMs(clip),
        output,
        overlay,
        startMs: 0,
      }),
    )
    return output
  })

export const renderSplit = ({ background, clip, output, title }: SplitRenderOptions) =>
  withWork(output, async (work) => {
    const overlay = join(work, "overlay.png")
    await rasterize(splitOverlay({ font: await loadFont(), title }), overlay)
    await ffmpeg(
      splitArgs({ background, clip, durationMs: await probeDurationMs(clip), output, overlay }),
    )
    return output
  })
