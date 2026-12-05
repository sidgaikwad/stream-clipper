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

// A raid sends another channel's viewers in, and they flood chat with greetings and emotes that say nothing about the stream.
const RAIDED = /\braided\b/i
const WELCOME_RAIDERS = /\bwelcome,? raiders?\b/i
const RAID_WORD = /\bra+i+d+\b/i
// A raid shouted on its own, as raiders do: a few words at most around a single "raid", not a sentence about raids in a game.
const RAID_SHOUT_WORDS = 4

// A message announcing or greeting a raid: "milk just raided the channel", "welcome raiders", "CURVY RAID".
export const isRaidMessage = (text: string) => {
  if (RAIDED.test(text) || WELCOME_RAIDERS.test(text)) return true
  return RAID_WORD.test(text) && text.trim().split(/\s+/).length <= RAID_SHOUT_WORDS
}

// Two raid messages this close together mean a raid is under way.
const RAID_PAIR_MS = 30_000
// How long a raid keeps chat flooded: no spike is called from when one starts until this long after.
export const RAID_HOLD_MS = 90_000
// Raiders often greet before anyone names the raid, so a window that ends this long before a raid starts still counts as part of it.
const RAID_LEAD_MS = 10_000

// When raids started, from the times of raid messages: a raid message with another within RAID_PAIR_MS starts one, unless it falls inside the hold of the raid before.
export const raidStarts = (raidTimes: number[]) => {
  const sorted = raidTimes.toSorted((a, b) => a - b)
  const starts: number[] = []
  for (let index = 1; index < sorted.length; index += 1) {
    const first = sorted[index - 1]!
    const last = starts.at(-1)
    if (
      sorted[index]! - first <= RAID_PAIR_MS &&
      (last === undefined || first - last > RAID_HOLD_MS)
    ) {
      starts.push(first)
    }
  }
  return starts
}

// Whether a window of chat from `windowStart` to `now` falls in a raid's flood, so its burst is not a moment.
export const heldByRaid = (windowStart: number, now: number, starts: number[]) =>
  starts.some((start) => start <= now + RAID_LEAD_MS && start + RAID_HOLD_MS >= windowStart)

// A burst is at least this many messages inside BURST_MS, and well above the chat's pace.
const MIN_BURST = 3
const BURST_MS = 4_000
const BURST_OVER_PACE = 2.5
// The burst is looked for from this long before a spike's window to a little after it was called.
const ONSET_SEARCH_MS = 10_000
const ONSET_AFTER_MS = 2_000

// When chat took off around a spike, in the time the messages carry: the first message of the earliest run that packs well above the chat's pace into a few seconds. The spike's own time is only where its window began, as much as ten seconds before or after chat reacted. The pace is read from the messages from `from` until shortly before the spike. Null when there is no such run.
export const chatOnset = (
  times: number[],
  spike: { at: number; detectedAt: number; from: number },
) => {
  const sorted = times.toSorted((a, b) => a - b)
  const searchFrom = spike.at - ONSET_SEARCH_MS
  const paceMs = Math.max(ONSET_SEARCH_MS, searchFrom - spike.from)
  const before = sorted.filter((time) => time >= spike.from && time < searchFrom).length
  const needed = Math.max(MIN_BURST, Math.ceil((BURST_OVER_PACE * before * BURST_MS) / paceMs))
  for (let index = 0; index + needed - 1 < sorted.length; index += 1) {
    const time = sorted[index]!
    if (time < searchFrom) continue
    if (time > spike.detectedAt + ONSET_AFTER_MS) break
    if (sorted[index + needed - 1]! - time <= BURST_MS) return time
  }
  return null
}

type SavedSpike = Pick<Spike, "at"> & Partial<Pick<Spike, "detectedAt">>
type SavedMessage = { at: number; text?: unknown }

// When a spike was called, for notes saved before that was kept: a window after it opened.
const calledAt = (spike: SavedSpike) =>
  spike.detectedAt ?? spike.at + defaultDetectorOptions.windowMs

// When chat took off for a spike saved with its clip, from the messages kept beside it. Null when the burst cannot be found.
export const spikeOnset = (chat: SavedMessage[], spike: SavedSpike, from: number) =>
  chat.length
    ? chatOnset(
        chat.map((message) => message.at),
        { at: spike.at, detectedAt: calledAt(spike), from },
      )
    : null

// Whether a spike saved with its clip was a raid's flood rather than a moment, from the messages kept beside it.
export const isRaidSpike = (chat: SavedMessage[], spike: SavedSpike) =>
  heldByRaid(
    spike.at,
    calledAt(spike),
    raidStarts(
      chat
        .filter((message) => isRaidMessage(String(message.text ?? "")))
        .map((message) => message.at),
    ),
  )

export class SpikeDetector {
  private firstAt = Infinity
  private lastSpikeAt = -Infinity
  private raidTimes: number[] = []
  private raids: number[] = []
  private times: number[] = []

  constructor(
    private startedAt: number,
    private readonly options: DetectorOptions = defaultDetectorOptions,
  ) {}

  add(at: number, text = "") {
    this.firstAt = Math.min(this.firstAt, at)
    this.times.push(at)
    if (isRaidMessage(text)) this.raidTimes.push(at)
  }

  // A raid the platform announced, which holds off spikes like one read from chat.
  raid(at: number) {
    this.raids.push(at)
  }

  // Forgets the chat so far and warms up again, as when a new recording starts: the chat before it was an offline channel's or a dropped stream's, and its jump as the stream begins is not a moment.
  restart(at: number) {
    this.firstAt = Infinity
    this.startedAt = at
    this.raidTimes = []
    this.raids = []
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
    this.raidTimes = this.raidTimes.filter((t) => t > now - RAID_HOLD_MS - RAID_PAIR_MS)
    this.raids = this.raids.filter((t) => t > now - RAID_HOLD_MS - windowMs)
    if (heldByRaid(windowStart, now, [...this.raids, ...raidStarts(this.raidTimes)])) return null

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
