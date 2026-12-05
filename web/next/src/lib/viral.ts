import { PLATFORM_LABELS } from "@/lib/clips"
import { MAX_HOOK_CHARS, MAX_HOOK_WORDS, MAX_LINE_WORDS, MIN_HOOK_WORDS } from "@/lib/shorts"

export type ViralRange = "24h" | "30d" | "7d" | "all"

// Shortest first, the order a person widens the window in.
export const RANGE_LABELS: [ViralRange, string][] = [
  ["24h", "Today"],
  ["7d", "This week"],
  ["30d", "This month"],
  ["all", "All time"],
]

export const isRange = (value: unknown): value is ViralRange =>
  RANGE_LABELS.some(([range]) => range === value)

// The floor a fetch and the list start at: under this a clip has not gone viral, whatever its rank on a small channel. Matches the API's own default.
export const DEFAULT_MIN_VIEWS = 10_000

export const MIN_VIEWS_LABELS: [number, string][] = [
  [0, "Any views"],
  [1_000, "1K+ views"],
  [10_000, "10K+ views"],
  [50_000, "50K+ views"],
  [100_000, "100K+ views"],
]

export const toMinViews = (value: string) => {
  const views = Number(value)
  return MIN_VIEWS_LABELS.some(([floor]) => floor === views) ? views : DEFAULT_MIN_VIEWS
}

export type ViralOrder = { dir: "asc" | "desc"; sort: "createdAt" | "savedAt" | "views" }

// Each order as the one value a select holds.
export const VIRAL_ORDERS: [string, string, ViralOrder][] = [
  ["views-desc", "Most viewed", { dir: "desc", sort: "views" }],
  ["createdAt-desc", "Newest", { dir: "desc", sort: "createdAt" }],
  ["createdAt-asc", "Oldest", { dir: "asc", sort: "createdAt" }],
  ["savedAt-desc", "Fetched last", { dir: "desc", sort: "savedAt" }],
  ["views-asc", "Least viewed", { dir: "asc", sort: "views" }],
]

export const toViralOrder = (value: string): ViralOrder =>
  (VIRAL_ORDERS.find(([key]) => key === value) ?? VIRAL_ORDERS[0])[2]

// The parts of a story in the order the clip plays them, then what to take away.
export const STORY_PARTS = [
  ["hook", "Hook"],
  ["setup", "Setup"],
  ["payoff", "Payoff"],
  ["whyItWorked", "Why it worked"],
  ["template", "Template"],
  ["titleIdea", "Title idea"],
] as const

// The hook text a story's hook gives, when it quotes a spoken line that fits on screen. A story's hook describes the opening (Opens mid-argument: "I am not wrong about this."), so anything that is not such a quote is a guide to write from, never text to draw.
export function spokenHook(storyHook: string): string {
  const quoted = /["\u201C]([^"\u201D]+)["\u201D]/.exec(storyHook)?.[1] ?? ""
  const line = quoted.trim().replace(/[.,;:]+$/, "")
  const words = line.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word))
  const fits =
    words.length >= MIN_HOOK_WORDS &&
    words.length <= MAX_HOOK_WORDS &&
    line.length <= MAX_HOOK_CHARS
  return fits ? line : ""
}

const wordCount = (text: string) =>
  text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length

// A voiceover line from a breakdown's setup or payoff, which describe the clip (At 0:24 the replay proves her right): its first sentence with timestamps and quote marks taken out, cut back to the whole phrases that fit in what a voice reads in about three seconds. Empty when even the first phrase is too long, since a line cut mid-phrase reads badly aloud.
export function voiceLine(text: string): string {
  const sentence =
    text
      .replace(/\(?\b(?:at|around|about|by|near)?\s*~?\d{1,2}:\d{2}s?\b\)?,?/gi, " ")
      .replace(/["\u201C\u201D]/g, "")
      .replace(/\s+([.,!?;:])/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
      .split(/(?<=[.!?])\s/)[0] ?? ""
  let line = ""
  for (const phrase of sentence.split(/(?<=[,;:\u2013\u2014])\s+|\s+-\s+/)) {
    const next = line ? `${line} ${phrase}` : phrase
    if (wordCount(next) > MAX_LINE_WORDS) break
    line = next
  }
  const tidy = line.replace(/[\s,;:\u2013\u2014-]+$/, "")
  return wordCount(tidy) >= 2 ? tidy.charAt(0).toUpperCase() + tidy.slice(1) : ""
}

// 453, 12K, 1.2M: the way platforms show a view count.
export function formatViews(views: number): string {
  const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1, notation: "compact" })
  return `${format.format(Math.max(0, views))} ${views === 1 ? "view" : "views"}`
}

export type ViralChannel = { name: string; platform: keyof typeof PLATFORM_LABELS }

// "xqc on Kick": a streamer named with their platform, since one handle can be on more than one.
export const channelLabel = ({ name, platform }: ViralChannel) =>
  `${name} on ${PLATFORM_LABELS[platform]}`

// What a streamer suggestion fills the box with: the form the API reads back as that one channel.
export const channelInput = ({ name, platform }: ViralChannel) => `${platform}:${name}`

export type FetchState = {
  added: boolean
  channel: ViralChannel | null
  channelsDone: number
  channelsTotal: number
  current: string | null
  error: string | null
  failed: number
  saved: number
  skipped: number
  status: "done" | "idle" | "running" | "stopped"
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

// One line on how a fetch stands, so the banner while it runs and the toast when it ends never disagree.
export function fetchLine(state: FetchState): string {
  const saved = `${plural(state.saved, "new clip")} saved`
  const failed = state.failed ? `, ${state.failed} failed` : ""
  const skipped = state.skipped ? `, ${state.skipped} under the views floor left out` : ""
  if (state.channel && state.status !== "idle") {
    const who = channelLabel(state.channel)
    const added = state.added ? " Added to your streamers, paused, so they are not recorded." : ""
    const counts = `${saved}${skipped}${failed}.`
    if (state.status === "running") return `Checking ${who}. ${counts}${added}`
    if (state.status === "stopped") {
      return `Stopped checking ${who}. ${counts} Fetch again to pick up where it stopped.${added}`
    }
    return `Checked ${who}. ${counts}${added}`
  }
  if (state.status === "running") {
    const where = state.current ? `, now ${state.current.replace(/^\w+:/, "")}` : ""
    return `Checked ${state.channelsDone} of ${plural(state.channelsTotal, "streamer")}${where}. ${saved}${skipped}${failed}.`
  }
  if (state.status === "stopped") {
    return `Stopped after ${state.channelsDone} of ${plural(state.channelsTotal, "streamer")}. ${saved}${skipped}${failed}. Fetch again to pick up where it stopped.`
  }
  if (state.status === "done") {
    if (!state.channelsTotal)
      return "Track a streamer first: viral clips come from the streamers you track."
    return `Checked ${plural(state.channelsTotal, "streamer")}. ${saved}${skipped}${failed}.`
  }
  return ""
}
