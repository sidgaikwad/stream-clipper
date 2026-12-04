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

// The parts of a story in the order the clip plays them, then what to take away.
export const STORY_PARTS = [
  ["hook", "Hook"],
  ["setup", "Setup"],
  ["payoff", "Payoff"],
  ["whyItWorked", "Why it worked"],
  ["template", "Template"],
  ["titleIdea", "Title idea"],
] as const

// 453, 12K, 1.2M: the way platforms show a view count.
export function formatViews(views: number): string {
  const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1, notation: "compact" })
  return `${format.format(Math.max(0, views))} ${views === 1 ? "view" : "views"}`
}

export type FetchState = {
  channelsDone: number
  channelsTotal: number
  current: string | null
  error: string | null
  failed: number
  saved: number
  status: "done" | "idle" | "running"
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

// One line on how a fetch stands, so the banner while it runs and the toast when it ends never disagree.
export function fetchLine(state: FetchState): string {
  const saved = `${plural(state.saved, "new clip")} saved`
  const failed = state.failed ? `, ${state.failed} failed` : ""
  if (state.status === "running") {
    const where = state.current ? `, now ${state.current.replace(/^\w+:/, "")}` : ""
    return `Checked ${state.channelsDone} of ${plural(state.channelsTotal, "streamer")}${where}. ${saved}${failed}.`
  }
  if (state.status === "done") {
    if (!state.channelsTotal)
      return "Track a streamer first: viral clips come from the streamers you track."
    return `Checked ${plural(state.channelsTotal, "streamer")}. ${saved}${failed}.`
  }
  return ""
}
