import type { Font } from "fontkit"

import { fitText, isRtl, textPath, textWidth, wrapText } from "@/shorts/text"

export const SHORT_WIDTH = 1080
export const SHORT_HEIGHT = 1920
export const SHORT_FPS = 30

// A 16:9 clip at the full width of the frame.
export const CLIP_HEIGHT = 608

// Where the clip sits in each template, from the top of the frame. The app draws its own chrome over roughly the top 15% and bottom 35% of a Short, so text stays between the two.
export const TOP_CLIP_Y = 340
export const FULL_CLIP_Y = 620
export const SPLIT_HEIGHT = SHORT_HEIGHT / 2
// The facecam stack: the streamer's camera fills the band above this line and the gameplay the rest, so the gameplay keeps the larger share.
export const FACECAM_HEIGHT = 720
// The ranked stack: a panel narrower than the frame, over a blurred copy of the clip, with the streamer's camera in its top part and the gameplay under it, meeting at the middle of the frame.
export const RANKED_PANEL = { camHeight: 640, playHeight: 840, width: 864, x: 108, y: 320 } as const
export const RANKED_SEAM = RANKED_PANEL.y + RANKED_PANEL.camHeight

// A box in a clip's frame, as fractions of its width and height, so it holds at any resolution.
export type FrameBox = {
  height: number
  width: number
  x: number
  y: number
}

// The smallest box worth cutting out: 5% of the frame each way.
const MIN_BOX = 0.05

// A box kept inside the frame and no smaller than the least worth cutting out.
export const clampBox = (box: FrameBox): FrameBox => {
  const width = Math.min(1, Math.max(MIN_BOX, box.width))
  const height = Math.min(1, Math.max(MIN_BOX, box.height))
  return {
    height,
    width,
    x: Math.min(1 - width, Math.max(0, box.x)),
    y: Math.min(1 - height, Math.max(0, box.y)),
  }
}

const MARGIN = 60
export const ACCENT = "#ffd60a"
export const INK = "#0b0b0f"

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SHORT_WIDTH}" height="${SHORT_HEIGHT}">${body}</svg>`

// White text with a dark outline, the one treatment that stays readable over any video.
export const outlined = (font: Font, paths: string, fill = "#fff") => {
  // Paths are drawn in font units and scaled down, so the outline is sized in font units too: 14% of the text size.
  const stroke = 0.14 * font.unitsPerEm
  return `<g fill="${fill}" stroke="${INK}" stroke-width="${stroke.toFixed(0)}" stroke-linejoin="round" paint-order="stroke">${paths}</g>`
}

const centered = (
  font: Font,
  text: string,
  size: number,
  y: number,
  maxWidth: number,
  fill = "#fff",
) => {
  const fitted = fitText(font, text, size, maxWidth)
  const x = (SHORT_WIDTH - textWidth(font, fitted.text, fitted.size)) / 2
  return outlined(font, textPath(font, fitted.text, fitted.size, x, y).svg, fill)
}

// A title of one or two lines, its last baseline at `bottom`; a second line is drawn in `second`.
const titleBlock = (font: Font, title: string, size: number, bottom: number, second = "#fff") => {
  const lines = wrapText(font, title.toUpperCase(), size, SHORT_WIDTH - MARGIN * 2, 2)
  return lines
    .map((line, index) =>
      centered(
        font,
        line,
        size,
        bottom - (lines.length - 1 - index) * size * 1.12,
        SHORT_WIDTH - MARGIN * 2,
        index > 0 ? second : "#fff",
      ),
    )
    .join("")
}

export type TopOverlay = {
  // The entry being played, counted from 0 for first place.
  current: number
  font: Font
  // One label per entry, first place first.
  labels: string[]
  title: string
}

const ROW_HEIGHT = 76
const ROW_GAP = 12
const LIST_X = 430
const LIST_WIDTH = 450
const LIST_Y = TOP_CLIP_Y + CLIP_HEIGHT + 52

