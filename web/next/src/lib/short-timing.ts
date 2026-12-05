// The editor's copy of the render's timing, kept free of imports so the engine's tests can check it against the render's own numbers.

// How long before its moment a countdown place, story part or versus side starts when its stretch is left to the clip. Mirrors ENTRY_LEAD_MS in packages/clipper/src/shorts/render.ts.
export const ENTRY_LEAD_MS = 4_000
// How much of a clip fast cuts keep before and after its moment when no length is asked for. Mirrors defaultCutOptions in packages/clipper/src/shorts/cuts.ts.
export const CUT_LEAD_MS = 5_000
export const CUT_TAIL_MS = 10_000
// A stretch picked by hand runs at least this long, as the render holds it.
export const MIN_PICK_MS = 1_000

// A stretch of a clip, in ms from its start.
export type Stretch = { endMs: number; startMs: number }

// The stretch a countdown place, story part or versus side plays when it is left to the clip: `seconds` long from a moment before its peak, moved earlier when the clip ends too soon, the way the render picks it.
export function autoEntryStretch(peakMs: number, durationMs: number, seconds: number): Stretch {
  const lengthMs = Math.min(seconds * 1000, durationMs)
  const startMs = Math.max(0, Math.min(peakMs - ENTRY_LEAD_MS, durationMs - lengthMs))
  return { endMs: startMs + lengthMs, startMs }
}

// The stretch a one-clip Short plays when none is picked: the whole clip, or the length typed around its moment (a third before it), or about 15 seconds around it with fast cuts. With fast cuts and a length, the render keeps a little more and cuts its dead air, so this is close rather than exact.
export function autoClipStretch({
  cuts,
  durationMs,
  lengthSeconds,
  peakMs,
}: {
  cuts: boolean
  durationMs: number
  lengthSeconds: number | null
  peakMs: number
}): Stretch {
  const lengthMs = lengthSeconds ? lengthSeconds * 1000 : null
  if (lengthMs !== null) {
    if (lengthMs >= durationMs) return { endMs: durationMs, startMs: 0 }
    const startMs = Math.round(Math.min(Math.max(0, peakMs - lengthMs / 3), durationMs - lengthMs))
    return { endMs: startMs + lengthMs, startMs }
  }
  if (cuts) {
    return {
      endMs: Math.min(durationMs, peakMs + CUT_TAIL_MS),
      startMs: Math.max(0, peakMs - CUT_LEAD_MS),
    }
  }
  return { endMs: durationMs, startMs: 0 }
}

// The stretch a picked start and end give, kept inside the clip and at least MIN_PICK_MS long, the way the render holds it.
export function pickedStretch(durationMs: number, startMs: number, endMs: number): Stretch {
  const start = Math.max(0, Math.min(startMs, durationMs - MIN_PICK_MS))
  return { endMs: Math.min(durationMs, Math.max(endMs, start + MIN_PICK_MS)), startMs: start }
}

// A time on a clip's timeline to a tenth of a second: 0:07.5, 1:02.0.
export function clipTime(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100))
  const minutes = Math.floor(tenths / 600)
  const seconds = (tenths % 600) / 10
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`
}
