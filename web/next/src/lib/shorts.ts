import type { InferRequestType } from "hono/client"

import type { apiClient } from "@/lib/api/client"
import { LANGUAGE_LABELS, type StreamLanguage } from "@/lib/streamers"

export type ShortTemplateId =
  | "facecam"
  | "float"
  | "full"
  | "ranked"
  | "smart"
  | "split"
  | "story"
  | "top"
  | "versus"

export type ShortTemplate = {
  // A countdown ranks its clips and names each on a list; a story plays them in order with no list.
  countdown: boolean
  // Whether fast cuts work on it: not on a countdown's short places, nor a versus whose sides must stay in step.
  cuts: boolean
  description: string
  id: ShortTemplateId
  maxClips: number
  minClips: number
  name: string
  // Each clip's name is drawn on the Short, so it can be changed.
  named: boolean
  // How a message about its clips names it.
  noun: string
  // Whether it needs a title; a stacked template carries one only as an optional pill.
  titled: boolean
}

export const MIN_COUNTDOWN = 2
export const MAX_COUNTDOWN = 10
// The longest title the API takes.
export const MAX_TITLE = 80
// Hook text as the API takes it: a few words, short enough to fill one or two lines.
export const MAX_HOOK_CHARS = 60
export const MAX_HOOK_WORDS = 6
export const MIN_HOOK_WORDS = 3
// A voiceover line the API writes: about three seconds of speech.
export const MAX_LINE_WORDS = 10
export const MAX_STORY = 4
// How long a one-clip Short may be asked to run, as the API takes it.
export const MIN_LENGTH_SECONDS = 5
export const MAX_LENGTH_SECONDS = 180

const single = { countdown: false, maxClips: 1, minClips: 1, named: false, noun: "This template" }

// In the order the picker shows them: the three countdowns, the two that put clips together, then the single-clip formats.
export const SHORT_TEMPLATES: ShortTemplate[] = [
  {
    countdown: true,
    cuts: false,
    description: "The clip fills the screen and the ranked list floats bottom-left in white.",
    id: "float",
    maxClips: MAX_COUNTDOWN,
    minClips: MIN_COUNTDOWN,
    name: "Top list, floating",
    named: true,
    noun: "A countdown",
    titled: true,
  },
  {
    countdown: true,
    cuts: false,
    description: "The whole clip on top, with a big place number and the list under it.",
    id: "top",
    maxClips: MAX_COUNTDOWN,
    minClips: MIN_COUNTDOWN,
    name: "Top list, under the clip",
    named: true,
    noun: "A countdown",
    titled: true,
  },
  {
    countdown: true,
    cuts: false,
    description:
      "Each streamer's camera on top and their gameplay under it, the list down the left, a caption on the seam.",
    id: "ranked",
    maxClips: MAX_COUNTDOWN,
    minClips: MIN_COUNTDOWN,
    name: "Top list, facecam stack",
    named: true,
    noun: "A countdown",
    titled: true,
  },
  {
    countdown: false,
    cuts: true,
    description:
      "2 to 4 clips from one stream back to back, full screen: the setup, the build-up, the payoff.",
    id: "story",
    maxClips: MAX_STORY,
    minClips: 2,
    name: "Story",
    named: false,
    noun: "A story",
    titled: true,
  },
  {
    countdown: false,
    cuts: false,
    description:
      "Two streamers reacting to the same moment, one over the other, lined up so both moments land together.",
    id: "versus",
    maxClips: 2,
    minClips: 2,
    name: "Versus",
    named: true,
    noun: "A versus",
    titled: false,
  },
  {
    ...single,
    cuts: true,
    description: "One clip played whole with a title above it. Good for a rant.",
    id: "full",
    name: "Full clip",
    titled: true,
  },
  {
    ...single,
    cuts: true,
    description:
      "One clip filling the screen, the crop following the streamer's face. For just chatting and IRL.",
    id: "smart",
    name: "Smart crop",
    titled: true,
  },
  {
    ...single,
    cuts: true,
    description: "The clip on the top half, your gameplay footage looping on the bottom half.",
    id: "split",
    name: "Clip over gameplay",
    titled: false,
  },
  {
    ...single,
    cuts: true,
    description: "The streamer's camera cut out on top, their gameplay under it, both large.",
    id: "facecam",
    name: "Facecam stack",
    titled: false,
  },
]