// The countdown: a pinned title, the place being played as a big number on the left, and the list on the right, where a place gets its name once its clip has started.
export const topOverlay = ({ current, font, labels, title }: TopOverlay) => {
  const rows = labels
    .map((label, index) => {
      const y = LIST_Y + index * (ROW_HEIGHT + ROW_GAP)
      const active = index === current
      const revealed = index >= current
      const box = `<rect x="${LIST_X}" y="${y}" width="${LIST_WIDTH}" height="${ROW_HEIGHT}" rx="18" fill="${active ? ACCENT : INK}" fill-opacity="${active ? 1 : 0.62}"/>`
      const color = active ? INK : revealed ? "#fff" : "#8d8d99"
      const number = textPath(font, `${index + 1}`, 44, LIST_X + 24, y + 54).svg
      const fitted = fitText(font, revealed ? label : "?", 38, LIST_WIDTH - 110)
      const name = textPath(font, fitted.text, fitted.size, LIST_X + 84, y + 51).svg
      return `${box}<g fill="${color}">${number}${name}</g>`
    })
    .join("")
  const place = `#${current + 1}`
  const placeSize = 250
  const placeX = (LIST_X - textWidth(font, place, placeSize)) / 2
  const big = outlined(font, textPath(font, place, placeSize, placeX, LIST_Y + 230).svg, ACCENT)
  return svg(`${titleBlock(font, title, 84, TOP_CLIP_Y - 44)}${big}${rows}`)
}

const FLOAT_ROW = 78
const FLOAT_WIDTH = 470
// The bottom of the list: low on the left, stopping short of the band where the Shorts app draws the channel name and caption.
const FLOAT_BOTTOM = 1480

// A row of a list floating over the clip as white outlined text: the place being played larger and in the accent color, and a place not reached yet only its number.
const floatingRow = (
  font: Font,
  {
    current,
    label,
    place,
    x,
    y,
  }: { current: number; label: string; place: number; x: number; y: number },
) => {
  const active = place === current
  const text = place >= current ? `${place + 1}. ${label}` : `${place + 1}.`
  const fitted = fitText(font, text, active ? 58 : 44, FLOAT_WIDTH)
  return outlined(
    font,
    textPath(font, fitted.text, fitted.size, x, y).svg,
    active ? ACCENT : "#fff",
  )
}

// The other countdown: the clip fills the frame and the list floats over its lower left as white outlined text, with no panel behind it, kept out of the middle so it never covers the action. It stays on screen for the whole Short.
export const floatingOverlay = ({ current, font, labels, title }: TopOverlay) => {
  const top = FLOAT_BOTTOM - labels.length * FLOAT_ROW
  const rows = labels
    .map((label, place) =>
      floatingRow(font, {
        current,
        label,
        place,
        x: MARGIN,
        y: top + place * FLOAT_ROW + FLOAT_ROW * 0.72,
      }),
    )
    .join("")
  return svg(`${titleBlock(font, title, 84, 400)}${rows}`)
}

export type RankedOverlay = TopOverlay & {
  // A few words for the clip being played, drawn where the camera meets the gameplay.
  caption?: string
}

const RANKED_TITLE_BOTTOM = 268
const RANKED_LIST_X = 44
// The lowest baseline of the list over the seam and the highest under it, so the seam stays clear for the caption.
const RANKED_ABOVE = RANKED_SEAM - 64
const RANKED_BELOW = RANKED_SEAM + 112
const RANKED_ROW_GAP = 160
// How far the rows over the seam may reach up the camera.
const RANKED_REACH = 320
const SEAM_CAPTION_SIZE = 64

// Where the ranked list's rows sit, first place first: the first half over the seam and the rest under it, closer together the more places there are.
export const rankedRows = (count: number) => {
  const above = Math.ceil(count / 2)
  const gap = Math.min(RANKED_ROW_GAP, RANKED_REACH / Math.max(1, above - 1))
  return Array.from({ length: count }, (_, place) =>
    place < above
      ? Math.round(RANKED_ABOVE - (above - 1 - place) * gap)
      : Math.round(RANKED_BELOW + (place - above) * gap),
  )
}

