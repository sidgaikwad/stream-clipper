export type RecordingStatus = "live" | "offline" | "paused" | "unavailable"

// The short word on the badge and the sentence under the name, so a status never reads differently in two places.
export const STATUS_COPY: Record<RecordingStatus, { detail: string; label: string }> = {
  live: { detail: "Live now. Recording, and clipping when a moment spikes.", label: "Recording" },
  offline: {
    detail: "Not live. Recording starts by itself when the stream does.",
    label: "Waiting",
  },
  paused: { detail: "Paused. Not recorded until you turn it back on.", label: "Paused" },
  unavailable: { detail: "Saved, but this server is not recording.", label: "Recorder off" },
}

// Live channels first, then the ones waiting, then paused, each group by name: the order a person checking "who is on?" reads in.
const ORDER: RecordingStatus[] = ["live", "offline", "unavailable", "paused"]

export function sortStreamers<T extends { name: string; status: RecordingStatus }>(rows: T[]): T[] {
  return rows.toSorted(
    (a, b) =>
      ORDER.indexOf(a.status) - ORDER.indexOf(b.status) ||
      a.name.replace(/^@/, "").localeCompare(b.name.replace(/^@/, ""), undefined, {
        sensitivity: "base",
      }),
  )
}