// Where the streamer's camera sits in a clip, as fractions of its frame from the top left corner.
export type FacecamBox = { height: number; width: number; x: number; y: number }

// A box drawn smaller than this either way is taken as a stray click.
export const MIN_FACECAM = 0.05

// The box between where a drag started and where it is now, in either direction, kept inside the frame.
export function boxBetween(
  from: { x: number; y: number },
  to: { x: number; y: number },
): FacecamBox {
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  const left = clamp(Math.min(from.x, to.x))
  const top = clamp(Math.min(from.y, to.y))
  return {
    height: clamp(Math.max(from.y, to.y)) - top,
    width: clamp(Math.max(from.x, to.x)) - left,
    x: left,
    y: top,
  }
}

// A starting box in each corner, where most streamers keep their camera, to draw over until it fits.
export const FACECAM_CORNERS: { box: FacecamBox; name: string }[] = [
  { box: { height: 0.32, width: 0.26, x: 0.02, y: 0.03 }, name: "Top left" },
  { box: { height: 0.32, width: 0.26, x: 0.72, y: 0.03 }, name: "Top right" },
  { box: { height: 0.32, width: 0.26, x: 0.02, y: 0.65 }, name: "Bottom left" },
  { box: { height: 0.32, width: 0.26, x: 0.72, y: 0.65 }, name: "Bottom right" },
]

// A box drawn on one clip in the editor.
export type DrawnBox = { box: FacecamBox; clipId: string }

// The box a facecam Short starts from: the one drawn on this clip, else the one saved for its streamer.
export function facecamFor(
  clipId: string,
  drawn: DrawnBox | null,
  saved: FacecamBox | null,
): FacecamBox | null {
  return drawn && drawn.clipId === clipId ? drawn.box : saved
}

// What happens to the box, said under the picker: saved for a tracked streamer when the Short renders, or used once for one who is not tracked.
export function facecamNote({
  drawn,
  saved,
  streamer,
  tracked,
}: {
  drawn: boolean
  saved: boolean
  streamer: string
  tracked: boolean
}): string | null {
  if (!tracked) {
    return drawn
      ? `${streamer} is not one of your streamers, so this box is used for this Short only.`
      : null
  }
  if (drawn)
    return `Saved for ${streamer} when you render, so their next facecam Short starts here.`
  return saved ? `Saved for ${streamer} from an earlier Short. Draw over it to change it.` : null
}

// The longest caption the API draws on the seam of the facecam top list.
export const MAX_SEAM_CAPTION = 40

// A streamer in a facecam top list: the channel they are tracked as (null when they are not), their saved camera box, and the first of their clips in the Short, to mark it on.
export type CameraStreamer = {
  channelId: string | null
  clipId: string
  facecam: FacecamBox | null
  name: string
}

// Each streamer in the Short once, in the order their first clip is given, matched to their channel by platform and handle the way the render finds their box.
export function cameraStreamers(
  clips: { channelName: string; id: string; platform: string }[],
  channels: { facecam: FacecamBox | null; id: string; name: string; platform: string }[],
): CameraStreamer[] {
  const seen = new Map<string, CameraStreamer>()
  for (const clip of clips) {
    const key = `${clip.platform}:${clip.channelName}`
    if (seen.has(key)) continue
    const tracked = channels.find(
      (row) => row.platform === clip.platform && row.name === clip.channelName,
    )
    seen.set(key, {
      channelId: tracked ? tracked.id : null,
      clipId: clip.id,
      facecam: tracked ? tracked.facecam : null,
      name: clip.channelName.replace(/^@/, ""),
    })
  }
  return [...seen.values()]
}

const nameList = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "")

// What the facecam top list says about its cameras: who still needs theirs marked, and who cannot have one saved, since their clips fill the panel instead.
export function cameraNote(streamers: CameraStreamer[]): string {
  const unmarked = streamers.filter((row) => row.channelId && !row.facecam).map((row) => row.name)
  const untracked = streamers.filter((row) => !row.channelId).map((row) => row.name)
  if (!unmarked.length && !untracked.length) {
    return "Every streamer's camera is marked, so each clip is cut into their camera over their gameplay."
  }
  return [
    unmarked.length
      ? `No camera marked yet for ${nameList(unmarked)}, so their clips fill the panel. Mark it below and it is saved for them.`
      : "",
    untracked.length
      ? `${nameList(untracked)} ${untracked.length === 1 ? "is" : "are"} not one of your streamers, so their clips fill the panel.`
      : "",
  ]
    .filter(Boolean)
    .join(" ")
}

