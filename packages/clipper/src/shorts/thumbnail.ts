import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import type { Font } from "fontkit"

import type { LoudnessSample } from "@/loudness"
import { ACCENT, INK, outlined, SHORT_HEIGHT, SHORT_WIDTH } from "@/shorts/layout"
import { findMoment } from "@/shorts/render"
import { run } from "@/shorts/run"
import { fitText, loadFont, textPath, textWidth } from "@/shorts/text"

type SharpModule = typeof import("sharp")
type Sharp = SharpModule["default"]

// Loaded by name at run time, as in render.ts: sharp is a native module, and only a machine that renders needs it.
const loadSharp = async () => {
  const name = "sharp"
  return ((await import(name)) as SharpModule).default
}

export type ThumbnailSize = { height: number; width: number }

export const VERTICAL_THUMBNAIL: ThumbnailSize = {
  height: SHORT_HEIGHT,
  width: SHORT_WIDTH,
}

// A point in a frame, as fractions of its width and height from the top left.
export type Focus = { x: number; y: number }

export type ThumbnailFrame = {
  atMs: number
  file: string
  // Where the eye goes in the frame, as sharp's attention finder sees it.
  focus: Focus
  height: number
  // The mean level of the second around the frame, in dB.
  loudness: number
  // How crisp the frame is: high for a still, sharp picture, low for motion blur.
  sharpness: number
  width: number
}

export const THUMBNAIL_LAYOUTS = ["cover", "framed", "split"] as const
export type ThumbnailLayout = (typeof THUMBNAIL_LAYOUTS)[number]

export const THUMBNAIL_MARKS = ["arrow", "circle", "none"] as const
export type ThumbnailMark = (typeof THUMBNAIL_MARKS)[number]

// One variant: which frame, where its subject is and how far to push in on it, the words on it, and whether to point the subject out.
export type ThumbnailPick = {
  focus: Focus
  frame: number
  mark: ThumbnailMark
  text: string
  // How far the full-bleed layout pushes in, 1 showing the frame's whole height.
  zoom: number
}

export const DEFAULT_ZOOM = 1.1
// Past this a frame is blown up so far it turns soft.
export const MAX_ZOOM = 2

// What a variant is drawn from: a pick, its layout, and for the split layout the frame before the moment.
export type ThumbnailDesign = {
  before?: ThumbnailFrame
  frame: ThumbnailFrame
  layout: ThumbnailLayout
  pick: ThumbnailPick
}

export const FRAME_COUNT = 12
// The reaction follows the moment, so frames run from a little before the peak to well after it.
const BEFORE_PEAK_MS = 2_000
const AFTER_PEAK_MS = 6_000

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

// When to take each frame, evenly spaced around the peak and kept inside the clip.
export const frameTimes = (peakMs: number, durationMs: number, count = FRAME_COUNT) => {
  const last = Math.max(0, durationMs - 200)
  const span = Math.min(BEFORE_PEAK_MS + AFTER_PEAK_MS, last)
  const start = clamp(peakMs - BEFORE_PEAK_MS, 0, last - span)
  const step = count > 1 ? span / (count - 1) : 0
  return Array.from({ length: count }, (_, index) => Math.round(start + step * index))
}

const SILENCE_DB = -91

// The mean level of the second around a moment.
export const loudnessAt = (loudness: LoudnessSample[], atMs: number) => {
  const near = loudness.filter((sample) => Math.abs(sample.at - atMs) <= 500)
  return near.length ? near.reduce((sum, sample) => sum + sample.db, 0) / near.length : SILENCE_DB
}

const spread = (values: number[]) => {
  const min = Math.min(...values)
  const range = Math.max(...values) - min
  return values.map((value) => (range > 0 ? (value - min) / range : 0))
}

// The best frames without AI, best first: loud for the reaction, sharp so the face is not a blur, and spaced apart so the variants differ.
export const rankFrames = (
  frames: Pick<ThumbnailFrame, "atMs" | "loudness" | "sharpness">[],
  count: number,
  minGapMs = 1_500,
) => {
  const loud = spread(frames.map((frame) => frame.loudness))
  const crisp = spread(frames.map((frame) => frame.sharpness))
  const order = frames
    .map((_, index) => ({
      index,
      score: loud[index]! * 0.6 + crisp[index]! * 0.4,
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ index }) => index)
  const chosen: number[] = []
  for (const gap of [minGapMs, minGapMs / 2, 0]) {
    for (const index of order) {
      if (chosen.length >= count || chosen.includes(index)) continue
      if (chosen.every((other) => Math.abs(frames[other]!.atMs - frames[index]!.atMs) >= gap)) {
        chosen.push(index)
      }
    }
  }
  return chosen
}

