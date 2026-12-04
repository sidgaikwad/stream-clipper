import { parseSource, type Platform, type VodSource } from "@packages/clipper"

export const VOD_STATUSES = ["canceled", "done", "failed", "queued", "running"] as const

export type VodStatus = (typeof VOD_STATUSES)[number]

export type VodJob = {
  clipCount: number
  createdAt: Date
  error: string | null
  finishedAt: Date | null
  id: string
  maxClips: number
  platform: Platform
  progress: string | null
  sectionEnd: number | null
  sectionStart: number | null
  sourceUrl: string
  startedAt: Date | null
  status: VodStatus
  title: string | null
  userId: string
  vodId: string
}

// How many finished jobs one person keeps in the list before the oldest fall off.
export const MAX_FINISHED_JOBS = 30

// What a person pasted into "clip a past stream", reduced to the VOD it names. Null for a channel or anything unreadable.
export const vodFromInput = (input: string): VodSource | null => {
  const source = parseSource(input)
  return source && source.kind === "vod" ? source : null
}

// A section is both ends or neither, in whole seconds, with a start before its end. Null means the request is unusable; undefined means the whole stream.
export const vodSection = (start: number | undefined, end: number | undefined) => {
  if (start === undefined && end === undefined) return undefined
  if (start === undefined || end === undefined || end <= start) return null
  return { end, start }
}

export const isActive = (job: Pick<VodJob, "status">) =>
  job.status === "queued" || job.status === "running"

// One job at a time: a second download and a second ffmpeg would fight the live recordings for the same disk and CPU. The oldest queued job goes next.
export const nextJob = (jobs: Iterable<VodJob>) => {
  let next: VodJob | undefined
  for (const job of jobs) {
    if (job.status === "running") return undefined
    if (job.status === "queued" && (!next || job.createdAt < next.createdAt)) next = job
  }
  return next
}

// The finished jobs of one person that have aged out of their list, oldest first.
export const expiredJobs = (jobs: Iterable<VodJob>, userId: string, keep = MAX_FINISHED_JOBS) =>
  [...jobs]
    .filter((job) => job.userId === userId && !isActive(job))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(keep)

// A yt-dlp or ffmpeg failure can run to pages; the list shows its last meaningful line.
export const errorSummary = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error)
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
  const last = lines.findLast((line) => /error/i.test(line)) ?? lines.at(-1) ?? "Unknown error"
  return last.length > 300 ? `${last.slice(0, 297)}...` : last
}