export const isFacecamBox = (box: FacecamBox) =>
  box.width >= MIN_FACECAM && box.height >= MIN_FACECAM

export const templateOf = (id: ShortTemplateId) =>
  SHORT_TEMPLATES.find((template) => template.id === id) ?? SHORT_TEMPLATES[0]

export type ShortDraft = {
  background: string
  entryCount: number
  // Whether the streamer's camera has been marked, for the facecam template.
  facecam: boolean
  // A one-clip Short's length in seconds as typed; null leaves it to the clip.
  lengthSeconds?: number | null
  template: ShortTemplateId
  title: string
}

// How many clips a template takes, as said when there are too many.
export const clipLimit = (template: ShortTemplate) =>
  template.minClips === template.maxClips
    ? `${template.noun} takes exactly ${template.maxClips} ${template.maxClips === 1 ? "clip" : "clips"}.`
    : `${template.noun} takes at most ${template.maxClips} clips.`

// What still stands between the draft and a render, in the words the API uses for the same check. Null when it is ready.
export function draftProblem(draft: ShortDraft, backgrounds: string[]): string | null {
  const template = templateOf(draft.template)
  const exact = template.minClips === template.maxClips
  if (draft.entryCount < template.minClips) {
    if (template.minClips === 1) return "Add a clip."
    return exact ? `Add ${template.minClips} clips.` : `Add at least ${template.minClips} clips.`
  }
  if (draft.entryCount > template.maxClips) return clipLimit(template)
  const length = draft.lengthSeconds
  if (template.maxClips === 1 && length !== null && length !== undefined) {
    if (!Number.isInteger(length) || length < MIN_LENGTH_SECONDS || length > MAX_LENGTH_SECONDS) {
      return `Make it ${MIN_LENGTH_SECONDS} to ${MAX_LENGTH_SECONDS} seconds long, or leave the length empty.`
    }
  }
  if (template.titled && !draft.title.trim()) return "Give the Short a title."
  if (draft.template === "facecam" && !draft.facecam) return "Mark where the streamer's camera is."
  if (draft.template === "split") {
    if (!backgrounds.length) return "Put a gameplay video in the backgrounds folder first."
    if (!backgrounds.includes(draft.background)) return "Pick the background footage."
  }
  return null
}

// A starting title, so the field is never empty when a template is picked.
export function suggestedTitle(template: ShortTemplateId, entryCount: number): string {
  if (templateOf(template).countdown) {
    return `Top ${Math.max(entryCount, MIN_COUNTDOWN)} moments this week`
  }
  return ""
}

// The clips that get a voiceover line of their own, numbered from 1 in the order they are given: every clip of a countdown or a story but the one played first, which opens on the hook, and both sides of a versus. A countdown plays its last place first, a story its first part. None for any other template.
export function voicedPlaces(template: ShortTemplateId, entryCount: number): number[] {
  if (template === "versus") return entryCount === 2 ? [1, 2] : []
  if (entryCount < MIN_COUNTDOWN) return []
  if (templateOf(template).countdown) {
    return Array.from({ length: entryCount - 1 }, (_, index) => index + 1)
  }
  if (template === "story") return Array.from({ length: entryCount - 1 }, (_, index) => index + 2)
  return []
}

export type VoiceField = {
  label: string
  // Counted from 1 in the order the clips are given.
  number: number
  placeholder: string
}

// The line fields in the order they are heard: a countdown from its second-to-last place up to first, a story from its second part on, a versus top then bottom.
export function voiceFields(template: ShortTemplateId, entryCount: number): VoiceField[] {
  const voiced = voicedPlaces(template, entryCount)
  if (template === "versus") {
    return voiced.map((number) =>
      number === 1
        ? { label: "Line for the top", number, placeholder: "Watch his face up top." }
        : { label: "Line for the bottom", number, placeholder: "And she saw it coming." },
    )
  }
  if (templateOf(template).countdown) {
    return voiced.toReversed().map((number) => ({
      label: `Line as #${number} starts`,
      number,
      placeholder:
        number === 1 ? "And number one, chat broke." : `Number ${number}, this one gets worse.`,
    }))
  }
  return voiced.map((number) => ({
    label: `Line as clip ${number} starts`,
    number,
    placeholder: number === entryCount ? "And then it all fell apart." : "Then it gets worse.",
  }))
}