const STOCK_TEXT = ["NO WAY", "WAIT FOR IT", "CHAT LOST IT"]

// Words for the thumbnails without AI: the title itself when it is short enough to read at a glance, then stock lines.
export const basicTexts = (title: string) => {
  const words = title
    .replace(/#\S+/g, " ")
    .replace(/[^\p{L}\p{N}'?! ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
  const own = words.length >= 1 && words.length <= 4 ? [words.join(" ").toUpperCase()] : []
  return [...new Set([...own, ...STOCK_TEXT])].slice(0, THUMBNAIL_LAYOUTS.length)
}

export const basicPicks = (
  frames: Pick<ThumbnailFrame, "atMs" | "focus" | "loudness" | "sharpness">[],
  title: string,
): ThumbnailPick[] => {
  const texts = basicTexts(title)
  return rankFrames(frames, THUMBNAIL_LAYOUTS.length).map((frame, index) => ({
    focus: frames[frame]!.focus,
    frame,
    mark: "none",
    text: texts[index % texts.length]!,
    zoom: DEFAULT_ZOOM,
  }))
}

// One design per layout, best pick first. The split layout pairs its pick with the earliest frame, the calm before the moment.
export const designs = (frames: ThumbnailFrame[], picks: ThumbnailPick[]): ThumbnailDesign[] => {
  if (!picks.length) return []
  return THUMBNAIL_LAYOUTS.map((layout, index) => {
    const pick = picks[index % picks.length]!
    const frame = frames[pick.frame]!
    if (layout !== "split") return { frame, layout, pick }
    const before = pick.frame === 0 ? frames.at(-1)! : frames[0]!
    return { before, frame, layout, pick }
  })
}

export type Crop = { height: number; left: number; top: number; width: number }

// The part of a frame shown at an aspect ratio, pushed in by `zoom` and centered on the focus as far as the frame allows.
export const coverCrop = (
  frame: { height: number; width: number },
  aspect: number,
  focus: Focus,
  zoom = 1,
): Crop => {
  let width = frame.width
  let height = frame.height
  if (width / height > aspect) width = height * aspect
  else height = width / aspect
  width = clamp(Math.round(width / zoom), 1, frame.width)
  height = clamp(Math.round(height / zoom), 1, frame.height)
  return {
    height,
    left: clamp(Math.round(focus.x * frame.width - width / 2), 0, frame.width - width),
    top: clamp(Math.round(focus.y * frame.height - height / 2), 0, frame.height - height),
    width,
  }
}

// Where a point of the frame lands once cropped, as fractions of the crop.
export const inCrop = (crop: Crop, frame: { height: number; width: number }, focus: Focus) => ({
  x: (focus.x * frame.width - crop.left) / crop.width,
  y: (focus.y * frame.height - crop.top) / crop.height,
})

// DM Sans capitals stand about this much of the type size tall.
const CAP_HEIGHT = 0.72
const LEADING = 1.04

// Two lines broken where they come out closest in width.
export const balancedLines = (font: Font, text: string, size: number) => {
  const words = text.split(/\s+/).filter(Boolean)
  let best = [words.join(" ")]
  let widest = Infinity
  for (let cut = 1; cut < words.length; cut += 1) {
    const lines = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")]
    const width = Math.max(...lines.map((line) => textWidth(font, line, size)))
    if (width < widest) {
      best = lines
      widest = width
    }
  }
  return best
}

// A single line is kept down to this share of the full size before the words go to two lines.
const ONE_LINE_SHARE = 0.75

// One line when it fits near the full size, otherwise two balanced lines at the largest size that fits; past half the size the words are cut to fit.
export const fitHeadline = (font: Font, text: string, size: number, maxWidth: number) => {
  const upper = text.trim().replace(/\s+/g, " ").toUpperCase()
  const single = Math.min(size, (maxWidth / Math.max(textWidth(font, upper, 1), 1e-6)) * 0.995)
  if (single >= size * ONE_LINE_SHARE) return { lines: [upper], size: Math.floor(single) }
  const minSize = Math.round(size * 0.5)
  for (let tried = size; tried >= minSize; tried -= 4) {
    const lines = balancedLines(font, upper, tried)
    if (lines.every((line) => textWidth(font, line, tried) <= maxWidth)) {
      return { lines, size: tried }
    }
  }
  return {
    lines: balancedLines(font, upper, minSize).map(
      (line) => fitText(font, line, minSize, maxWidth, minSize).text,
    ),
    size: minSize,
  }
}

// The words in the accent color with the Shorts outline and a soft shadow, centered on a point.
export const headline = (
  font: Font,
  text: string,
  {
    centerX,
    centerY,
    maxWidth,
    size,
  }: { centerX: number; centerY: number; maxWidth: number; size: number },
) => {
  const fitted = fitHeadline(font, text, size, maxWidth)
  const height = fitted.size * CAP_HEIGHT + (fitted.lines.length - 1) * fitted.size * LEADING
  const top = centerY - height / 2
  const shadow = (fitted.size * 0.05).toFixed(1)
  return fitted.lines
    .map((line, index) => {
      const x = centerX - textWidth(font, line, fitted.size) / 2
      const y = top + fitted.size * CAP_HEIGHT + index * fitted.size * LEADING
      const paths = textPath(font, line, fitted.size, x, y).svg
      return `<g opacity="0.5" transform="translate(${shadow} ${shadow})">${outlined(font, paths, INK)}</g>${outlined(font, paths, ACCENT)}`
    })
    .join("")
}

const MARK_COLOR = "#ff3b30"

type Point = { x: number; y: number }

// A ring around the subject.
export const circleMark = (center: Point, radius: number) => {
  const ring = (color: string, width: number) =>
    `<circle cx="${center.x.toFixed(1)}" cy="${center.y.toFixed(1)}" r="${radius.toFixed(1)}" fill="none" stroke="${color}" stroke-width="${width}"/>`
  return `${ring(INK, 30)}${ring(MARK_COLOR, 16)}`
}

// An arrow from the open side of the picture, its point stopping short of the subject.
export const arrowMark = (
  subject: Point,
  radius: number,
  area: { height: number; left: number; top: number; width: number },
) => {
  const fromLeft = subject.x - area.left > area.width / 2
  const fromBelow = subject.y - area.top < area.height * 0.35
  const reach = radius * 2.4
  const from = {
    x: clamp(subject.x + (fromLeft ? -reach : reach), area.left + 40, area.left + area.width - 40),
    y: clamp(subject.y + (fromBelow ? reach : -reach), area.top + 40, area.top + area.height - 40),
  }
  const dx = subject.x - from.x
  const dy = subject.y - from.y
  const length = Math.hypot(dx, dy) - radius
  if (length < radius) return ""
  const shaft = radius * 0.2
  const head = Math.min(radius * 0.7, length * 0.5)
  const wide = radius * 0.65
  const points = [
    [0, -shaft / 2],
    [length - head, -shaft / 2],
    [length - head, -wide / 2],
    [length, 0],
    [length - head, wide / 2],
    [length - head, shaft / 2],
    [0, shaft / 2],
  ]
    .map(([x, y]) => `${x!.toFixed(1)},${y!.toFixed(1)}`)
    .join(" ")
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI
  return `<polygon points="${points}" transform="translate(${from.x.toFixed(1)} ${from.y.toFixed(1)}) rotate(${angle.toFixed(1)})" fill="${MARK_COLOR}" stroke="${INK}" stroke-width="10" stroke-linejoin="round" paint-order="stroke"/>`
}

const markSvg = (
  mark: ThumbnailMark,
  subject: Point,
  radius: number,
  area: { height: number; left: number; top: number; width: number },
) =>
  mark === "circle"
    ? circleMark(subject, radius)
    : mark === "arrow"
      ? arrowMark(subject, radius, area)
      : ""

const svgOf = (size: ThumbnailSize, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}">${body}</svg>`

// More color and contrast than a stream frame has, and a little sharper after being blown up.
const punch = (image: import("sharp").Sharp) =>
  image.modulate({ brightness: 1.04, saturation: 1.35 }).linear(1.15, -19).sharpen({ sigma: 1 })

const cropped = (
  sharp: Sharp,
  frame: ThumbnailFrame,
  focus: Focus,
  size: ThumbnailSize,
  zoom: number,
) => {
  const crop = coverCrop(frame, size.width / size.height, focus, zoom)
  const image = punch(sharp(frame.file).extract(crop).resize(size.width, size.height))
  return { crop, image }
}

// A dark wash behind the words, fading out down the picture.
const shade = (size: ThumbnailSize, from: number, to: number) =>
  `<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.7"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect x="0" y="${from}" width="${size.width}" height="${to - from}" fill="url(#shade)"/>`

const textSize = (size: ThumbnailSize) => Math.round(size.width * 0.17)
const MARGIN = 0.065
// Where the words sit, down the picture: inside the 3:4 and 1:1 crops Instagram's grid and feed take from the middle of a Reel's cover.
const TEXT_Y = 0.28

// The frame filling the picture, pushed in on the subject, the words over a dark wash at the top.
const cover = async (sharp: Sharp, font: Font, design: ThumbnailDesign, size: ThumbnailSize) => {
  const zoom = clamp(design.pick.zoom, 1, MAX_ZOOM)
  const { crop, image } = cropped(sharp, design.frame, design.pick.focus, size, zoom)
  const at = inCrop(crop, design.frame, design.pick.focus)
  const subject = { x: at.x * size.width, y: at.y * size.height }
  const radius = size.width * 0.14
  const overlay = svgOf(
    size,
    shade(size, 0, TEXT_Y * size.height * 2.2) +
      markSvg(design.pick.mark, subject, radius, {
        height: size.height,
        left: 0,
        top: 0,
        width: size.width,
      }) +
      headline(font, design.pick.text, {
        centerX: size.width / 2,
        centerY: TEXT_Y * size.height,
        maxWidth: size.width * (1 - MARGIN * 2),
        size: textSize(size),
      }),
  )
  return image.composite([{ input: Buffer.from(overlay) }])
}

// The frame as a card, pushed in on the subject, over a blurred and darkened copy of itself, the words above it.
const framed = async (sharp: Sharp, font: Font, design: ThumbnailDesign, size: ThumbnailSize) => {
  const background = await sharp(design.frame.file)
    .extract(coverCrop(design.frame, size.width / size.height, design.pick.focus))
    .resize(Math.round(size.width / 8), Math.round(size.height / 8))
    .blur(4)
    .toBuffer()
  const margin = Math.round(size.width * 0.045)
  const card = {
    height: 0,
    left: margin,
    top: 0,
    width: size.width - margin * 2,
  }
  card.height = Math.round((card.width * 3) / 4)
  card.top = Math.round(size.height * 0.56 - card.height / 2)
  const radius = Math.round(size.width * 0.035)
  const { crop, image } = cropped(sharp, design.frame, design.pick.focus, card, 1.35)
  const mask = Buffer.from(
    svgOf(card, `<rect width="${card.width}" height="${card.height}" rx="${radius}" fill="#fff"/>`),
  )
  const front = await image
    .ensureAlpha()
    .composite([{ blend: "dest-in", input: mask }])
    .png()
    .toBuffer()
  const at = inCrop(crop, design.frame, design.pick.focus)
  const subject = {
    x: card.left + at.x * card.width,
    y: card.top + at.y * card.height,
  }
  const overlay = svgOf(
    size,
    `<rect x="${card.left}" y="${card.top}" width="${card.width}" height="${card.height}" rx="${radius}" fill="none" stroke="#fff" stroke-width="10"/>` +
      markSvg(design.pick.mark, subject, card.width * 0.12, card) +
      headline(font, design.pick.text, {
        centerX: size.width / 2,
        centerY: card.top / 2 + size.height * 0.02,
        maxWidth: size.width * (1 - MARGIN * 2),
        size: textSize(size),
      }),
  )
  return sharp(background)
    .resize(size.width, size.height)
    .modulate({ brightness: 0.55, saturation: 1.2 })
    .composite([{ input: front, left: card.left, top: card.top }, { input: Buffer.from(overlay) }])
}

// The share of the picture the band between the two frames of the split layout takes.
const BAND_SHARE = 0.18

// The calm before the moment over the reaction, the words on a dark band between them so they never cover a face.
const split = async (sharp: Sharp, font: Font, design: ThumbnailDesign, size: ThumbnailSize) => {
  const band = Math.round(size.height * BAND_SHARE)
  const panel = { height: Math.round((size.height - band) / 2), width: size.width }
  const lower = size.height - panel.height
  const before = design.before ?? design.frame
  const first = await cropped(sharp, before, before.focus, panel, 1.1).image.toBuffer()
  const { crop, image } = cropped(sharp, design.frame, design.pick.focus, panel, 1.1)
  const second = await image.toBuffer()
  const at = inCrop(crop, design.frame, design.pick.focus)
  const subject = { x: at.x * panel.width, y: lower + at.y * panel.height }
  const overlay = svgOf(
    size,
    markSvg(design.pick.mark, subject, panel.width * 0.12, { ...panel, left: 0, top: lower }) +
      headline(font, design.pick.text, {
        centerX: size.width / 2,
        centerY: size.height / 2,
        maxWidth: size.width * (1 - MARGIN * 2),
        size: Math.round(textSize(size) * 0.85),
      }),
  )
  return sharp({
    create: { background: INK, channels: 3, height: size.height, width: size.width },
  }).composite([
    { input: first, left: 0, top: 0 },
    { input: second, left: 0, top: lower },
    { input: Buffer.from(overlay) },
  ])
}

const LAYOUT = { cover, framed, split }

// One variant saved as a JPEG, small enough for YouTube's 2 MB limit.
export const composeThumbnail = async (
  design: ThumbnailDesign,
  output: string,
  size: ThumbnailSize = VERTICAL_THUMBNAIL,
) => {
  const sharp = await loadSharp()
  const image = await LAYOUT[design.layout](sharp, await loadFont(), design, size)
  // A composite is applied last, so the layered picture is flattened before it is encoded.
  const flat = await image.png().toBuffer()
  await mkdir(dirname(output), { recursive: true })
  await sharp(flat).jpeg({ mozjpeg: true, quality: 86 }).toFile(output)
  return output
}

const seconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(3)

const LAPLACIAN = [0, 1, 0, 1, -4, 1, 0, 1, 0]

// How crisp a frame is and where the eye goes in it, both read from a small copy.
const study = async (sharp: Sharp, file: string) => {
  const meta = await sharp(file).metadata()
  const small = await sharp(file).resize(480, 270, { fit: "fill" }).toBuffer()
  const edges = await sharp(small)
    .greyscale()
    .convolve({ height: 3, kernel: LAPLACIAN, offset: 128, width: 3 })
    .stats()
  const { info } = await sharp(small)
    .resize(152, 270, { fit: "cover", position: "attention" })
    .toBuffer({ resolveWithObject: true })
  const focus = {
    x: clamp((info.attentionX ?? 240) / 480, 0, 1),
    y: clamp((info.attentionY ?? 135) / 270, 0, 1),
  }
  return {
    focus,
    height: meta.height ?? 0,
    sharpness: edges.channels[0]!.stdev,
    width: meta.width ?? 0,
  }
}

// The frames around the clip's moment, saved as JPEGs in `work`, each with what the picking needs to know.
export const grabFrames = async ({
  clip,
  count = FRAME_COUNT,
  signal,
  work,
}: {
  clip: string
  count?: number
  signal?: AbortSignal
  work: string
}) => {
  const sharp = await loadSharp()
  const { durationMs, loudness, peakMs } = await findMoment(clip)
  const frames: ThumbnailFrame[] = []
  for (const [index, atMs] of frameTimes(peakMs, durationMs, count).entries()) {
    const file = join(work, `frame-${String(index + 1).padStart(2, "0")}.jpg`)
    await run(
      [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        seconds(atMs),
        "-i",
        clip,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        file,
      ],
      { signal },
    )
    if (!(await Bun.file(file).exists())) continue
    frames.push({
      atMs,
      file,
      loudness: loudnessAt(loudness, atMs),
      ...(await study(sharp, file)),
    })
  }
  if (!frames.length) throw new Error(`could not read any frames from ${clip}`)
  return frames
}

export type Thumbnail = {
  // Where in the clip the frame was taken.
  atMs: number
  file: string
  layout: ThumbnailLayout
  text: string
}

export type ThumbnailOptions = {
  clip: string
  log?: (message: string) => void
  // Where each variant is saved, one per layout: cover, framed, split.
  outputs: string[]
  signal?: AbortSignal
  // Read for the words when it is short enough; stock lines otherwise.
  title: string
}

// Thumbnails for a clip: real frames around its moment, punched up, pushed in, and lettered, one per layout.
export const makeThumbnails = async ({ clip, log, outputs, signal, title }: ThumbnailOptions) => {
  const work = await mkdtemp(join(tmpdir(), "thumbnail-"))
  try {
    log?.("Taking frames")
    const frames = await grabFrames({ clip, signal, work })
    const picks = basicPicks(frames, title)
    log?.("Drawing thumbnails")
    const made: Thumbnail[] = []
    for (const [index, design] of designs(frames, picks).entries()) {
      const output = outputs[index]
      if (!output) break
      signal?.throwIfAborted()
      await composeThumbnail(design, output)
      made.push({
        atMs: design.frame.atMs,
        file: output,
        layout: design.layout,
        text: design.pick.text,
      })
    }
    return made
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}
