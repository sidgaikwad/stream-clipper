import { formatDuration } from "@/lib/clips"

export type VodStatus = "canceled" | "done" | "failed" | "queued" | "running"

export const VOD_STATUS_LABELS: Record<VodStatus, string> = {
  canceled: "Canceled",
  done: "Done",
  failed: "Failed",
  queued: "Queued",
  running: "Working",
}

export const isActiveStatus = (status: VodStatus) => status === "queued" || status === "running"

// A position in a stream as a person types it: 1:02:03, 62:03, or plain seconds. Null when it is not one.
export function parseTimestamp(text: string): number | null {
  const parts = text.trim().split(":")
  if (parts.length > 3 || parts.some((part) => !/^\d{1,5}$/.test(part))) return null
  // Past the first field, minutes and seconds stop at 59, so 1:75 is a typo rather than 2:15.
  if (parts.slice(1).some((part) => Number(part) > 59)) return null
  return parts.reduce((total, part) => total * 60 + Number(part), 0)
}

// The two optional time fields, checked together. Both empty means the whole stream.
export function parseSection(
  from: string,
  to: string,
): { error: string } | { sectionEnd?: number; sectionStart?: number } {
  if (!from.trim() && !to.trim()) return {}
  if (!from.trim() || !to.trim()) return { error: "Fill in both From and To, or leave both empty." }
  const sectionStart = parseTimestamp(from)
  const sectionEnd = parseTimestamp(to)
  if (sectionStart === null || sectionEnd === null) {
    return { error: "Write times like 1:05:30, 65:30, or a number of seconds." }
  }
  if (sectionEnd <= sectionStart) return { error: "To has to come after From." }
  return { sectionEnd, sectionStart }
}

export function sectionLabel(job: { sectionEnd: number | null; sectionStart: number | null }) {
  if (job.sectionStart === null || job.sectionEnd === null) return "Whole stream"
  return `${formatDuration(job.sectionStart * 1000)} to ${formatDuration(job.sectionEnd * 1000)}`
}

// The one line under a job's title, whichever state it is in.
export function jobDetail(job: {
  clipCount: number
  error: string | null
  progress: string | null
  status: VodStatus
}): string {
  const clips = `${job.clipCount} ${job.clipCount === 1 ? "clip" : "clips"}`
  if (job.status === "queued") return "Waiting for the job ahead of it."
  if (job.status === "running") {
    const stage = job.progress ? job.progress : "Starting"
    return job.clipCount ? `${stage}. ${clips} so far.` : `${stage}.`
  }
  if (job.status === "failed") return job.error ? job.error : "Something went wrong."
  if (job.status === "canceled") return `Stopped. ${clips} kept.`
  return job.clipCount ? `${clips} added to your library.` : "No moment stood out enough to clip."
}
