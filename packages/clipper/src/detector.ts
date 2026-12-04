import { median } from "@/loudness"

export type DetectorOptions = {
  baselineMs: number
  cooldownMs: number
  minMessages: number
  multiplier: number
  threshold: number
  warmupMs: number
  windowMs: number
}

export type Signal = "audio" | "chat"

export type Spike = {
  at: number
  baseline: number
  detectedAt: number
  signal: Signal
  strength?: number
  value: number
}

// How far a moment stands out, for ranking moments against each other. A chat spike carries its own strength; an audio spike, and a chat spike saved before strength existed, fall back to the raw gap.
export const spikeStrength = (spike: Spike) =>
  spike.strength ??
  (spike.signal === "audio"
    ? spike.value - spike.baseline
    : spike.value / Math.max(spike.baseline, 1))

// threshold is the main dial: how strongly a window must stand out from the chat's normal pace, in standard deviations (see chatDeviation). multiplier and minMessages are floors under it, so a steady chat cannot spike on a rounding error and a silent one cannot spike on a few lines.
export const defaultDetectorOptions: DetectorOptions = {
  baselineMs: 5 * 60_000,
  cooldownMs: 90_000,
  minMessages: 5,
  multiplier: 1.2,
  threshold: 4,
  warmupMs: 2 * 60_000,
  windowMs: 10_000,
}

// Scales the median absolute deviation to a standard deviation for normally spread data.
const MAD_TO_SIGMA = 1.4826

// The normal pace of a chat and how much it normally swings, from the message counts of the windows before this one. Median and median deviation rather than mean and standard deviation, so an earlier burst inside the baseline does not make the next one look ordinary.
export const chatNorm = (counts: number[]) => {
  if (!counts.length) return { baseline: 0, swing: 0 }
  const baseline = median(counts)
  return {
    baseline,
    swing: median(counts.map((count) => Math.abs(count - baseline))) * MAD_TO_SIGMA,
  }
}

// How far above chance a count is when messages arrive at random around a pace, in standard deviations. Square roots (the Anscombe transform) rather than a plain difference over the root of the pace: at a few messages a window the plain form calls 5 against 1 a four-sigma event, when random chat does that about once an hour.
export const aboveChance = (messages: number, baseline: number) =>
  2 * (Math.sqrt(messages + 3 / 8) - Math.sqrt(baseline + 3 / 8))

// How strongly a window of chat stands out: the lesser of how far it is above chance and how many of the chat's own swings it is above its pace. A steady chat is held to the first and a jumpy one to the second, which is what lets one threshold work for a chat of 2 messages a window and one of 200.
export const chatDeviation = (messages: number, counts: number[]) => {
  const { baseline, swing } = chatNorm(counts)
  const byChance = aboveChance(messages, baseline)
  const bySwing = swing > 0 ? (messages - baseline) / swing : Number.POSITIVE_INFINITY
  return { baseline, strength: Math.min(byChance, bySwing) }
}

// The slowest normal pace a chat can spike from: its usual window must hold a message. A chat that sat mostly silent through the baseline was a chat reader not yet connected or a stream not yet started, not a quiet chat, and against it 87 messages scored 17.5.
export const MIN_BASELINE = 1

export const isChatSpike = (
  messages: number,
  norm: { baseline: number; strength: number },
  options: Pick<DetectorOptions, "minMessages" | "multiplier" | "threshold">,
) =>
  norm.baseline >= MIN_BASELINE &&
  messages >= options.minMessages &&
  messages >= norm.baseline * options.multiplier &&
  norm.strength >= options.threshold

export class SpikeDetector {
  private firstAt = Infinity
  private lastSpikeAt = -Infinity
  private times: number[] = []

  constructor(
    private startedAt: number,
    private readonly options: DetectorOptions = defaultDetectorOptions,
  ) {}

  add(at: number) {
    this.firstAt = Math.min(this.firstAt, at)
    this.times.push(at)
  }

  // Forgets the chat so far and warms up again, as when a new recording starts: the chat before it was an offline channel's or a dropped stream's, and its jump as the stream begins is not a moment.
  restart(at: number) {
    this.firstAt = Infinity
    this.startedAt = at
    this.times = []
  }

  check(now: number): Spike | null {
    const { baselineMs, cooldownMs, warmupMs, windowMs } = this.options
    const windowStart = now - windowMs
    this.times = this.times.filter((t) => t > windowStart - baselineMs && t <= now)

    // The chat is learned from its first message rather than from when watching began: a chat reader that connected late heard nothing before it, and that silence is not the chat's pace.
    const since = Math.max(this.startedAt, this.firstAt)
    if (now - since < warmupMs || now - this.lastSpikeAt < cooldownMs) return null

    // The baseline is cut into windows the same length as the one being judged, as many as have fully passed since then.
    const buckets = Math.floor(Math.min(baselineMs, windowStart - since) / windowMs)
    const counts = Array.from({ length: buckets }, () => 0)
    let messages = 0
    for (const t of this.times) {
      if (t > windowStart) messages += 1
      else {
        const bucket = Math.floor((windowStart - t) / windowMs)
        if (bucket < buckets) counts[bucket]! += 1
      }
    }

    const norm = chatDeviation(messages, counts)
    if (!isChatSpike(messages, norm, this.options)) return null

    this.lastSpikeAt = now
    return {
      at: windowStart,
      baseline: norm.baseline,
      detectedAt: now,
      signal: "chat",
      strength: norm.strength,
      value: messages,
    }
  }
}
