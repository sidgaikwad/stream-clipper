import type { InferRequestType } from "hono/client"

import type { apiClient } from "@/lib/api/client"

export type ShortTemplateId = "float" | "full" | "split" | "story" | "top"

export type ShortTemplate = {
  // A countdown ranks its clips and names each on a list; a story plays them in order with no list.
  countdown: boolean
  description: string
  id: ShortTemplateId
  maxClips: number
  minClips: number
  name: string
}

export const MIN_COUNTDOWN = 2
export const MAX_COUNTDOWN = 10
export const MAX_STORY = 4

// In the order the picker shows them: the two countdowns, the story, then the two single-clip formats.
export const SHORT_TEMPLATES: ShortTemplate[] = [
  {
    countdown: true,
    description: "The clip fills the screen and the ranked list floats bottom-left in white.",
    id: "float",
    maxClips: MAX_COUNTDOWN,
    minClips: MIN_COUNTDOWN,
    name: "Top list, floating",
  },
  {
    countdown: true,
    description: "The whole clip on top, with a big place number and the list under it.",
    id: "top",
    maxClips: MAX_COUNTDOWN,
    minClips: MIN_COUNTDOWN,
    name: "Top list, under the clip",
  },
  {
    countdown: false,
    description:
      "2 to 4 clips from one stream back to back, full screen: the setup, the build-up, the payoff.",
    id: "story",
    maxClips: MAX_STORY,
    minClips: 2,
    name: "Story",
  },
  {
    countdown: false,
    description: "One clip played whole with a title above it. Good for a rant.",
    id: "full",
    maxClips: 1,
    minClips: 1,
    name: "Full clip",
  },
  {
    countdown: false,
    description: "The clip on the top half, your gameplay footage looping on the bottom half.",
    id: "split",
    maxClips: 1,
    minClips: 1,
    name: "Clip over gameplay",
  },
]

export const templateOf = (id: ShortTemplateId) =>
  SHORT_TEMPLATES.find((template) => template.id === id) ?? SHORT_TEMPLATES[0]

export type ShortDraft = {
  background: string
  entryCount: number
  template: ShortTemplateId
  title: string
}

// What still stands between the draft and a render, in the words the API uses for the same check. Null when it is ready.
export function draftProblem(draft: ShortDraft, backgrounds: string[]): string | null {
  const template = templateOf(draft.template)
  if (template.maxClips > 1) {
    if (draft.entryCount < template.minClips) return `Add at least ${template.minClips} clips.`
    if (draft.entryCount > template.maxClips) {
      return `${template.countdown ? "A countdown" : "A story"} takes at most ${template.maxClips} clips.`
    }
  } else if (draft.entryCount !== 1) {
    return draft.entryCount ? "This template takes exactly 1 clip." : "Add a clip."
  }
  if (draft.template !== "split" && !draft.title.trim()) return "Give the Short a title."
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

// How each edit a Short was made with is named in the list.
export const EDIT_LABELS = {
  captions: "Captions",
  cuts: "Fast cuts",
  voiceover: "Voiceover",
} as const

// How strongly chat went off for a hyped Short, as its badge says it.
export const hypeLabel = (hype: { strength: number }) => `Hype ${hype.strength.toFixed(1)}`

export type ShortOrder = { dir: "asc" | "desc"; sort: "createdAt" | "hype" | "title" }

// Each order as the one value a select holds; how hard chat went off only means something for hyped Shorts.
const SHORT_ORDERS: [string, string, ShortOrder][] = [
  ["createdAt-desc", "Newest", { dir: "desc", sort: "createdAt" }],
  ["createdAt-asc", "Oldest", { dir: "asc", sort: "createdAt" }],
  ["hype-desc", "Most hyped", { dir: "desc", sort: "hype" }],
  ["title-asc", "Title A to Z", { dir: "asc", sort: "title" }],
]

export const shortOrders = (hyped: boolean) =>
  SHORT_ORDERS.filter(([, , order]) => hyped || order.sort !== "hype")

export const toShortOrder = (value: string): ShortOrder =>
  (SHORT_ORDERS.find(([key]) => key === value) ?? SHORT_ORDERS[0])[2]

// What deleting Shorts does, said before it happens.
export function deleteShortsWarning(count: number): string {
  return count === 1
    ? "Its video is deleted, and a render still running is canceled. A post already on YouTube or Instagram stays up."
    : "Their videos are deleted, and any render still running is canceled. Posts already on YouTube or Instagram stay up."
}
