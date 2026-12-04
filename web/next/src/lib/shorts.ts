export type ShortTemplateId = "float" | "full" | "split" | "top"

export type ShortTemplate = {
  // A countdown takes several clips in rank order; the others take one.
  countdown: boolean
  description: string
  id: ShortTemplateId
  name: string
}

// In the order the picker shows them: the two countdowns, then the two single-clip formats.
export const SHORT_TEMPLATES: ShortTemplate[] = [
  {
    countdown: true,
    description: "The clip fills the screen and the ranked list floats bottom-left in white.",
    id: "float",
    name: "Top list, floating",
  },
  {
    countdown: true,
    description: "The whole clip on top, with a big place number and the list under it.",
    id: "top",
    name: "Top list, under the clip",
  },
  {
    countdown: false,
    description: "One clip played whole with a title above it. Good for a rant or a story.",
    id: "full",
    name: "Full clip",
  },
  {
    countdown: false,
    description: "The clip on the top half, your gameplay footage looping on the bottom half.",
    id: "split",
    name: "Clip over gameplay",
  },
]

export const MIN_COUNTDOWN = 2
export const MAX_COUNTDOWN = 10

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
  if (template.countdown) {
    if (draft.entryCount < MIN_COUNTDOWN) return `Add at least ${MIN_COUNTDOWN} clips.`
    if (draft.entryCount > MAX_COUNTDOWN) return `A countdown takes at most ${MAX_COUNTDOWN} clips.`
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