// How long each clip plays until a length is typed: a versus runs both sides at once, so it gets the time for both reactions and a line about each.
export const defaultSeconds = (template: ShortTemplateId) => (template === "versus" ? 12 : 8)

// What the opening line is read over: the clip that plays first.
export function openingLabel(template: ShortTemplateId, entryCount: number): string {
  if (!voicedPlaces(template, entryCount).length) return "Opening line"
  if (template === "versus") return "Opening line, before the moment"
  return templateOf(template).countdown
    ? `Opening line, over #${entryCount}`
    : "Opening line, over clip 1"
}

// Lines written for the voiced clips, one per clip in `voiced` order, put back by clip position the way the editor keeps them: a story's first line belongs to its second clip.
export function linesByClip(lines: string[], voiced: number[]): string[] {
  const byClip: string[] = []
  for (const [index, number] of voiced.entries()) byClip[number - 1] = lines[index] ?? ""
  return Array.from(byClip, (line) => line ?? "")
}

// The place lines a render sends: one per voiced place, trimmed, a missing one empty.
export function placeLines(lines: string[], places: number[]): string[] {
  return places.map((place) => (lines[place - 1] ?? "").trim())
}

// Moves one entry up or down the ranking; out of range leaves the list as it was.
export function moveEntry<T>(entries: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= entries.length || to >= entries.length) {
    return entries
  }
  const next = [...entries]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved as T)
  return next
}

type Edits = NonNullable<InferRequestType<typeof apiClient.v1.shorts.$post>["json"]["edits"]>
export type VoiceId = NonNullable<NonNullable<Edits["voiceover"]>["voice"]>

// The voices a voiceover can be read in, best first by Kokoro's own ratings, which is the model the API runs.
export const VOICE_OPTIONS: { id: VoiceId; name: string }[] = [
  { id: "af_heart", name: "Heart (US, female)" },
  { id: "af_bella", name: "Bella (US, female)" },
  { id: "am_michael", name: "Michael (US, male)" },
  { id: "am_fenrir", name: "Fenrir (US, male)" },
  { id: "am_puck", name: "Puck (US, male)" },
  { id: "bf_emma", name: "Emma (UK, female)" },
  { id: "bm_george", name: "George (UK, male)" },
]

export const DEFAULT_VOICE: VoiceId = "af_heart"

export type CaptionLanguage = NonNullable<Edits["captionLanguage"]>
export type VoiceLanguage = NonNullable<NonNullable<Edits["voiceover"]>["language"]>

// What captions and hook text can be written in from the editor: the languages the Shorts font draws, the same list as DRAWN_LANGUAGES in the clipper.
export const CAPTION_LANGUAGES: CaptionLanguage[] = [
  "ar",
  "de",
  "en",
  "es",
  "fr",
  "hi",
  "hi-Latn",
  "id",
  "it",
  "ja",
  "ko",
  "pt",
  "ru",
  "tr",
]

// What the voice can speak, the same list as VOICE_LANGUAGES in the clipper; Hinglish is read by a Hindi voice.
export const VOICE_LANGUAGES: VoiceLanguage[] = ["en", "es", "fr", "hi", "hi-Latn", "it", "pt"]

// A language picker's choices: the streamer's own first, then the languages by name.
export const languageChoices = <T extends StreamLanguage>(codes: T[]): [T | "", string][] => [
  ["", "Auto (the streamer's language)"],
  ...codes
    .map((code): [T, string] => [code, LANGUAGE_LABELS[code]])
    .toSorted(([, a], [, b]) => a.localeCompare(b)),
]

// How each edit a Short was made with is named in the list.
export const EDIT_LABELS = {
  captions: "Captions",
  coldOpen: "Cold open",
  cuts: "Fast cuts",
  hookText: "Hook text",
  voiceover: "Voiceover",
} as const