// The countdown on a facecam stack: the title on top with its second line in the accent color, the list down the left edge over the panel, and the caption of the clip being played across the seam in the accent color.
export const rankedOverlay = ({ caption, current, font, labels, title }: RankedOverlay) => {
  const rows = rankedRows(labels.length)
    .map((y, place) =>
      floatingRow(font, { current, label: labels[place] ?? "", place, x: RANKED_LIST_X, y }),
    )
    .join("")
  const text = caption?.trim().toUpperCase()
  const seam = text
    ? centered(
        font,
        text,
        SEAM_CAPTION_SIZE,
        RANKED_SEAM + (SEAM_CAPTION_SIZE * CAP_HEIGHT) / 2,
        RANKED_PANEL.width - 48,
        ACCENT,
      )
    : ""
  return svg(`${titleBlock(font, title, 84, RANKED_TITLE_BOTTOM, ACCENT)}${rows}${seam}`)
}

export type TitleOverlay = {
  font: Font
  title: string
}

// A clip filling the frame under a pinned title.
export const titleOverlay = ({ font, title }: TitleOverlay) =>
  svg(titleBlock(font, title, 84, STORY_TITLE_BOTTOM))

export type StoryOverlay = {
  // The part being played, counted from 0 for the first.
  current: number
  font: Font
  parts: number
  title: string
}

const STORY_TITLE_BOTTOM = 400
const STORY_BAR_Y = 432
const STORY_BAR_HEIGHT = 14
const STORY_BAR_GAP = 14

// A story: the clip fills the frame under a pinned title, and under the title a bar for each part, lit up to the one playing, so a viewer sees there is more to come and stays for the payoff.
export const storyOverlay = ({ current, font, parts, title }: StoryOverlay) => {
  const width = (SHORT_WIDTH - MARGIN * 2 - STORY_BAR_GAP * (parts - 1)) / parts
  const bars = Array.from({ length: parts }, (_, index) => {
    const x = MARGIN + index * (width + STORY_BAR_GAP)
    const lit = index <= current
    return `<rect x="${x.toFixed(1)}" y="${STORY_BAR_Y}" width="${width.toFixed(1)}" height="${STORY_BAR_HEIGHT}" rx="${STORY_BAR_HEIGHT / 2}" fill="${lit ? ACCENT : "#fff"}" fill-opacity="${lit ? 1 : 0.5}" stroke="${INK}" stroke-width="4" paint-order="stroke"/>`
  }).join("")
  return svg(`${titleBlock(font, title, 84, STORY_TITLE_BOTTOM)}${bars}`)
}

// Where the parts of a full clip Short go, for a clip of one shape.
export type FullLayout = {
  captionTop: number
  // The box the clip is fitted into, centered across the frame.
  clipHeight: number
  clipWidth: number
  clipY: number
  hookTop: number
  // The top of the streamer's name tag.
  tagY: number
  // Where the title's last line sits, and how big it is.
  titleBottom: number
  titleSize: number
}

// A clip no taller than this for its width is laid out as a band across the middle; 16:9 is 0.5625.
const BAND_ASPECT = 0.6
const FULL_TAG_HEIGHT = 84
const even = (value: number) => Math.round(value / 2) * 2

// The full clip layout for a clip `width` by `height`. A wide clip sits in a band across the middle, the title above it and the streamer's name under it. A taller one (vertical, square, 4:3) gets a box its own shape, as big as the frame allows and centered, with the title pinned near the top, the name under the title, and the hook and captions where the other full-frame templates have them.
export const fullLayout = ({ height, width }: { height: number; width: number }): FullLayout => {
  const aspect = height / width
  if (!(aspect > BAND_ASPECT)) {
    return {
      captionTop: CAPTION_TOP.full,
      clipHeight: CLIP_HEIGHT,
      clipWidth: SHORT_WIDTH,
      clipY: FULL_CLIP_Y,
      hookTop: HOOK_TOP.full,
      tagY: FULL_CLIP_Y + CLIP_HEIGHT + 36,
      titleBottom: FULL_CLIP_Y - 56,
      titleSize: 92,
    }
  }
  const clipHeight = even(Math.min(SHORT_HEIGHT, SHORT_WIDTH * aspect))
  const tagY = STORY_TITLE_BOTTOM + 36
  return {
    captionTop: CAPTION_TOP.smart,
    clipHeight,
    clipWidth: even(Math.min(SHORT_WIDTH, SHORT_HEIGHT / aspect)),
    clipY: even((SHORT_HEIGHT - clipHeight) / 2),
    hookTop: tagY + FULL_TAG_HEIGHT,
    tagY,
    titleBottom: STORY_TITLE_BOTTOM,
    titleSize: 84,
  }
}

