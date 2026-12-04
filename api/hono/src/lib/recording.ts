export const RECORDING_STATUSES = ["live", "offline", "paused", "unavailable"] as const

export type RecordingStatus = (typeof RECORDING_STATUSES)[number]

// One recording per stream, however many people track it: two recorders on one channel would write the same files.
export const streamKey = (row: { name: string; platform: string }) => `${row.platform}:${row.name}`

// What to start and stop so the running recordings match the enabled channels.
export const planRecording = (running: Iterable<string>, wanted: Iterable<string>) => {
  const runningKeys = new Set(running)
  const wantedKeys = new Set(wanted)
  return {
    start: [...wantedKeys].filter((key) => !runningKeys.has(key)),
    stop: [...runningKeys].filter((key) => !wantedKeys.has(key)),
  }
}

// What the streamers page shows for a channel. "unavailable" means this server does not record at all, which a paused or offline channel must not be mistaken for.
export const recordingStatus = (
  row: { enabled: boolean; name: string; platform: string },
  recorder: { available: boolean; live: ReadonlySet<string> },
): RecordingStatus => {
  if (!recorder.available) return "unavailable"
  if (!row.enabled) return "paused"
  return recorder.live.has(streamKey(row)) ? "live" : "offline"
}
