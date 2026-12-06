import { dirname, join } from "node:path"

import { askClaude } from "@/ai"
import { drawnLanguage, languageRule } from "@/languages"
import type { ClipMeta } from "@/output"
import {
  contactSheet,
  DEFAULT_ZOOM,
  faceIn,
  MAX_ZOOM,
  THUMBNAIL_LAYOUTS,
  type Area,
  type ThumbnailChooser,
  type ThumbnailPick,
} from "@/shorts/thumbnail"
import type { ViralStory } from "@/viral"

// Where in a frame its subject is, as Claude names it: a cell of a 3 by 3 grid. Claude places a subject far better by name than by coordinates.
export const REGIONS = [
  "bottom",
  "bottom-left",
  "bottom-right",
  "center",
  "left",
  "right",
  "top",
  "top-left",
  "top-right",
] as const
export type Region = (typeof REGIONS)[number]

// How much of the frame the subject takes, which sets how far to push in.
export const SUBJECT_SIZES = ["large", "medium", "small"] as const
export type SubjectSize = (typeof SUBJECT_SIZES)[number]

const SIZE_ZOOM: Record<SubjectSize, number> = { large: DEFAULT_ZOOM, medium: 1.5, small: MAX_ZOOM }

// Claude is offered the arrow alone: it points from outside, so a face a little off where Claude placed it is still pointed at, where a ring around the wrong spot looks broken.
export const AI_MARKS = ["arrow", "none"] as const

export type ClaudeThumbnails = {
  calm: number
  picks: {
    frame: number
    mark: string
    region: string
    size: string
    text: string
  }[]
}

export const thumbnailSchema = (frameCount: number) => ({
  properties: {
    calm: { maximum: frameCount, minimum: 1, type: "integer" },
    picks: {
      items: {
        properties: {
          frame: { maximum: frameCount, minimum: 1, type: "integer" },
          mark: { enum: [...AI_MARKS], type: "string" },
          region: { enum: [...REGIONS], type: "string" },
          size: { enum: [...SUBJECT_SIZES], type: "string" },
          text: { type: "string" },
        },
        required: ["frame", "mark", "region", "size", "text"],
        type: "object",
      },
      maxItems: THUMBNAIL_LAYOUTS.length,
      minItems: 1,
      type: "array",
    },
  },
  required: ["calm", "picks"],
  type: "object",
})

// The cell a region names, as fractions of the frame.
export const regionCell = (region: Region): Area => {
  const column = region.endsWith("left") ? 0 : region.endsWith("right") ? 2 : 1
  const row = region.startsWith("top") ? 0 : region.startsWith("bottom") ? 2 : 1
  return { height: 1 / 3, left: column / 3, top: row / 3, width: 1 / 3 }
}

// The cell with half a cell around it, kept inside the frame: where to look for the face, so it is found even when Claude names the cell next to it.
export const searchArea = (cell: Area): Area => {
  const left = Math.max(0, cell.left - cell.width / 2)
  const top = Math.max(0, cell.top - cell.height / 2)
  return {
    height: Math.min(1, cell.top + cell.height * 1.5) - top,
    left,
    top,
    width: Math.min(1, cell.left + cell.width * 1.5) - left,
  }
}

const CHAT_WINDOW_MS = 10_000
const MAX_CHAT_LINES = 30

// The parts of a viral clip's breakdown that say what pulled viewers in, which is what a thumbnail's words have to do again.
export type ThumbnailStory = Pick<ViralStory, "hook" | "payoff" | "whyItWorked">

// What Claude is told about the clip besides its frames: whose it is, what the Short is called, what chat said at the moment, and for a clip that went viral, its breakdown.
export const thumbnailContext = (
  title: string,
  meta: ClipMeta | null,
  story: ThumbnailStory | null = null,
) => {
  const lines: string[] = []
  if (meta?.channel) lines.push(`Streamer: ${meta.channel.replace(/^@/, "")}`)
  if (title.trim()) lines.push(`The Short's title: ${title.trim()}`)
  if (meta?.review)
    lines.push(`What happened, judged from chat: ${meta.review.title}. ${meta.review.reason}`)
  const spikeAt = meta?.spike?.at
  const chat =
    spikeAt === undefined
      ? []
      : (meta?.chat ?? [])
          .filter((message) => Math.abs(message.at - spikeAt) <= CHAT_WINDOW_MS)
          .slice(-MAX_CHAT_LINES)
  if (chat.length) lines.push("Chat at the moment:", ...chat.map((message) => message.text))
  if (story) {
    lines.push(
      "This clip went viral. Its breakdown, to write each pick's text from:",
      ...[
        ["What hooks viewers", story.hook],
        ["The payoff", story.payoff],
        ["Why it worked", story.whyItWorked],
      ].flatMap(([label, text]) => (text?.trim() ? [`${label}: ${text.trim()}`] : [])),
    )
  }
  return lines.join("\n")
}