export type FullOverlay = {
  font: Font
  // Where things go for the clip's shape; a 16:9 clip's band when left out.
  layout?: FullLayout
  subtitle?: string
  title: string
}

// One clip played whole: a title and, optionally, who it is, placed for the clip's shape.
export const fullOverlay = ({ font, layout, subtitle, title }: FullOverlay) => {
  const place = layout ?? fullLayout({ height: 1080, width: 1920 })
  const tag = subtitle
    ? (() => {
        const fitted = fitText(font, subtitle, 46, SHORT_WIDTH - MARGIN * 4)
        const width = textWidth(font, fitted.text, fitted.size) + 64
        const x = (SHORT_WIDTH - width) / 2
        const y = place.tagY
        return `<rect x="${x.toFixed(1)}" y="${y}" width="${width.toFixed(1)}" height="${FULL_TAG_HEIGHT}" rx="${FULL_TAG_HEIGHT / 2}" fill="${ACCENT}"/><g fill="${INK}">${textPath(font, fitted.text, fitted.size, x + 32, y + 58).svg}</g>`
      })()
    : ""
  return svg(`${titleBlock(font, title, place.titleSize, place.titleBottom)}${tag}`)
}

export type SplitOverlay = {
  font: Font
  title?: string
}

// Two videos stacked: a line where they meet and, optionally, a title sitting on it.
const seamOverlay = (font: Font, seamY: number, title?: string) => {
  const seam = `<rect x="0" y="${seamY - 4}" width="${SHORT_WIDTH}" height="8" fill="${INK}"/>`
  if (!title) return svg(seam)
  const fitted = fitText(font, title.toUpperCase(), 64, SHORT_WIDTH - MARGIN * 4)
  const width = textWidth(font, fitted.text, fitted.size) + 80
  const x = (SHORT_WIDTH - width) / 2
  const pill = `<rect x="${x.toFixed(1)}" y="${seamY - 60}" width="${width.toFixed(1)}" height="120" rx="60" fill="${ACCENT}" stroke="${INK}" stroke-width="8"/>`
  const text = `<g fill="${INK}">${textPath(font, fitted.text, fitted.size, x + 40, seamY + fitted.size * 0.36).svg}</g>`
  return svg(`${seam}${pill}${text}`)
}

// The clip over gameplay.
export const splitOverlay = ({ font, title }: SplitOverlay) =>
  seamOverlay(font, SPLIT_HEIGHT, title)

// The streamer's camera over their gameplay.
export const facecamOverlay = ({ font, title }: SplitOverlay) =>
  seamOverlay(font, FACECAM_HEIGHT, title)

export type VersusOverlay = {
  font: Font
  // Who is on top, then who is under them.
  names: [string, string]
  title?: string
}

const VS_RADIUS = 72
const NAME_HEIGHT = 84
// A name stops short of the badge in the middle of the seam.
const NAME_WIDTH = SHORT_WIDTH / 2 - VS_RADIUS - MARGIN - 24

const namePill = (font: Font, name: string, y: number) => {
  const fitted = fitText(font, name, 46, NAME_WIDTH - 64)
  const width = textWidth(font, fitted.text, fitted.size) + 64
  return `<rect x="${MARGIN}" y="${y}" width="${width.toFixed(1)}" height="${NAME_HEIGHT}" rx="${NAME_HEIGHT / 2}" fill="${INK}" fill-opacity="0.78"/><g fill="#fff">${textPath(font, fitted.text, fitted.size, MARGIN + 32, y + 58).svg}</g>`
}

// Two streamers on the same moment, one over the other: the seam between them with a VS badge on it, each one's name against the seam, and, optionally, a title on top.
export const versusOverlay = ({ font, names, title }: VersusOverlay) => {
  const seam = `<rect x="0" y="${SPLIT_HEIGHT - 4}" width="${SHORT_WIDTH}" height="8" fill="${INK}"/>`
  const badge = `<circle cx="${SHORT_WIDTH / 2}" cy="${SPLIT_HEIGHT}" r="${VS_RADIUS}" fill="${ACCENT}" stroke="${INK}" stroke-width="8"/>`
  const vsWidth = textWidth(font, "VS", 64)
  const label = `<g fill="${INK}">${textPath(font, "VS", 64, (SHORT_WIDTH - vsWidth) / 2, SPLIT_HEIGHT + 23).svg}</g>`
  const top = namePill(font, names[0], SPLIT_HEIGHT - 36 - NAME_HEIGHT)
  const bottom = namePill(font, names[1], SPLIT_HEIGHT + 36)
  const heading = title ? titleBlock(font, title, 76, 330) : ""
  return svg(`${heading}${seam}${badge}${label}${top}${bottom}`)
}

