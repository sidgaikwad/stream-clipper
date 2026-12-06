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
// Past either of these a frame is blown up so far it turns soft: twice in, or a crop under 540 pixels of the source tall.
export const MAX_ZOOM = 2
const MIN_CROP_HEIGHT = 540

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
    .replace(/[^\p{L}\p{M}\p{N}'?! ]/gu, " ")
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

// One design per layout, best pick first. The split layout pairs its pick with the calm before the moment: the frame given, or else the earliest.
export const designs = (
  frames: ThumbnailFrame[],
  picks: ThumbnailPick[],
  calm?: number,
): ThumbnailDesign[] => {
  if (!picks.length) return []
  return THUMBNAIL_LAYOUTS.map((layout, index) => {
    const pick = picks[index % picks.length]!
    const frame = frames[pick.frame]!
    if (layout !== "split") return { frame, layout, pick }
    const fallback = pick.frame === 0 ? frames.length - 1 : 0
    const before = frames[calm !== undefined && calm !== pick.frame ? calm : fallback]
    return { before, frame, layout, pick }
  })
}

// AI picks first, then the best of the rest, so every layout gets a frame of its own.
export const fillPicks = (chosen: ThumbnailPick[], basic: ThumbnailPick[]) =>
  [...chosen, ...basic.filter((pick) => !chosen.some((other) => other.frame === pick.frame))].slice(
    0,
    THUMBNAIL_LAYOUTS.length,
  )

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

// The words broken into at most `count` lines, where the widest line comes out narrowest.
export const balancedLines = (font: Font, text: string, count: number) => {
  const words = text.split(/\s+/).filter(Boolean)
  let best = [words.join(" ")]
  let widest = Infinity
  const walk = (start: number, left: number, taken: string[]) => {
    if (left === 1) {
      const lines = [...taken, words.slice(start).join(" ")]
      const width = Math.max(...lines.map((line) => textWidth(font, line, 1)))
      if (width < widest) {
        best = lines
        widest = width
      }
      return
    }
    for (let end = start + 1; end <= words.length - left + 1; end += 1) {
      walk(end, left - 1, [...taken, words.slice(start, end).join(" ")])
    }
  }
  if (words.length) walk(0, Math.min(count, words.length), [])
  return best
}

// One line is kept down to 75% of the full size, two down to 55%, then three take what fits, down to 35%; past that the words are cut.
const LINE_SHARES = [0.75, 0.55, 0.35]
const blockHeight = (lines: number, size: number) =>
  size * CAP_HEIGHT + (lines - 1) * size * LEADING

// The fewest balanced lines that keep the words big, within the width and, when given, the height.
export const fitHeadline = (
  font: Font,
  text: string,
  size: number,
  maxWidth: number,
  maxHeight = Infinity,
) => {
  const upper = text.trim().replace(/\s+/g, " ").toUpperCase()
  for (const [index, share] of LINE_SHARES.entries()) {
    const lines = balancedLines(font, upper, index + 1)
    const widest = Math.max(...lines.map((line) => textWidth(font, line, 1)), 1e-6)
    const tallest = maxHeight / blockHeight(lines.length, 1)
    const fitted = Math.floor(Math.min(size, (maxWidth / widest) * 0.995, tallest))
    if (fitted >= size * share) return { lines, size: fitted }
  }
  const minSize = Math.round(size * LINE_SHARES.at(-1)!)
  return {
    lines: balancedLines(font, upper, LINE_SHARES.length).map(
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
    maxHeight,
    maxWidth,
    size,
  }: { centerX: number; centerY: number; maxHeight?: number; maxWidth: number; size: number },
) => {
  const fitted = fitHeadline(font, text, size, maxWidth, maxHeight)
  const height = blockHeight(fitted.lines.length, fitted.size)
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

// The frame filling the picture, pushed in on the subject, the words over a dark wash at the top. No mark: the subject already fills the picture.
const cover = async (sharp: Sharp, font: Font, design: ThumbnailDesign, size: ThumbnailSize) => {
  const sharpest = Math.max(1, Math.min(MAX_ZOOM, design.frame.height / MIN_CROP_HEIGHT))
  const zoom = clamp(design.pick.zoom, 1, sharpest)
  const { image } = cropped(sharp, design.frame, design.pick.focus, size, zoom)
  const overlay = svgOf(
    size,
    shade(size, 0, TEXT_Y * size.height * 2.2) +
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
        maxHeight: band * 0.82,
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

const SHEET_COLUMNS = 4
const TILE = { height: 270, width: 480 }
const SHEET_GAP = 8

// The frames on one numbered grid, in time order, for an AI to look over in a single read; faint lines split each frame into the 3 by 3 grid it names places by.
export const contactSheet = async (frames: ThumbnailFrame[], output: string) => {
  const sharp = await loadSharp()
  const font = await loadFont()
  const rows = Math.ceil(frames.length / SHEET_COLUMNS)
  const size = {
    height: rows * TILE.height + (rows + 1) * SHEET_GAP,
    width: SHEET_COLUMNS * TILE.width + (SHEET_COLUMNS + 1) * SHEET_GAP,
  }
  const place = (index: number) => ({
    left: SHEET_GAP + (index % SHEET_COLUMNS) * (TILE.width + SHEET_GAP),
    top: SHEET_GAP + Math.floor(index / SHEET_COLUMNS) * (TILE.height + SHEET_GAP),
  })
  const tiles = await Promise.all(
    frames.map(async (frame, index) => ({
      input: await sharp(frame.file).resize(TILE.width, TILE.height, { fit: "cover" }).toBuffer(),
      ...place(index),
    })),
  )
  const labels = frames
    .map((_, index) => {
      const { left, top } = place(index)
      const number = `${index + 1}`
      const width = textWidth(font, number, 44) + 28
      const grid = [1, 2]
        .map(
          (third) =>
            `<line x1="${left + (TILE.width * third) / 3}" y1="${top}" x2="${left + (TILE.width * third) / 3}" y2="${top + TILE.height}"/><line x1="${left}" y1="${top + (TILE.height * third) / 3}" x2="${left + TILE.width}" y2="${top + (TILE.height * third) / 3}"/>`,
        )
        .join("")
      return `<g stroke="#fff" stroke-opacity="0.35" stroke-width="2">${grid}</g><rect x="${left + 10}" y="${top + 10}" width="${width.toFixed(1)}" height="60" rx="12" fill="${INK}" fill-opacity="0.85"/><g fill="#fff">${textPath(font, number, 44, left + 24, top + 57).svg}</g>`
    })
    .join("")
  await sharp({ create: { background: INK, channels: 3, ...size } })
    .composite([...tiles, { input: Buffer.from(svgOf(size, labels)) }])
    .jpeg({ quality: 85 })
    .toFile(output)
  return output
}

const seconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(3)

// Frames are studied from a copy this size, which is plenty for both measures and quick.
const SMALL = { height: 270, width: 480 }

// Where the eye goes in a small copy, by sharp's attention finder (detail, color, skin), as fractions of the frame. The crop is narrow and as tall as the copy, so the point is read in the copy's own pixels.
const attention = async (sharp: Sharp, small: Buffer): Promise<Focus> => {
  const { info } = await sharp(small)
    .resize(Math.round(SMALL.width * 0.32), SMALL.height, { fit: "cover", position: "attention" })
    .toBuffer({ resolveWithObject: true })
  return {
    x: clamp((info.attentionX ?? SMALL.width / 2) / SMALL.width, 0, 1),
    y: clamp((info.attentionY ?? SMALL.height / 2) / SMALL.height, 0, 1),
  }
}

const smallCopy = (sharp: Sharp, file: string) =>
  sharp(file).resize(SMALL.width, SMALL.height, { fit: "fill" }).toBuffer()

// A part of a frame, as fractions of its width and height from the top left.
export type Area = { height: number; left: number; top: number; width: number }

// Skin by its color, a test that holds across skin tones: a blue difference of 77 to 127 and a red difference of 133 to 173 in YCbCr.
export const isSkin = (r: number, g: number, b: number) => {
  const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b
  const cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173
}

// Less skin than this share of an area is taken to be no face at all.
const MIN_SKIN_SHARE = 0.03

type Skin = { count: number; share: number; x: number; y: number }

// How much of an area of raw RGB pixels is skin, and the middle of it, as fractions of the whole picture.
export const skinIn = (
  pixels: Uint8Array,
  size: { height: number; width: number },
  area: Area,
  channels = 3,
): Skin => {
  const left = clamp(Math.round(area.left * size.width), 0, size.width)
  const top = clamp(Math.round(area.top * size.height), 0, size.height)
  const right = clamp(Math.round((area.left + area.width) * size.width), left, size.width)
  const bottom = clamp(Math.round((area.top + area.height) * size.height), top, size.height)
  let count = 0
  let sumX = 0
  let sumY = 0
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const at = (y * size.width + x) * channels
      if (isSkin(pixels[at]!, pixels[at + 1]!, pixels[at + 2]!)) {
        count += 1
        sumX += x + 0.5
        sumY += y + 0.5
      }
    }
  }
  const pixelsIn = Math.max(1, (right - left) * (bottom - top))
  return {
    count,
    share: count / pixelsIn,
    x: count ? sumX / count / size.width : 0,
    y: count ? sumY / count / size.height : 0,
  }
}

// The nine cells of a 3 by 3 grid over a frame.
export const GRID_CELLS: Area[] = Array.from({ length: 9 }, (_, index) => ({
  height: 1 / 3,
  left: (index % 3) / 3,
  top: Math.floor(index / 3) / 3,
  width: 1 / 3,
}))

// Where a face most likely is in raw RGB pixels: the middle of the skin in the first of the areas that holds enough of it, or else in the cell of the frame that holds the most; null when no cell does.
export const findFace = (
  pixels: Uint8Array,
  size: { height: number; width: number },
  areas: Area[],
  channels = 3,
): Focus | null => {
  for (const area of areas) {
    const skin = skinIn(pixels, size, area, channels)
    if (skin.share >= MIN_SKIN_SHARE) return { x: skin.x, y: skin.y }
  }
  const best = GRID_CELLS.map((cell) => skinIn(pixels, size, cell, channels)).toSorted(
    (a, b) => b.share - a.share,
  )[0]!
  return best.share >= MIN_SKIN_SHARE ? { x: best.x, y: best.y } : null
}

// Where a face most likely is in a frame, looking first in the areas given.
export const faceIn = async (frame: Pick<ThumbnailFrame, "file">, areas: Area[]) => {
  const sharp = await loadSharp()
  const { data, info } = await sharp(frame.file)
    .resize(SMALL.width, SMALL.height, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return findFace(data, info, areas, info.channels)
}

const LAPLACIAN = [0, 1, 0, 1, -4, 1, 0, 1, 0]

// How crisp a frame is and where the eye goes in it, both read from a small copy.
const study = async (sharp: Sharp, file: string) => {
  const meta = await sharp(file).metadata()
  const small = await smallCopy(sharp, file)
  const edges = await sharp(small)
    .greyscale()
    .convolve({ height: 3, kernel: LAPLACIAN, offset: 128, width: 3 })
    .stats()
  return {
    focus: await attention(sharp, small),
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

// What a chooser answers: a pick per layout, best first, and the calm frame for the split layout.
export type ThumbnailChoice = { calm?: number; picks: ThumbnailPick[] }

// Looks at the frames, saved in `work`, and picks; Claude does it in thumbnail-ai.ts.
export type ThumbnailChooser = (
  frames: ThumbnailFrame[],
  work: string,
  signal?: AbortSignal,
) => Promise<ThumbnailChoice>

export type ThumbnailOptions = {
  // Picks the frames and writes the words; without one, or when it fails, they are picked by loudness and sharpness.
  choose?: ThumbnailChooser
  clip: string
  log?: (message: string) => void
  // Where each variant is saved, one per layout: cover, framed, split.
  outputs: string[]
  signal?: AbortSignal
  // Read for the words when it is short enough; stock lines otherwise.
  title: string
}

export type ThumbnailResult = {
  // Why the chooser's picks were not used; null when they were or there was no chooser.
  error: unknown
  source: "ai" | "basic"
  thumbnails: Thumbnail[]
}

// Thumbnails for a clip: real frames around its moment, punched up, pushed in, and lettered, one per layout.
export const makeThumbnails = async ({
  choose,
  clip,
  log,
  outputs,
  signal,
  title,
}: ThumbnailOptions): Promise<ThumbnailResult> => {
  const work = await mkdtemp(join(tmpdir(), "thumbnail-"))
  try {
    log?.("Taking frames")
    const frames = await grabFrames({ clip, signal, work })
    const basic = basicPicks(frames, title)
    let choice: ThumbnailChoice = { picks: basic }
    let error: unknown = null
    let source: ThumbnailResult["source"] = "basic"
    if (choose) {
      log?.("Picking frames")
      try {
        const chosen = await choose(frames, work, signal)
        choice = { calm: chosen.calm, picks: fillPicks(chosen.picks, basic) }
        source = "ai"
      } catch (problem) {
        signal?.throwIfAborted()
        error = problem
      }
    }
    log?.("Drawing thumbnails")
    const thumbnails: Thumbnail[] = []
    for (const [index, design] of designs(frames, choice.picks, choice.calm).entries()) {
      const output = outputs[index]
      if (!output) break
      signal?.throwIfAborted()
      await composeThumbnail(design, output)
      thumbnails.push({
        atMs: design.frame.atMs,
        file: output,
        layout: design.layout,
        text: design.pick.text,
      })
    }
    return { error, source, thumbnails }
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}