export const thumbnailPrompt = (frameCount: number, context: string, language?: string | null) => {
  const rule = languageRule(drawnLanguage(language), "each pick's text")
  // Said first and last: said once, haiku answered in English anyway.
  return [
    ...(rule ? [rule, ""] : []),
    "You design thumbnails for a YouTube Shorts channel of livestream clips.",
    `Read sheet.jpg in this folder, and only that file. It shows ${frameCount} frames from a clip around its big moment, numbered 1 to ${frameCount} in time order, under a second apart. Faint lines split each frame into a 3 by 3 grid.`,
    `Pick the ${THUMBNAIL_LAYOUTS.length} best frames for a thumbnail, best first: a clear, strong reaction on the streamer's face (shock, laughter, rage, disbelief), eyes open, not blurred or mid-blink. Prefer picks that differ from each other.`,
    "For each pick give:",
    "- text: 2 to 4 words printed big on the thumbnail. A hook that makes someone want to watch, in plain words; no emojis, hashtags or quotation marks, not the title word for word, and different for each pick.",
    `- region: the grid cell the streamer's face is in, in that frame: ${REGIONS.join(", ")}. On a stream the face is often in a small webcam box in a corner.`,
    "- size: how much of the frame the face takes: small (a webcam box, under a fifth of the frame's height), medium, or large (most of the frame).",
    '- mark: "arrow" to point at the face only when that adds something, such as an expression someone could miss; otherwise "none".',
    "Also give calm: the number of a frame from before the moment, calm or setting it up, for a before-and-after layout.",
    ...(context ? ["", context] : []),
    ...(rule ? ["", rule] : []),
  ].join("\n")
}

const MAX_WORDS = 4

// The words as they can be printed: letters, numbers and a little punctuation, at most four words.
export const cleanText = (text: string) =>
  text
    .replace(/[^\p{L}\p{M}\p{N}'?!. ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_WORDS)
    .join(" ")
    .toUpperCase()

export type AiPick = ThumbnailPick & { cell: Area }

// Claude's answer held to what can be drawn: frames that exist, once each, numbered from 0, with printable words, centered on the face's cell and pushed in by its size.
export const aiChoice = (
  answer: ClaudeThumbnails,
  frameCount: number,
): { calm?: number; picks: AiPick[] } => {
  const valid = (frame: number) => Number.isInteger(frame) && frame >= 1 && frame <= frameCount
  const picks: AiPick[] = []
  for (const pick of answer.picks ?? []) {
    const text = cleanText(pick.text ?? "")
    if (!valid(pick.frame) || !text || picks.some((other) => other.frame === pick.frame - 1)) {
      continue
    }
    const cell = regionCell(
      REGIONS.includes(pick.region as Region) ? (pick.region as Region) : "center",
    )
    picks.push({
      cell,
      focus: { x: cell.left + cell.width / 2, y: cell.top + cell.height / 2 },
      frame: pick.frame - 1,
      mark: pick.mark === "arrow" ? "arrow" : "none",
      text,
      zoom: SIZE_ZOOM[pick.size as SubjectSize] ?? DEFAULT_ZOOM,
    })
  }
  if (!picks.length) throw new Error("claude: it picked no frame that could be used")
  return { calm: valid(answer.calm) ? answer.calm - 1 : undefined, picks }
}

// Haiku reads the sheet and answers in well under this.
const CLAUDE_TIMEOUT_MS = 120_000

const readNotes = async (clip: string) => {
  const notes = Bun.file(join(dirname(clip), "meta.json"))
  if (!(await notes.exists())) return null
  return (await notes.json().catch(() => null)) as ClipMeta | null
}

// Claude looks over the frames and picks, reading only the folder they are in through the CLI's Read tool; the face is then placed by the skin in the cell Claude named, or around it, or in the cell with the most skin, or else at the middle of Claude's cell.
export const claudeChooser =
  ({
    clip,
    language = null,
    story = null,
    title,
  }: {
    clip: string
    // What the Short is written in; its words are drawn in it when the font can draw it.
    language?: string | null
    story?: ThumbnailStory | null
    title: string
  }): ThumbnailChooser =>
  async (frames, work, signal) => {
    await contactSheet(frames, join(work, "sheet.jpg"))
    const context = thumbnailContext(title, await readNotes(clip), story)
    const timeout = AbortSignal.timeout(CLAUDE_TIMEOUT_MS)
    const answer = await askClaude<ClaudeThumbnails>(
      thumbnailPrompt(frames.length, context, language),
      thumbnailSchema(frames.length),
      { cwd: work, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, tools: ["Read"] },
    )
    const choice = aiChoice(answer, frames.length)
    const picks = await Promise.all(
      choice.picks.map(async ({ cell, ...pick }) => ({
        ...pick,
        focus: (await faceIn(frames[pick.frame]!, [cell, searchArea(cell)])) ?? pick.focus,
      })),
    )
    return { calm: choice.calm, picks }
  }