// A Short's title, description and tags for posting, as written for it.
export type PostCopy = {
  description: string
  reason: string | null
  source: "ai" | "basic"
  tags: string[]
  title: string
}

// What one run of the app's own Shorts did, as the toast says it.
export const autoRunLine = (run: { queued: number; reason: string | null }) =>
  run.queued
    ? `Making ${run.queued} ${run.queued === 1 ? "Short" : "Shorts"}.${run.reason ? ` ${run.reason}` : ""}`
    : (run.reason ?? "Nothing to make right now.")

// Who wrote a Short's title, description and tags for posting, as the dialog says it under them.
export const copyNote = (
  copy: { reason: string | null; source: "ai" | "basic" },
  action: "posting" | "uploading",
) =>
  copy.source === "ai"
    ? `Written by Claude from the clips and their chat. Check it before ${action}.`
    : `Filled in from the clips. ${copy.reason ? copy.reason : ""}`.trim()

export type ShortOrder = { dir: "asc" | "desc"; sort: "createdAt" | "title" }

// Each order as the one value a select holds.
export const SHORT_ORDERS: [string, string, ShortOrder][] = [
  ["createdAt-desc", "Newest", { dir: "desc", sort: "createdAt" }],
  ["createdAt-asc", "Oldest", { dir: "asc", sort: "createdAt" }],
  ["title-asc", "Title A to Z", { dir: "asc", sort: "title" }],
]

export const toShortOrder = (value: string): ShortOrder =>
  (SHORT_ORDERS.find(([key]) => key === value) ?? SHORT_ORDERS[0])[2]

// What deleting Shorts does, said before it happens.
export function deleteShortsWarning(count: number): string {
  return count === 1
    ? "Its video is deleted, and a render still running is canceled. A post already on YouTube or Instagram stays up."
    : "Their videos are deleted, and any render still running is canceled. Posts already on YouTube or Instagram stay up."
}

// One of a Short's thumbnails, asked for with the time the set was made, so a cached copy of an older set is never shown.
export const thumbnailUrl = (apiUrl: string, shortId: string, number: number, madeAt: string) =>
  `${apiUrl}/api/v1/shorts/${shortId}/thumbnails/${number}?v=${encodeURIComponent(madeAt)}`

// What the thumbnail picker says under the pictures: which one goes up, and why Claude did not pick them when it did not.
export function thumbnailLine(thumbnails: {
  chosen: number | null
  reason: string | null
  source: "ai" | "basic"
}): string {
  const chosen = thumbnails.chosen
    ? `Thumbnail ${thumbnails.chosen} goes up with the Short.`
    : "No thumbnail: YouTube and Instagram pick a frame."
  if (thumbnails.source === "ai") return `${chosen} Claude picked the frames and wrote the words.`
  return `${chosen} Picked by loudness${thumbnails.reason ? `: ${thumbnails.reason}` : "."}`
}

// What the length field of a one-clip Short says under it: what plays when it is left empty, or how the length typed is met.
export function lengthNote({
  clipMs,
  coldOpen,
  cuts,
  seconds,
}: {
  clipMs: number | null
  coldOpen: boolean
  cuts: boolean
  seconds: number | null
}): string {
  const clipSeconds = clipMs === null ? null : Math.round(clipMs / 1000)
  const runs = clipSeconds === null ? "" : ` This clip runs ${clipSeconds} seconds.`
  if (seconds === null) {
    return cuts
      ? `Empty keeps about 15 seconds around the moment.${runs}`
      : `Empty plays the whole clip.${runs}`
  }
  if (clipSeconds !== null && seconds >= clipSeconds) {
    return `This clip runs only ${clipSeconds} seconds, so the Short plays all of it${cuts ? " less its dead air" : ""}.`
  }
  const how = cuts
    ? "Fast cuts keep more of the clip around the moment until the cut version runs this long."
    : "Plays this long from around the moment: a third before it, the rest after."
  return coldOpen ? `${how} The cold open counts toward it.` : how
}

export {
  autoClipStretch,
  autoEntryStretch,
  clipTime,
  CUT_LEAD_MS,
  CUT_TAIL_MS,
  ENTRY_LEAD_MS,
  MIN_PICK_MS,
  pickedStretch,
  type Stretch,
} from "@/lib/short-timing"
