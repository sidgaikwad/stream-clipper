import { spikeOnset, type Spike } from "@/detector"
import { median, type LoudnessSample } from "@/loudness"
import type { ClipMeta } from "@/output"

export type Cut = {
  endMs: number
  startMs: number
  // How far the frame is pushed in, 1 being the whole frame.
  zoom: number
}

export type CutPlan = {
  cuts: Cut[]
  // Where the moment lands in the edited clip.
  peakMs: number
}

export type CutOptions = {
  // Pieces alternate between the whole frame and this, the classic way to hide a jump cut.
  altZoom: number
  // Kept before the peak: just enough build-up to follow, since a scroller decides in the first seconds. The rest of the clip is dropped.
  leadMs: number
  // A take running longer than this is broken up by a change of framing, so nothing plays as one long shot.
  maxTakeMs: number
  // A quiet stretch at least this long is cut out.
  minGapMs: number
  // A piece left shorter than this between two cuts is dropped too.
  minPieceMs: number
  // Below this, the edit is not worth it and the clip plays whole from the lead in.
  minTotalMs: number
  // Kept on each side of a cut, so words are not clipped.
  padMs: number
  // Never cut this close around the peak.
  protectAfterMs: number
  protectBeforeMs: number
  // The punch in on the peak: how long it holds and how far it pushes in.
  punchMs: number
  punchZoom: number
  // How far under the clip's typical loudness counts as quiet.
  quietDb: number
  // Kept after the peak, for the reaction; the edit runs about 15 seconds, short enough to watch again.
  tailMs: number
}

export const defaultCutOptions: CutOptions = {
  altZoom: 1.12,
  leadMs: 5_000,
  maxTakeMs: 4_500,
  minGapMs: 800,
  minPieceMs: 1_500,
  minTotalMs: 8_000,
  padMs: 150,
  protectAfterMs: 4_000,
  protectBeforeMs: 1_500,
  punchMs: 2_500,
  punchZoom: 1.3,
  quietDb: 12,
  tailMs: 10_000,
}

export type PeakSearch = { afterMs: number; beforeMs: number }

// A spike's window opens anywhere up to ten seconds around when chat reacted, so the moment is looked for from a little before it to a little into it.
export const SPIKE_SEARCH: PeakSearch = { afterMs: 4_000, beforeMs: 8_000 }
// Chat's first burst is a reaction: the moment came in the seconds before it, and the streamer's own outburst rarely more than a beat after.
export const ONSET_SEARCH: PeakSearch = { afterMs: 2_000, beforeMs: 6_000 }
// A loudest second this close to the typical level is no peak, and the moment is taken to be just before chat took off.
const FLAT_DB = 3
const FALLBACK_BEFORE_MS = 2_000
// A take shorter than this is a flicker, not a shot.
const MIN_TAKE_MS = 100

const stepOf = (samples: LoudnessSample[]) =>
  samples.length > 1 ? samples[1]!.at - samples[0]!.at : 1_000

// The start of the loudest second among the samples; null when none stands out from the rest.
const loudestSecond = (samples: LoudnessSample[], step: number) => {
  if (samples.length < 2) return null
  const span = Math.max(1, Math.round(1_000 / step))
  let best = { at: 0, db: -Infinity }
  for (let index = 0; index + span <= samples.length; index += 1) {
    const second = samples.slice(index, index + span)
    const db = second.reduce((sum, sample) => sum + sample.db, 0) / second.length
    if (db > best.db) best = { at: second[0]!.at, db }
  }
  return best.db - median(samples.map((sample) => sample.db)) < FLAT_DB ? null : best.at
}

// Where the moment most likely is, in ms from the start of the clip: the loudest second near `anchorMs`, which is when chat took off, or when its spike's window opened when that is all there is.
export const findPeak = (
  loudness: LoudnessSample[],
  anchorMs: number,
  durationMs: number,
  search: PeakSearch = SPIKE_SEARCH,
) => {
  const fallback = Math.min(Math.max(0, anchorMs - FALLBACK_BEFORE_MS), durationMs)
  const near = loudness.filter(
    (sample) => sample.at >= anchorMs - search.beforeMs && sample.at <= anchorMs + search.afterMs,
  )
  return loudestSecond(near, stepOf(loudness)) ?? fallback
}

export type Span = { endMs: number; startMs: number }

const subtract = (spans: Span[], cut: Span) =>
  spans.flatMap((span) => {
    if (cut.endMs <= span.startMs || cut.startMs >= span.endMs) return [span]
    const left = { endMs: cut.startMs, startMs: span.startMs }
    const right = { endMs: span.endMs, startMs: cut.endMs }
    return [left, right].filter((piece) => piece.endMs > piece.startMs)
  })

