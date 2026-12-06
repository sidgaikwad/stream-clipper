// The rules for the Shorts the app makes on its own: how often, how many, from which clips, and with which edits.
import { DEFAULT_VOICE } from "@packages/clipper"

import type { EditSuggestion } from "@/lib/edit-plan"
import type { ShortRequestBody } from "@/lib/short-queue"
import { isCountdown, type ShortJob, type ShortTemplate } from "@/lib/shorts"
import { voicedClips } from "@/lib/voiceover"

export const AUTO_EVERY_MS = 3 * 60 * 60_000
// The first run waits this long after the server starts, so a restart does not make Shorts straight away.
export const AUTO_FIRST_RUN_MS = 10 * 60_000
export const AUTO_PER_RUN = 3
export const AUTO_PER_DAY = 9
// A run waits until this many clips no Short of its own uses yet.
export const MIN_NEW_CLIPS = 3

const DAY_MS = 24 * 60 * 60_000
// Fast cuts on every template they work on: not a countdown or a versus.
const CUT_TEMPLATES: readonly ShortTemplate[] = ["facecam", "full", "smart", "split", "story"]

type Made = Pick<ShortJob, "auto" | "clipIds" | "createdAt" | "status">

const madeByApp = (job: Made) =>
  job.auto !== null && job.status !== "canceled" && job.status !== "failed"

// The clips the app's own Shorts already use, so the next run builds on others. One that failed or was canceled gives its clips back.
export const usedClipIds = (shorts: Made[]) =>
  new Set(shorts.filter(madeByApp).flatMap((job) => job.clipIds))

// How many the app made on its own in the 24 hours before now.
export const madeLastDay = (shorts: Made[], now: Date) =>
  shorts.filter((job) => madeByApp(job) && now.getTime() - job.createdAt.getTime() < DAY_MS).length

// Whether a suggestion needs a clip another Short already uses.
export const overlaps = (suggestion: Pick<EditSuggestion, "clips">, used: ReadonlySet<string>) =>
  suggestion.clips.some((entry) => used.has(entry.clipId))

const oneClip = (template: ShortTemplate) =>
  !isCountdown(template) && template !== "story" && template !== "versus"

// The render for one suggestion with every edit its template takes: fast cuts where they work, a cold open on a one-clip Short, captions, its hook as hook text, and its voiceover with a line for each clip the template voices. split plays over the background footage given.
export const autoRequest = (
  suggestion: EditSuggestion,
  { background }: { background?: string } = {},
): ShortRequestBody => ({
  background: suggestion.template === "split" ? background : undefined,
  edits: {
    captions: true,
    coldOpen: oneClip(suggestion.template),
    cuts: CUT_TEMPLATES.includes(suggestion.template),
    hookText: { text: suggestion.hook },
    voiceover: {
      intro: suggestion.voiceover.intro,
      outro: suggestion.voiceover.outro,
      places: voicedClips(suggestion.template, suggestion.clips.length).map(
        (number) => suggestion.voiceover.places[number - 1] ?? "",
      ),
      voice: DEFAULT_VOICE,
    },
  },
  entries: suggestion.clips.map((entry) =>
    entry.startSeconds === null
      ? { clipId: entry.clipId }
      : { clipId: entry.clipId, startSeconds: entry.startSeconds },
  ),
  secondsPerEntry: 8,
  template: suggestion.template,
  title: suggestion.title,
})
