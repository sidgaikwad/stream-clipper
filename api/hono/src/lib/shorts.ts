export const SHORT_EDITS = ["captions", "cuts", "voiceover"] as const
export const SHORT_TEMPLATES = ["float", "full", "split", "top"] as const
export const SHORT_STATUSES = ["canceled", "done", "failed", "queued", "running"] as const

export type ShortEdit = (typeof SHORT_EDITS)[number]
export type ShortTemplate = (typeof SHORT_TEMPLATES)[number]
export type ShortStatus = (typeof SHORT_STATUSES)[number]

export type ShortJob = {
  // Empty for a Short made before these were kept.
  clipIds: string[]
  createdAt: Date
  // The edits it was rendered with, A to Z; empty for a plain template.
  edits: ShortEdit[]
  entryCount: number
  error: string | null
  finishedAt: Date | null
  // Set on a Short the recorder made on its own from a hyped clip: whose it is and how strongly chat went off.
  hype: ShortHype | null
  id: string
  progress: string | null
  status: ShortStatus
  template: ShortTemplate
  title: string
  userId: string
}

export type ShortHype = {
  channelName: string
  strength: number
}

export type ShortEntry = {
  clipId: string
  label?: string
  startSeconds?: number
}

export type ShortRequest = {
  background?: string
  edits?: { cuts?: boolean }
  entries: ShortEntry[]
  template: ShortTemplate
  title?: string
}

// What a finished Short keeps beside its video, so the list survives a restart.
export type SavedShort = Pick<
  ShortJob,
  "clipIds" | "edits" | "entryCount" | "hype" | "id" | "template" | "title" | "userId"
> & {
  createdAt: string
}

// The edits asked for, as the job lists them.
export const editNames = (edits: { captions?: boolean; cuts?: boolean; voiceover?: unknown }) =>
  SHORT_EDITS.filter((name) => Boolean(edits[name]))

export const MAX_ENTRIES = 10

const isCountdown = (template: ShortTemplate) => template === "float" || template === "top"

// What is wrong with a request for the template it names, in words for the person who made it. Null when it can be rendered.
export const shortProblem = (request: ShortRequest, backgrounds: string[]) => {
  const count = request.entries.length
  if (isCountdown(request.template)) {
    if (count < 2) return "A countdown needs at least 2 clips."
    if (count > MAX_ENTRIES) return `A countdown takes at most ${MAX_ENTRIES} clips.`
    if (request.edits?.cuts) return "Fast cuts work on one-clip templates."
  } else if (count !== 1) {
    return "This template takes exactly 1 clip."
  }
  if (new Set(request.entries.map((entry) => entry.clipId)).size !== count) {
    return "The same clip is in the list twice."
  }
  if (request.template !== "split" && !request.title?.trim()) return "Give the Short a title."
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
  clipIds: job.clipIds,
  createdAt: job.createdAt.toISOString(),
  edits: job.edits,
  entryCount: job.entryCount,
  hype: job.hype,
  id: job.id,
  template: job.template,
  title: job.title,
  userId: job.userId,
})

const restoredHype = (value: unknown): ShortHype | null => {
  if (typeof value !== "object" || value === null) return null
  const hype = value as Partial<ShortHype>
  return typeof hype.channelName === "string" && typeof hype.strength === "number"
    ? { channelName: hype.channelName, strength: hype.strength }
    : null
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
    clipIds: Array.isArray(saved.clipIds)
      ? saved.clipIds.filter((id): id is string => typeof id === "string")
      : [],
    createdAt,
    edits: Array.isArray(saved.edits)
      ? SHORT_EDITS.filter((name) => (saved.edits as unknown[]).includes(name))
      : [],
    entryCount: saved.entryCount,
    error: null,
    finishedAt: createdAt,
    hype: restoredHype(saved.hype),
    id: saved.id,
    progress: null,
    status: "done",
    template: saved.template as ShortTemplate,
    title: saved.title,
    userId: saved.userId,
  }
}