// Captions are drawn on a band the width of the frame, at a height that suits each template: under the clip where there is room, otherwise over its lower part, clear of the title and the list (under the list on the ranked stack). Facecams tend to sit in a lower corner, which is why a template with room keeps them off the clip.
export const CAPTION_HEIGHT = 240
export const CAPTION_TOP = {
  facecam: 1000,
  float: 780,
  full: 1340,
  ranked: 1400,
  smart: 1000,
  split: 640,
  story: 1000,
  top: 708,
  versus: 580,
} as const

export type CaptionOverlay = {
  // The word being said, counted from 0; -1 for none.
  active: number
  font: Font
  words: string[]
}

const CAPTION_SIZE = 84
const ACTIVE_SCALE = 1.15

// One caption: its words in white with a dark outline, the one being said larger and in the accent color. A caption with no words is an empty band.
export const captionOverlay = ({ active, font, words }: CaptionOverlay) => {
  const band = (body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHORT_WIDTH}" height="${CAPTION_HEIGHT}">${body}</svg>`
  if (!words.length) return band("")
  const texts = words.map((word) => word.toUpperCase())
  const sizes = texts.map((_, index) =>
    index === active ? CAPTION_SIZE * ACTIVE_SCALE : CAPTION_SIZE,
  )
  const space = CAPTION_SIZE * 0.28
  const natural =
    texts.reduce((sum, text, index) => sum + textWidth(font, text, sizes[index]!), 0) +
    space * (texts.length - 1)
  const scale = Math.min(1, (SHORT_WIDTH - MARGIN * 2) / natural)
  let x = (SHORT_WIDTH - natural * scale) / 2
  const baseline = CAPTION_HEIGHT * 0.62
  // Words of a caption that reads right to left, Arabic, are placed from the right.
  const order = texts.map((_, index) => index)
  if (isRtl(texts.join(" "))) order.reverse()
  const paths = order
    .map((index) => {
      const text = texts[index]!
      const size = sizes[index]! * scale
      const drawn = outlined(
        font,
        textPath(font, text, size, x, baseline).svg,
        index === active ? ACCENT : "#fff",
      )
      x += textWidth(font, text, size) + space * scale
      return drawn
    })
    .join("")
  return band(paths)
}

// The hook is drawn on a band the width of the frame over the first seconds: over the clip where it has room (over the camera on facecam), otherwise under the title, and always above the captions.
export const HOOK_HEIGHT = 260
export const HOOK_TOP = {
  facecam: 330,
  float: 440,
  full: 760,
  ranked: 310,
  smart: 480,
  split: 290,
  story: 480,
  top: 360,
  versus: 320,
} as const

export type HookOverlay = {
  font: Font
  text: string
}

const HOOK_SIZE = 104
const HOOK_LINE = HOOK_SIZE * 1.1
// Capital letters stand about this much of the text size above the baseline.
const CAP_HEIGHT = 0.72

// The hook: a few words in big yellow outlined capitals, on one line or two, centered in its band.
export const hookOverlay = ({ font, text }: HookOverlay) => {
  const width = SHORT_WIDTH - MARGIN * 2
  const lines = wrapText(font, text.toUpperCase(), HOOK_SIZE, width, 2)
  const height = HOOK_SIZE * CAP_HEIGHT + (lines.length - 1) * HOOK_LINE
  const first = (HOOK_HEIGHT - height) / 2 + HOOK_SIZE * CAP_HEIGHT
  const body = lines
    .map((line, index) => centered(font, line, HOOK_SIZE, first + index * HOOK_LINE, width, ACCENT))
    .join("")
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SHORT_WIDTH}" height="${HOOK_HEIGHT}">${body}</svg>`
}
