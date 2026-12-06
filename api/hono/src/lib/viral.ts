import {
  drawnLanguage,
  languageRule,
  type Platform,
  type ViralMeta,
  type ViralStory,
} from "@packages/clipper"

// One streamer on one platform, the way a fetch or the list is narrowed to them.
export type ViralChannel = { name: string; platform: Platform }

// How a viral clip fetch stands for one person. Kept in memory: a restart forgets it, and the clips it saved stay on disk.
export type ViralFetch = {
  // Whether this fetch put its one streamer on the list, paused, since they were not tracked.
  added: boolean
  // The one streamer it fetches; null for every streamer tracked.
  channel: ViralChannel | null
  channelsDone: number
  channelsTotal: number
  current: string | null
  error: string | null
  failed: number
  finishedAt: Date | null
  saved: number
  // Clips a streamer had on top that fell short of the views floor, so were not downloaded.
  skipped: number
  startedAt: Date | null
  status: "done" | "idle" | "running" | "stopped"
}

// A clip under this many views has not gone viral, whatever its rank on a small channel.
export const VIRAL_MIN_VIEWS = 10_000

export const VIRAL_SORTS = ["createdAt", "savedAt", "views"] as const
export type ViralSort = (typeof VIRAL_SORTS)[number]

export const idleFetch = (): ViralFetch => ({
  added: false,
  channel: null,
  channelsDone: 0,
  channelsTotal: 0,
  current: null,
  error: null,
  failed: 0,
  finishedAt: null,
  saved: 0,
  skipped: 0,
  startedAt: null,
  status: "idle",
})

const VIDEO = "/clip.mp4"
const FOLDER = /^(kick|twitch|youtube)\/[\w@.-]+\/[\w@.-]+$/

// A viral clip's id in a URL: its folder under the viral root, base64url so the slashes and the @ of a YouTube handle survive a path segment.
export const viralId = (fileKey: string) =>
  Buffer.from(fileKey.endsWith(VIDEO) ? fileKey.slice(0, -VIDEO.length) : fileKey).toString(
    "base64url",
  )

// The folder an id names, or null for anything that is not platform/channel/id, so an id can never climb out of the viral root.
export const viralFolderOf = (id: string) => {
  const folder = Buffer.from(id, "base64url").toString("utf8")
  if (!FOLDER.test(folder)) return null
  return folder.split("/").some((part) => /^\.+$/.test(part)) ? null : folder
}

// Where a viral clip is copied under the clips root to be edited: a stream folder of its own, then its id, the <stream>/<time>/clip.mp4 shape a clip delete knows how to remove.
export const viralClipKey = (folder: string) => {
  const [platform, channel, id] = folder.split("/")
  return `viral-${platform}-${channel}/${id}/clip.mp4`
}

const CLIP_KEY = /^viral-(kick|twitch|youtube)-([\w@.-]+)\/([\w@.-]+)\/clip\.mp4$/

// The viral folder a copy in the clips was made from, read back from its key, or null for any other clip.
export const viralFolderOfClip = (fileKey: string) => {
  const match = CLIP_KEY.exec(fileKey)
  return match ? viralFolderOf(viralId(`${match[1]}/${match[2]}/${match[3]}`)) : null
}

// The clip row over a viral clip's copy. It has no spike, so its views stand in, and no wall-clock moment, so the edit planner never pairs it with a live clip; the platform's title names it and its link goes back to the original.
export const viralClipValues = ({
  channelId,
  durationMs,
  fileKey,
  meta,
  userId,
}: {
  channelId: string | null
  durationMs: number
  fileKey: string
  meta: Pick<ViralMeta, "channel" | "platform" | "title" | "url" | "views">
  userId: string
}) => ({
  channelId,
  channelName: meta.channel,
  durationMs,
  fileKey,
  platform: meta.platform,
  reviewReason: null,
  reviewScore: null,
  reviewTitle: meta.title.trim() ? meta.title.trim() : null,
  signal: "viral" as const,
  sourceOffsetMs: null,
  sourceUrl: meta.url,
  spikeBaseline: 0,
  spikeValue: meta.views,
  startedAt: null,
  userId,
})