// The quiet stretches of [start, end) long enough to cut, each shrunk by the pad so the sound either side survives.
const quietGaps = (loudness: LoudnessSample[], window: Span, options: CutOptions) => {
  const step = stepOf(loudness)
  const inside = loudness.filter(
    (sample) => sample.at >= window.startMs && sample.at + step <= window.endMs,
  )
  if (!inside.length) return []
  const floor = median(inside.map((sample) => sample.db)) - options.quietDb
  const gaps: Span[] = []
  let quietSince: number | null = null
  let quietUntil = 0
  for (const sample of inside) {
    if (sample.db < floor) {
      quietSince ??= sample.at
      quietUntil = sample.at + step
    } else if (quietSince !== null) {
      gaps.push({ endMs: quietUntil, startMs: quietSince })
      quietSince = null
    }
  }
  if (quietSince !== null) gaps.push({ endMs: quietUntil, startMs: quietSince })
  return gaps
    .filter((gap) => gap.endMs - gap.startMs >= options.minGapMs)
    .map((gap) => ({ endMs: gap.endMs - options.padMs, startMs: gap.startMs + options.padMs }))
}

// How long spans run in all, played back to back.
export const cutsLength = (spans: Span[]) =>
  spans.reduce((sum, span) => sum + span.endMs - span.startMs, 0)

// The edit of one clip: the stretch around its peak with the dead air cut out, the framing changing on every cut and every few seconds, and a punch in on the peak.
export const planCuts = (
  durationMs: number,
  loudness: LoudnessSample[],
  peakMs: number,
  options: CutOptions = defaultCutOptions,
): CutPlan => {
  const window = {
    endMs: Math.min(durationMs, peakMs + options.tailMs),
    startMs: Math.max(0, peakMs - options.leadMs),
  }
  const protect = {
    endMs: peakMs + options.protectAfterMs,
    startMs: peakMs - options.protectBeforeMs,
  }
  let pieces: Span[] = [window]
  for (const gap of quietGaps(loudness, window, options)) {
    for (const piece of subtract([gap], protect)) pieces = subtract(pieces, piece)
  }
  pieces = pieces.filter((piece) => piece.endMs - piece.startMs >= options.minPieceMs)
  if (cutsLength(pieces) < options.minTotalMs) pieces = [window]

  let editedPeak = 0
  let elapsed = 0
  const takes: (Span & { punch: boolean })[] = []
  for (const piece of pieces) {
    if (peakMs >= piece.startMs && peakMs < piece.endMs) {
      editedPeak = elapsed + peakMs - piece.startMs
      const punchStart = Math.max(piece.startMs, peakMs - 200)
      const punchEnd = Math.min(piece.endMs, punchStart + options.punchMs)
      takes.push(
        ...splitTake({ endMs: punchStart, startMs: piece.startMs }, options.maxTakeMs),
        { endMs: punchEnd, punch: true, startMs: punchStart },
        ...splitTake({ endMs: piece.endMs, startMs: punchEnd }, options.maxTakeMs),
      )
    } else {
      takes.push(...splitTake(piece, options.maxTakeMs))
    }
    elapsed += piece.endMs - piece.startMs
  }
  let wide = true
  const cuts: Cut[] = []
  for (const take of takes.filter((part) => part.endMs - part.startMs >= MIN_TAKE_MS)) {
    if (take.punch) {
      cuts.push({ endMs: take.endMs, startMs: take.startMs, zoom: options.punchZoom })
      continue
    }
    cuts.push({ endMs: take.endMs, startMs: take.startMs, zoom: wide ? 1 : options.altZoom })
    wide = !wide
  }
  return { cuts, peakMs: editedPeak }
}

// The edit of one part of a story: the dead air cut out of the stretch it plays and the framing changing as it goes, around its loudest second. Only the payoff punches in, so the punch lands once, on the moment the story builds to.
export const planPart = (
  durationMs: number,
  loudness: LoudnessSample[],
  window: Span,
  punch: boolean,
  options: CutOptions = defaultCutOptions,
): CutPlan => {
  const step = stepOf(loudness)
  const inside = loudness.filter(
    (sample) => sample.at >= window.startMs && sample.at + step <= window.endMs,
  )
  const loudest = loudestSecond(inside, step)
  // With nothing standing out there is no moment to keep whole, and the edit turns on the middle.
  const peakMs = loudest ?? Math.round((window.startMs + window.endMs) / 2)
  return planCuts(durationMs, loudness, peakMs, {
    ...options,
    leadMs: peakMs - window.startMs,
    // A part is only seconds long, so it is cut as long as half of it is left.
    minTotalMs: Math.min(options.minTotalMs, (window.endMs - window.startMs) / 2),
    protectAfterMs: loudest === null ? 0 : options.protectAfterMs,
    protectBeforeMs: loudest === null ? 0 : options.protectBeforeMs,
    punchMs: punch && loudest !== null ? options.punchMs : 0,
    tailMs: window.endMs - peakMs,
  })
}

