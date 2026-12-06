import type { InferResponseType } from "hono/client"

import type { apiClient } from "@/lib/api/client"
import { formatDuration } from "@/lib/clips"
import { MAX_TITLE, templateOf, type ShortTemplateId } from "@/lib/shorts"
import { relativeTime } from "@/lib/time"
import { spokenHook, voiceLine } from "@/lib/viral"

export type EditPlan = NonNullable<
  InferResponseType<typeof apiClient.v1.plans.$get, 200>["data"]["plan"]
>
export type EditSuggestion = EditPlan["suggestions"][number]
export type SuggestionClip = EditSuggestion["clips"][number]
export type PlanKind = EditSuggestion["kind"]

// How each kind of suggestion is named on its badge.
export const KIND_LABELS: Record<PlanKind, string> = {
  coldOpen: "Cold open",
  countdown: "Countdown",
  crossover: "Same moment",
  story: "Story",
}

// One cache entry for the last plan, shared by the Suggestions page and the editor that opens one.
export const PLAN_KEY = ["plans"]

export const EDITOR_PATH = "/dashboard/shorts"

// The editor, filled in from one suggestion of the last plan.
export const editorHref = (suggestionId: string) =>
  `${EDITOR_PATH}?suggestion=${encodeURIComponent(suggestionId)}`

// What a clip opened in the editor starts from: whether a viral breakdown heard speech in it, and the breakdown's hook, payoff, setup and title idea, when it has them.
export type ClipStart = {
  captions?: boolean
  hook?: string
  payoff?: string
  setup?: string
  title?: string
}

// The editor, started with one clip already in it, and what to start its text from when there is any.
export const clipEditorHref = (clipId: string, start: ClipStart = {}) => {
  const params = new URLSearchParams({ clip: clipId })
  if (start.captions) params.set("captions", "1")
  for (const key of ["hook", "payoff", "setup", "title"] as const) {
    const value = start[key]?.trim()
    if (value) params.set(key, value)
  }
  return `${EDITOR_PATH}?${params}`
}

// Where a clip's part starts, as the editor shows it.
export const startLabel = (startSeconds: number | null) =>
  startSeconds === null ? "Auto" : formatDuration(startSeconds * 1000)

// The clips cut since a plan was made, as the line over a new one says it.
export const newClipsLabel = (count: number) => `${count} new ${count === 1 ? "clip" : "clips"}`

// What the plan was made from and by whom, in one line under the header.
export function planSummary(plan: EditPlan, now: Date): string {
  const clips = `${plan.clipCount} ${plan.clipCount === 1 ? "clip" : "clips"}`
  const words =
    plan.clipCount === 0
      ? ""
      : plan.transcribed === plan.clipCount
        ? ", all with what was said"
        : `, ${plan.transcribed} with what was said`
  const by = plan.source === "ai" ? "Claude read" : "Built without AI from"
  return `${by} ${clips}${words}, ${relativeTime(plan.createdAt, now)}.`
}

// The clip as the editor's entry list shows it.
export type DraftClip = {
  channelName: string
  durationMs: number
  id: string
  platform: SuggestionClip["platform"]
  reviewScore: number | null
  reviewTitle: string | null
}

// What the Shorts editor is filled with when a suggestion is opened in it. Fast cuts go on wherever the template takes them, captions always, and the suggested hook as hook text: all three keep a scroller watching.
export type ShortDraft = {
  captions: boolean
  cuts: boolean
  // Start and end in seconds into the clip; a start with no end plays the template's seconds from it, and neither leaves the stretch to the render.
  entries: { clip: DraftClip; end: number | null; label: string; start: number | null }[]
  hook: string
  intro: string
  outro: string
  // A line per clip, in the clips' order, read as each starts.
  places: string[]
  template: ShortTemplateId
  title: string
  voiceover: boolean
}

export function draftFrom(suggestion: EditSuggestion): ShortDraft {
  const template = suggestion.template as ShortTemplateId
  return {
    captions: true,
    cuts: templateOf(template).cuts,
    entries: suggestion.clips.map((clip) => ({
      clip: {
        channelName: clip.channelName,
        durationMs: clip.durationMs,
        id: clip.clipId,
        platform: clip.platform,
        reviewScore: clip.reviewScore,
        reviewTitle: clip.reviewTitle,
      },
      end: null,
      label: clip.channelName.replace(/^@/, ""),
      start: clip.startSeconds,
    })),
    hook: suggestion.hook,
    intro: suggestion.voiceover.intro,
    outro: suggestion.voiceover.outro,
    places: suggestion.voiceover.places,
    template,
    title: suggestion.title,
    voiceover: Boolean(
      suggestion.voiceover.intro ||
      suggestion.voiceover.outro ||
      suggestion.voiceover.places.some(Boolean),
    ),
  }
}

// A clip's own title, made a Short's starting one: hashtags dropped, so a viral clip's "#shorts #fyp" never lands on screen, and cut to what the API takes.
export function ownTitle(clip: Pick<DraftClip, "channelName" | "reviewTitle">): string {
  const tidy = (text: string) =>
    text
      .replace(/#[\p{L}\p{M}\p{N}_]+/gu, " ")
      .replace(/\s+/g, " ")
      .replace(/[\s|,;:/-]+$/, "")
      .trim()
      .slice(0, MAX_TITLE)
      .trimEnd()
  return tidy(clip.reviewTitle ?? "") || tidy(`Clip from ${clip.channelName.replace(/^@/, "")}`)
}

// What the editor starts with when one clip is opened in it, as Edit in Shorts on Viral clips does: that clip played whole, the title it was opened with (a viral breakdown's title idea) or else the clip's own, so it can render straight away, hook text when the breakdown's hook quotes a line that fits, a voiceover from its setup over the start and its payoff to close on as far as they fit, captions when the breakdown heard speech, and every other edit left for the person to make their own.
export function clipDraft(
  clip: DraftClip,
  { captions = false, hook = "", payoff = "", setup = "", title = "" }: ClipStart = {},
): ShortDraft {
  const template: ShortTemplateId = "full"
  const intro = voiceLine(setup)
  const outro = voiceLine(payoff)
  return {
    captions,
    cuts: false,
    entries: [{ clip, end: null, label: clip.channelName.replace(/^@/, ""), start: null }],
    hook: spokenHook(hook),
    intro,
    outro,
    places: [],
    template,
    title: title.trim() ? title.trim().slice(0, MAX_TITLE) : ownTitle(clip),
    voiceover: Boolean(intro || outro),
  }
}