const channelKey = ({ name, platform }: { name: string; platform: string }) =>
  `${platform}:${name.toLowerCase()}`

// The same streamer on the same platform, whatever case the handle was typed in.
export const sameChannel = (
  a: { name: string; platform: string },
  b: { name: string; platform: string },
) => channelKey(a) === channelKey(b)

// The viral clips of the channels this person tracks. The files are shared, so whose they are is decided by the channel list.
export const trackedOnly = <T extends { meta: Pick<ViralMeta, "channel" | "platform"> }>(
  clips: T[],
  channels: { name: string; platform: string }[],
) => {
  const tracked = new Set(channels.map(channelKey))
  return clips.filter((clip) =>
    tracked.has(channelKey({ name: clip.meta.channel, platform: clip.meta.platform })),
  )
}

type Listed = {
  fileKey: string
  meta: Pick<ViralMeta, "channel" | "createdAt" | "platform" | "savedAt" | "title" | "views">
}

// The clips someone is looking for: one streamer, one platform, at least so many views, and every word they typed somewhere in the title or the streamer's name.
export const filterViral = <T extends Listed>(
  clips: T[],
  {
    channel,
    minViews = 0,
    platform,
    q = "",
  }: {
    channel?: { name: string; platform: string }
    minViews?: number
    platform?: string
    q?: string
  },
) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return clips.filter(({ meta }) => {
    if (channel && !sameChannel(channel, { name: meta.channel, platform: meta.platform })) {
      return false
    }
    if (platform && meta.platform !== platform) return false
    if (meta.views < minViews) return false
    const text = `${meta.title} ${meta.channel}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

// A clip with no date sorts last either way, and a tie falls back to the file key so a page never reshuffles.
export const sortViral = <T extends Listed>(clips: T[], sort: ViralSort, dir: "asc" | "desc") => {
  const valueOf = ({ meta }: T) => (sort === "views" ? meta.views : Date.parse(meta[sort] ?? ""))
  const sign = dir === "asc" ? 1 : -1
  return clips.toSorted((a, b) => {
    const x = valueOf(a)
    const y = valueOf(b)
    if (Number.isNaN(x) !== Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1
    return (Number.isNaN(x) ? 0 : (x - y) * sign) || a.fileKey.localeCompare(b.fileKey)
  })
}

export type StoryAnswer = Omit<ViralStory, "by" | "transcript">

const STORY_FIELDS = ["hook", "payoff", "setup", "template", "titleIdea", "whyItWorked"] as const

export const viralStorySchema = {
  additionalProperties: false,
  properties: Object.fromEntries(STORY_FIELDS.map((field) => [field, { type: "string" }])),
  required: [...STORY_FIELDS],
  type: "object",
}

const PLATFORM_NAMES = { kick: "Kick", twitch: "Twitch", youtube: "YouTube" } as const
const MAX_FIELD = 400

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

// The spoken words as lines, a timestamp every few seconds, so Claude can tell where the hook and the payoff fall.
export const transcriptText = (words: { startMs: number; text: string }[], everyMs = 5000) => {
  const lines: string[] = []
  let lineStart = -Infinity
  for (const word of words) {
    if (word.startMs - lineStart >= everyMs) {
      lines.push(`[${clock(word.startMs)}]`)
      lineStart = word.startMs
    }
    lines[lines.length - 1] += ` ${word.text.trim()}`
  }
  return lines.join("\n")
}

export const storyPrompt = (
  meta: ViralMeta,
  transcript: string,
  language: string | null = null,
) => {
  const streamer = meta.channel.replace(/^@/, "")
  const seconds = meta.durationMs ? `${Math.round(meta.durationMs / 1000)} seconds long` : ""
  const rule = languageRule(drawnLanguage(language), "every field")
  // Said first and last: said once, haiku answered in English anyway.
  return [
    ...(rule ? [rule, ""] : []),
    `You study short-form video. This clip went viral for the streamer ${streamer} on ${PLATFORM_NAMES[meta.platform]}: ${meta.views.toLocaleString("en-US")} views${seconds ? `, ${seconds}` : ""}, titled "${meta.title}".`,
    "",
    "What is said in it, with timestamps. It is a machine transcript, often rough over game sound or in a language mixed with English: go by what is clear and by the title, and never refuse because of it.",
    transcript.trim() || "(no speech was found, so go by the title alone)",
    "",
    "Break down why it worked, so someone making Shorts from other streams can reuse the shape. Plain words, short sentences, no emoji:",
    "- hook: what grabs a viewer in the first 2 seconds (quote it if it is spoken)",
    "- setup: what builds the tension or gives the context",
    "- payoff: the moment it lands, and roughly when",
    "- whyItWorked: one or two sentences on why people watched it to the end and shared it",
    '- template: a fill-in-the-blanks recipe for a new Short with the same shape, with [brackets] for the parts to swap, like "[Streamer] insists [claim] -> chat doubts it -> [proof] in the last 3s"',
    "- titleIdea: a title pattern under 60 characters, with [brackets] for the parts to swap",
    "",
    "Do not invent anything the title and the words do not support.",
    "",
    "This breakdown is for a person studying the clip, so a short, honest one from the title and what is said is useful, and a question back or a refusal is not. Write it now.",
    ...(rule ? [rule] : []),
  ].join("\n")
}

const firstWords = (words: string[], count: number) => words.slice(0, count).join(" ")

// Without Claude: the opening words as the hook, the closing ones as the payoff, and a recipe from the clip's own length and title.
export const basicStory = (meta: ViralMeta, spoken: string[]): StoryAnswer => {
  const seconds = meta.durationMs ? Math.round(meta.durationMs / 1000) : null
  const length = seconds ? `${seconds}s` : "a short clip"
  const opening = firstWords(spoken, 12)
  const middle = spoken.slice(12, Math.max(12, spoken.length - 12))
  const closing = spoken.length > 12 ? spoken.slice(-12).join(" ") : ""
  return {
    hook: opening ? `Opens on: "${opening}"` : `Opens on what the title promises: "${meta.title}"`,
    payoff: closing ? `Ends on: "${closing}"` : "The last seconds deliver what the title promised.",
    setup: middle.length
      ? `In between: "${firstWords(middle, 20)}${middle.length > 20 ? "..." : ""}"`
      : "Little setup: it gets to the moment straight away.",
    template: `[Streamer] [does or says the thing in the title] -> [the reaction] -> [the line that lands], all in ${length}`,
    titleIdea: meta.title ? meta.title.slice(0, 60) : "[Streamer] can't believe [what happened]",
    whyItWorked: `${meta.views.toLocaleString("en-US")} views on ${PLATFORM_NAMES[meta.platform]} for ${length}. Claude did not write this one, so it is only the words, not a reading of them.`,
  }
}

const fit = (text: unknown) => {
  const tidy = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
  return tidy.length > MAX_FIELD ? `${tidy.slice(0, MAX_FIELD - 3).trimEnd()}...` : tidy
}

// The story as stored: every field a tidy single line under the cap, the transcript kept whole.
export const finishStory = (
  answer: StoryAnswer,
  transcript: string,
  by: ViralStory["by"],
  language: string | null = null,
): ViralStory => ({
  by,
  hook: fit(answer.hook),
  language,
  payoff: fit(answer.payoff),
  setup: fit(answer.setup),
  template: fit(answer.template),
  titleIdea: fit(answer.titleIdea).slice(0, 100),
  transcript,
  whyItWorked: fit(answer.whyItWorked),
})