// The stretch of a clip `lengthMs` long around its peak: a third of it before the peak and the rest after, moved along when the clip ends too soon on either side. The whole clip when it is no longer than that.
export const spanAround = (durationMs: number, peakMs: number, lengthMs: number): Span => {
  if (lengthMs >= durationMs) return { endMs: durationMs, startMs: 0 }
  const startMs = Math.round(Math.min(Math.max(0, peakMs - lengthMs / 3), durationMs - lengthMs))
  return { endMs: startMs + lengthMs, startMs }
}

// Cuts held to `lengthMs` in all: the one it runs out in ends there and the ones after it are dropped, along with a last scrap too short to be a shot.
export const trimCuts = (cuts: Cut[], lengthMs: number): Cut[] => {
  const kept: Cut[] = []
  let left = lengthMs
  for (const cut of cuts) {
    const endMs = Math.min(cut.endMs, cut.startMs + left)
    if (endMs - cut.startMs < MIN_TAKE_MS) break
    kept.push({ ...cut, endMs })
    left -= endMs - cut.startMs
  }
  return kept
}

// How close the widening gets to the shortest stretch that fills the length asked for.
const WIDEN_STEP_MS = 250

// The edit of a clip run to `lengthMs`: the stretch around its peak is widened, a third before it and the rest after, until what is left once its dead air is cut out runs that long, then held to it. Shorter only when the whole clip is.
export const planCutsToLength = (
  durationMs: number,
  loudness: LoudnessSample[],
  peakMs: number,
  lengthMs: number,
  options: CutOptions = defaultCutOptions,
): CutPlan => {
  const planOver = (spanMs: number) => {
    const span = spanAround(durationMs, peakMs, spanMs)
    return planCuts(durationMs, loudness, peakMs, {
      ...options,
      leadMs: peakMs - span.startMs,
      tailMs: span.endMs - peakMs,
    })
  }
  let best = planOver(durationMs)
  if (cutsLength(best.cuts) <= lengthMs) return best
  let low = Math.min(lengthMs, durationMs)
  let high = durationMs
  while (high - low > WIDEN_STEP_MS) {
    const middle = Math.round((low + high) / 2)
    const plan = planOver(middle)
    if (cutsLength(plan.cuts) >= lengthMs) {
      best = plan
      high = middle
    } else {
      low = middle
    }
  }
  return { cuts: trimCuts(best.cuts, lengthMs), peakMs: best.peakMs }
}

// The clip without fast cuts, held to `lengthMs` around its peak: one take of the whole frame.
export const planLength = (durationMs: number, peakMs: number, lengthMs: number): CutPlan => {
  const span = spanAround(durationMs, peakMs, lengthMs)
  return { cuts: [{ ...span, zoom: 1 }], peakMs: Math.max(0, peakMs - span.startMs) }
}

// A take longer than `maxMs` broken into equal parts, so the framing can change during it.
const splitTake = (span: Span, maxMs: number) => {
  const count = Math.max(1, Math.ceil((span.endMs - span.startMs) / maxMs))
  const size = (span.endMs - span.startMs) / count
  return Array.from({ length: count }, (_, index) => ({
    endMs: index === count - 1 ? span.endMs : Math.round(span.startMs + size * (index + 1)),
    punch: false,
    startMs: Math.round(span.startMs + size * index),
  }))
}

// The moment's spike in ms from the start of its clip, read from what the clipper saved beside it.
export const spikeOffset = (meta: { from: number; spike: Pick<Spike, "at"> }) =>
  meta.spike.at - meta.from

// The clipper saves 30 seconds before a spike, which is where a clip without its notes is taken to peak.
const DEFAULT_SPIKE_MS = 30_000

// Where to look for a clip's moment, in ms from its start, and how far either side: the burst of chat its spike was called on when its messages were kept, else its spike's window, else halfway in, up to 30 seconds.
export const momentAnchor = (
  meta: Partial<Pick<ClipMeta, "chat" | "from" | "spike">> | null,
  durationMs: number,
) => {
  const { chat, from, spike } = meta ?? {}
  if (!spike || typeof from !== "number") {
    return { anchorMs: Math.min(DEFAULT_SPIKE_MS, durationMs / 2), search: SPIKE_SEARCH }
  }
  const onset = spikeOnset(chat ?? [], spike, from)
  return onset === null
    ? { anchorMs: spikeOffset({ from, spike }), search: SPIKE_SEARCH }
    : { anchorMs: onset - from, search: ONSET_SEARCH }
}
