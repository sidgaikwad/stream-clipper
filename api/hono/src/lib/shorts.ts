import type { FacecamBox } from "@packages/db"

import type { PlanKind } from "@/lib/edit-plan"

export type { FacecamBox }

export const SHORT_EDITS = ["captions", "coldOpen", "cuts", "hookText", "voiceover"] as const
export const SHORT_TEMPLATES = [
  "facecam",
  "float",
  "full",
  "ranked",
  "smart",
  "split",
  "story",
  "top",
  "versus",
] as const
export const SHORT_STATUSES = ["canceled", "done", "failed", "queued", "running"] as const

export type ShortEdit = (typeof SHORT_EDITS)[number]
export type ShortTemplate = (typeof SHORT_TEMPLATES)[number]
export type ShortStatus = (typeof SHORT_STATUSES)[number]

export type ShortJob = {
  // Set on a Short the app made on its own from a suggestion: what kind it is and why it should hold viewers.
  auto: ShortAuto | null
  // Empty for a Short made before these were kept.
  clipIds: string[]
  // The title, description and tags written for posting it, ready before anyone opens the dialog; null until written.
  copy: ShortCopy | null
  createdAt: Date
  // The edits it was rendered with, A to Z; empty for a plain template.
  edits: ShortEdit[]
  entryCount: number
  error: string | null
  finishedAt: Date | null
  id: string
  progress: string | null
  status: ShortStatus
  template: ShortTemplate
  // Made from its first clip on request; null until then.
  thumbnails: ShortThumbnails | null
  title: string
  userId: string
}

export const THUMBNAIL_LAYOUTS = ["cover", "framed", "split"] as const
export type ThumbnailLayout = (typeof THUMBNAIL_LAYOUTS)[number]

export type ShortThumbnail = {
  // Where in the clip its frame was taken.
  atMs: number
  layout: ThumbnailLayout
  text: string
}

export type ShortThumbnails = {
  // Which one goes up with the Short, counted from 1; null for none, which leaves each platform to pick a frame.
  chosen: number | null
  items: ShortThumbnail[]
  madeAt: Date
  // Why Claude did not pick them; null when it did.
  reason: string | null
  source: "ai" | "basic"
}

export type ShortAuto = {
  kind: PlanKind
  reason: string
}

export type ShortCopy = {
  description: string
  // Why Claude did not write it, when it did not.
  reason: string | null
  source: "ai" | "basic"
  tags: string[]
  title: string
}

export type ShortEntry = {
  // ranked only: a few words drawn where the camera meets the gameplay while it plays.
  caption?: string
  clipId: string
  // With startSeconds, the exact stretch of the clip to play.
  endSeconds?: number
  label?: string
  startSeconds?: number
}

export type ShortRequest = {
  background?: string
  edits?: { coldOpen?: boolean; cuts?: boolean; voiceover?: { places?: string[] } }
  entries: ShortEntry[]
  facecam?: FacecamBox
  lengthSeconds?: number
  template: ShortTemplate
  title?: string
}

// What a finished Short keeps beside its video, so the list survives a restart.
export type SavedShort = Pick<
  ShortJob,
  "auto" | "clipIds" | "copy" | "edits" | "entryCount" | "id" | "template" | "title" | "userId"
> & {
  createdAt: string
  thumbnails?: (Omit<ShortThumbnails, "madeAt"> & { madeAt: string }) | null
}

// The edits asked for, as the job lists them.
export const SHORT_SORTS = ["createdAt", "title"] as const
export type ShortSort = (typeof SHORT_SORTS)[number]

type Listed = Pick<ShortJob, "auto" | "createdAt" | "id" | "title">

// The Shorts someone is looking for: made by hand, or made on its own by the app, with every word they typed in the title.
export const filterShorts = <T extends Listed>(
  jobs: T[],
  { auto, q = "" }: { auto?: boolean; q?: string },
) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return jobs.filter((job) => {
    if (auto !== undefined && (job.auto !== null) !== auto) return false
    const text = job.title.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

// By when it was made or its title; a tie falls back to the id so a page never reshuffles.
export const sortShorts = <T extends Listed>(jobs: T[], sort: ShortSort, dir: "asc" | "desc") => {
  const sign = dir === "asc" ? 1 : -1
  return jobs.toSorted((a, b) => {
    const order =
      sort === "title"
        ? a.title.localeCompare(b.title)
        : a.createdAt.getTime() - b.createdAt.getTime()
    return order * sign || a.id.localeCompare(b.id)
  })
}

export const editNames = (edits: {
  captions?: boolean
  coldOpen?: boolean
  cuts?: boolean
  hookText?: unknown
  voiceover?: unknown
}) => SHORT_EDITS.filter((name) => Boolean(edits[name]))

export const MAX_ENTRIES = 10
// The shortest stretch of a clip that can be picked by hand, as the render holds it.
export const MIN_PICK_SECONDS = 1
export const MAX_STORY_PARTS = 4
// How long a one-clip Short may be asked to run, in seconds: long enough for a whole story, short enough for every platform that takes a Short.
export const MIN_LENGTH_SECONDS = 5
export const MAX_LENGTH_SECONDS = 180

export const isCountdown = (template: ShortTemplate) =>
  template === "float" || template === "ranked" || template === "top"

// The camera box saved for a clip's streamer, matched by platform and handle the way an imported clip finds them; null when they are not tracked or have none marked.
export const savedFacecam = (
  channels: { facecam: FacecamBox | null; name: string; platform: string }[],
  clip: { channelName: string; platform: string },
) =>
  channels.find((row) => row.platform === clip.platform && row.name === clip.channelName)
    ?.facecam ?? null

// What is wrong with a request for the template it names, in words for the person who made it. Null when it can be rendered.
export const shortProblem = (request: ShortRequest, backgrounds: string[]) => {
  const count = request.entries.length
  if (isCountdown(request.template)) {
    if (count < 2) return "A countdown needs at least 2 clips."
    if (count > MAX_ENTRIES) return `A countdown takes at most ${MAX_ENTRIES} clips.`
    if (request.edits?.coldOpen) return "The cold open works on one-clip templates."
    if (request.edits?.cuts) return "Fast cuts do not work on a countdown."
    if ((request.edits?.voiceover?.places?.length ?? 0) > count - 1) {
      return "A countdown takes a line for each place but the last, which opens on the hook."
    }
  } else if (request.template === "versus") {
    if (count !== 2) return "A versus takes exactly 2 clips."
    if (request.edits?.coldOpen) return "The cold open works on one-clip templates."
    if (request.edits?.cuts) return "Fast cuts do not work on a versus."
    if ((request.edits?.voiceover?.places?.length ?? 0) > 2) {
      return "A versus takes a line for each side, top first."
    }
  } else if (request.template === "story") {
    if (count < 2 || count > MAX_STORY_PARTS) return `A story takes 2 to ${MAX_STORY_PARTS} clips.`
    if ((request.edits?.voiceover?.places?.length ?? 0) > count - 1) {
      return "A story takes a line for each part but the first, which opens on the hook."
    }
    if (request.edits?.coldOpen) return "The cold open works on one-clip templates."
  } else if (count !== 1) {
    return "This template takes exactly 1 clip."
  }
  const voiced = isCountdown(request.template) || ["story", "versus"].includes(request.template)
  if (voiced && request.lengthSeconds !== undefined) {
    return "A length works on one-clip templates. A countdown, story or versus takes seconds per clip."
  }
  if (!voiced && request.edits?.voiceover?.places?.some((line) => line.trim())) {
    return "A line for each clip works on countdowns, stories and versus."
  }
  if (request.template !== "ranked" && request.entries.some((entry) => entry.caption?.trim())) {
    return "A caption on each clip works on the facecam top list."
  }
  for (const entry of request.entries) {
    if (entry.endSeconds === undefined) continue
    if (entry.startSeconds === undefined) return "A clip's stretch needs a start as well as an end."
    if (entry.endSeconds - entry.startSeconds < MIN_PICK_SECONDS) {
      return `A clip's stretch has to end at least ${MIN_PICK_SECONDS} second after it starts.`
    }
  }
  if (new Set(request.entries.map((entry) => entry.clipId)).size !== count) {
    return "The same clip is in the list twice."
  }
  const titled = !["facecam", "split", "versus"].includes(request.template)
  if (titled && !request.title?.trim()) return "Give the Short a title."
  if (request.template === "facecam" && !request.facecam) {
    return "Mark where the streamer's camera is."
  }
  if (request.template === "split") {
    if (!request.background) return "Pick the background footage for the bottom half."
    if (!backgrounds.includes(request.background)) {
      return "That background footage is not in the backgrounds folder."
    }
  }
  return null
}

// A video file directly in the backgrounds folder: no folders, no hidden files.
export const isBackgroundFile = (name: string) =>
  /^[^./\\][^/\\]*\.(m4v|mkv|mov|mp4|webm)$/i.test(name)

export const isActive = (job: Pick<ShortJob, "status">) =>
  job.status === "queued" || job.status === "running"

// One render at a time, oldest first.
export const nextShort = (jobs: Iterable<ShortJob>) => {
  let next: ShortJob | undefined
  for (const job of jobs) {
    if (job.status === "running") return undefined
    if (job.status === "queued" && (!next || job.createdAt < next.createdAt)) next = job
  }
  return next
}

export const savedShort = (job: ShortJob): SavedShort => ({
  auto: job.auto,
  clipIds: job.clipIds,
  copy: job.copy,
  createdAt: job.createdAt.toISOString(),
  edits: job.edits,
  entryCount: job.entryCount,
  id: job.id,
  template: job.template,
  thumbnails: job.thumbnails && { ...job.thumbnails, madeAt: job.thumbnails.madeAt.toISOString() },
  title: job.title,
  userId: job.userId,
})

const AUTO_KINDS: readonly PlanKind[] = ["coldOpen", "countdown", "crossover", "story"]

const restoredAuto = (value: unknown): ShortAuto | null => {
  if (typeof value !== "object" || value === null) return null
  const auto = value as Partial<ShortAuto>
  return AUTO_KINDS.includes(auto.kind as PlanKind) && typeof auto.reason === "string"
    ? { kind: auto.kind as PlanKind, reason: auto.reason }
    : null
}

// The copy as saved, or null for none or a shape this version does not read.
export const restoredCopy = (value: unknown): ShortCopy | null => {
  if (typeof value !== "object" || value === null) return null
  const copy = value as Partial<ShortCopy>
  if (
    typeof copy.title !== "string" ||
    typeof copy.description !== "string" ||
    !Array.isArray(copy.tags)
  ) {
    return null
  }
  return {
    description: copy.description,
    reason: typeof copy.reason === "string" ? copy.reason : null,
    source: copy.source === "ai" ? "ai" : "basic",
    tags: copy.tags.filter((tag): tag is string => typeof tag === "string"),
    title: copy.title,
  }
}

// The thumbnails as saved, or null for none or a shape this version does not read.
export const restoredThumbnails = (value: unknown): ShortThumbnails | null => {
  if (typeof value !== "object" || value === null) return null
  const saved = value as Record<string, unknown>
  const madeAt = new Date(typeof saved.madeAt === "string" ? saved.madeAt : "")
  if (!Array.isArray(saved.items) || Number.isNaN(madeAt.getTime())) return null
  const items: ShortThumbnail[] = []
  for (const item of saved.items as Partial<ShortThumbnail>[]) {
    if (
      typeof item?.atMs !== "number" ||
      typeof item.text !== "string" ||
      !THUMBNAIL_LAYOUTS.includes(item.layout as ThumbnailLayout)
    ) {
      return null
    }
    items.push({ atMs: item.atMs, layout: item.layout as ThumbnailLayout, text: item.text })
  }
  const chosen =
    typeof saved.chosen === "number" &&
    Number.isInteger(saved.chosen) &&
    saved.chosen >= 1 &&
    saved.chosen <= items.length
      ? saved.chosen
      : null
  return {
    chosen,
    items,
    madeAt,
    reason: typeof saved.reason === "string" ? saved.reason : null,
    source: saved.source === "ai" ? "ai" : "basic",
  }
}

// Null for a file that is not one of ours or was written by an older shape.
export const restoredShort = (value: unknown): ShortJob | null => {
  if (typeof value !== "object" || value === null) return null
  const saved = value as Partial<SavedShort>
  const createdAt = new Date(saved.createdAt ?? "")
  if (
    typeof saved.id !== "string" ||
    typeof saved.userId !== "string" ||
    typeof saved.title !== "string" ||
    typeof saved.entryCount !== "number" ||
    !SHORT_TEMPLATES.includes(saved.template as ShortTemplate) ||
    Number.isNaN(createdAt.getTime())
  ) {
    return null
  }
  return {
    auto: restoredAuto(saved.auto),
    clipIds: Array.isArray(saved.clipIds)
      ? saved.clipIds.filter((id): id is string => typeof id === "string")
      : [],
    copy: restoredCopy(saved.copy),
    createdAt,
    edits: Array.isArray(saved.edits)
      ? SHORT_EDITS.filter((name) => (saved.edits as unknown[]).includes(name))
      : [],
    entryCount: saved.entryCount,
    error: null,
    finishedAt: createdAt,
    id: saved.id,
    progress: null,
    status: "done",
    template: saved.template as ShortTemplate,
    thumbnails: restoredThumbnails(saved.thumbnails),
    title: saved.title,
    userId: saved.userId,
  }
}
