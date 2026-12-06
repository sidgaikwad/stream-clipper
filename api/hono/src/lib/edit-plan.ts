// The edit planner: Claude reads the clip library and suggests which clips to put together into Shorts and how to edit them. The prompt, its answer's shape, the checks on that answer, and the plan made without Claude.
import { drawnLanguage, LANGUAGE_NAMES, SPOKEN } from "@packages/clipper"

import { streamerName } from "@/lib/publish-copy"
import { MAX_ENTRIES, MAX_STORY_PARTS, SHORT_TEMPLATES, type ShortTemplate } from "@/lib/shorts"
import { basicVoiceover, MAX_LINE_WORDS, speakable } from "@/lib/voiceover"

// A same-stream story, a themed countdown, the same moment seen by different streamers, or one clip that opens on its peak.
export const PLAN_KINDS = ["coldOpen", "countdown", "crossover", "story"] as const
export type PlanKind = (typeof PLAN_KINDS)[number]

export const MIN_SUGGESTIONS = 5
export const MAX_SUGGESTIONS = 8
// The newest clips read for one plan, so the prompt stays a size Claude answers in well under a minute.
export const MAX_PLAN_CLIPS = 40

export const MAX_HOOK_WORDS = 8
export const MAX_THUMBNAIL_WORDS = 4
const MAX_TITLE = 80
const MAX_REASON = 300
const MAX_NOTE = 200

// What each template is, as the planner is told. Every template has to be described here, so a new one is suggested from the day it lands.
export const TEMPLATE_GUIDE: Record<ShortTemplate, { max: number; min: number; text: string }> = {
  facecam: {
    max: 1,
    min: 1,
    text: "one clip with the streamer's camera cut out on top and their gameplay under it, both large, for a moment their face sells; the camera is marked by hand in the editor",
  },
  float: {
    max: MAX_ENTRIES,
    min: 2,
    text: `a countdown of 2 to ${MAX_ENTRIES} clips, each filling the screen while the ranked list floats bottom-left. Clips are given first place first`,
  },
  full: {
    max: 1,
    min: 1,
    text: "one clip played whole with a title above it, good for a rant or a cold open",
  },
  ranked: {
    max: MAX_ENTRIES,
    min: 2,
    text: `a countdown of 2 to ${MAX_ENTRIES} clips on a facecam stack: each streamer's camera cut out on top and their gameplay under it in a panel, the ranked list down its left edge, for gameplay moments whose reactions sell them; a streamer with no camera marked has their clip fill the panel. Clips are given first place first`,
  },
  smart: {
    max: 1,
    min: 1,
    text: "one clip filling the screen, its crop following the streamer's face, for just chatting and IRL moments where the person moves around; a facecam in a corner is too small to follow, so not for gameplay",
  },
  split: {
    max: 1,
    min: 1,
    text: "one clip on the top half over looping gameplay footage on the bottom half",
  },
  story: {
    max: MAX_STORY_PARTS,
    min: 2,
    text: `2 to ${MAX_STORY_PARTS} clips played back to back full screen, in the order given: the setup, the build-up, the payoff`,
  },
  top: {
    max: MAX_ENTRIES,
    min: 2,
    text: `a countdown of 2 to ${MAX_ENTRIES} clips, the clip on top with a big place number and the list under it. Clips are given first place first`,
  },
  versus: {
    max: 2,
    min: 2,
    text: "two clips from different streamers of the same moment, one over the other with both their sounds and names, lined up so both moments land together; the one to use for a crossover. Give the top clip first",
  },
}

const KIND_GUIDE: Record<PlanKind, string> = {
  coldOpen:
    "one clip that opens on its most striking second, then rewinds to the build-up (one clip, a one-clip template)",
  countdown:
    "a themed top list such as rage, funniest or clutch, 3 to 6 clips that share the theme, best first",
  crossover:
    "the same moment seen by different streamers: clips from several channels within minutes of each other that react to the same thing",
  story:
    "2 to 5 clips from the same stream, in the order they happened, that tell one story: a promise, the struggle, the payoff",
}

export type PlanClip = {
  // When it happened, in ms; null for a clip from a past stream, which has no wall-clock moment of its own.
  at: number | null
  channelName: string
  chat: string[]
  durationMs: number
  id: string
  // What its streamer's Shorts are written in: the one picked for them, or the one heard; null for English.
  language: string | null
  // Seconds into the clip where chat took off, or where the spike that cut it opened when the burst cannot be found.
  momentSeconds: number | null
  platform: "kick" | "twitch" | "youtube"
  reviewReason: string | null
  reviewScore: number | null
  reviewTitle: string | null
  // What cut it: a chat burst, a loud moment (with no chat saved), or a viral clip added by hand.
  signal: "audio" | "chat" | "viral"
  stream: { key: string; label: string }
  // What is said, with a timestamp every few seconds; empty when it has not been transcribed or has no speech.
  transcript: string
}

// A viral clip's story, given as an example of a shape that works.
export type PlanExample = {
  channel: string
  hook: string
  template: string
  titleIdea: string
  views: number
  whyItWorked: string
}

export type SuggestionClip = {
  channelName: string
  clipId: string
  durationMs: number
  platform: PlanClip["platform"]
  reviewScore: number | null
  reviewTitle: string | null
  // Where this clip's part starts, in whole seconds into the clip. A plan leaves it null: each part starts a few seconds before its moment, found when it renders from its chat and loudness, which a guess from the words alone did worse than. Picked by hand in the editor.
  startSeconds: number | null
}

export type EditSuggestion = {
  clips: SuggestionClip[]
  // The text on screen over the first seconds.
  hook: string
  id: string
  kind: PlanKind
  reason: string
  template: ShortTemplate
  // Set when a template the app does not have yet would suit better.
  templateNote: string | null
  thumbnailText: string
  title: string
  // Lines for the AI voice: a hook, a closing line, and one per clip (empty when there are none).
  voiceover: { intro: string; outro: string; places: string[] }
}

export type EditPlan = {
  suggestions: EditSuggestion[]
  clipCount: number
  createdAt: string
  // The clips it read from, so one cut since counts as new. Kept on disk, never sent.
  read: string[]
  // Why Claude did not write it, when it did not.
  reason: string | null
  source: "ai" | "basic"
  transcribed: number
}

type AnswerSuggestion = {
  clips: { clip: string }[]
  hook: string
  kind: string
  reason: string
  template: string
  templateNote: string
  thumbnailText: string
  title: string
  voiceoverIntro: string
  voiceoverOutro: string
  voiceoverPlaces: string[]
}

export type PlanAnswer = { suggestions: AnswerSuggestion[] }

const SUGGESTION_FIELDS = [
  "clips",
  "hook",
  "kind",
  "reason",
  "template",
  "templateNote",
  "thumbnailText",
  "title",
  "voiceoverIntro",
  "voiceoverOutro",
  "voiceoverPlaces",
] as const

export const planSchema = (templates: readonly ShortTemplate[]) => ({
  additionalProperties: false,
  properties: {
    suggestions: {
      items: {
        additionalProperties: false,
        properties: {
          clips: {
            items: {
              additionalProperties: false,
              properties: { clip: { type: "string" } },
              required: ["clip"],
              type: "object",
            },
            type: "array",
          },
          hook: { type: "string" },
          kind: { enum: [...PLAN_KINDS], type: "string" },
          reason: { type: "string" },
          template: { enum: [...templates], type: "string" },
          templateNote: { type: "string" },
          thumbnailText: { type: "string" },
          title: { type: "string" },
          voiceoverIntro: { type: "string" },
          voiceoverOutro: { type: "string" },
          voiceoverPlaces: { items: { type: "string" }, type: "array" },
        },
        required: [...SUGGESTION_FIELDS],
        type: "object",
      },
      type: "array",
    },
  },
  required: ["suggestions"],
  type: "object",
})

// A short name for each clip in the prompt, so Claude never has to copy a long id back.
export const aliasOf = (index: number) => `c${index + 1}`

const PLATFORM_NAMES = { kick: "Kick", twitch: "Twitch", youtube: "YouTube" } as const

// A live stream is one sitting: a channel's clips with no gap of this long between them.
const SESSION_GAP_MS = 3 * 60 * 60_000

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ")

// Which stream each clip came from: a past stream by its id, a live one by its channel and sitting.
export const streamsOf = (
  clips: {
    at: number | null
    channelName: string
    id: string
    platform: string
    vod: { id: string; title: string } | null
  }[],
) => {
  const streams = new Map<string, { key: string; label: string }>()
  const live = clips
    .filter((clip) => !clip.vod && clip.at !== null)
    .toSorted((a, b) => a.at! - b.at! || a.id.localeCompare(b.id))
  const last = new Map<string, { at: number; stream: { key: string; label: string } }>()
  for (const clip of live) {
    const channel = `${clip.platform}:${clip.channelName.toLowerCase()}`
    const previous = last.get(channel)
    const stream =
      previous && clip.at! - previous.at < SESSION_GAP_MS
        ? previous.stream
        : {
            key: `live:${channel}:${clip.at}`,
            label: `${streamerName(clip.channelName)} live, ${day(clip.at!)}`,
          }
    last.set(channel, { at: clip.at!, stream })
    streams.set(clip.id, stream)
  }
  for (const clip of clips) {
    if (streams.has(clip.id)) continue
    streams.set(
      clip.id,
      clip.vod
        ? {
            key: `vod:${clip.platform}:${clip.vod.id}`,
            label: clip.vod.title
              ? `${streamerName(clip.channelName)} past stream "${clip.vod.title}"`
              : `${streamerName(clip.channelName)} past stream`,
          }
        : { key: `clip:${clip.id}`, label: `${streamerName(clip.channelName)}, date unknown` },
    )
  }
  return streams
}

const MAX_TRANSCRIPT = 500
const MAX_CHAT_LINES = 12

// A clip cut on loudness or added from Viral clips has no chat to show, and says so, so a clip with only its words still reads as one to plan from.
const chatLine = (clip: PlanClip) => {
  if (clip.chat.length) return `Chat: ${clip.chat.slice(0, MAX_CHAT_LINES).join(" | ")}`
  if (clip.signal === "audio") return "Chat: none saved, it was cut where the stream got loud."
  if (clip.signal === "viral") return "Chat: none, it is a clip that went viral on its own."
  return "Chat: (none)"
}

const clipLines = (clip: PlanClip, index: number) => {
  const seconds = Math.round(clip.durationMs / 1000)
  const moment =
    clip.momentSeconds === null ? "" : `, the moment about ${Math.round(clip.momentSeconds)}s in`
  const when = clip.at === null ? "" : ` at ${minute(clip.at)} UTC`
  const rated = clip.reviewScore === null ? "Not rated" : `Rated ${clip.reviewScore}/10`
  const transcript = clip.transcript.replace(/\s+/g, " ").trim()
  return [
    "",
    `${aliasOf(index)}: ${streamerName(clip.channelName)} on ${PLATFORM_NAMES[clip.platform]}, from ${clip.stream.label}${when}, ${seconds}s long${moment}.`,
    `${rated}${clip.reviewTitle ? `: "${clip.reviewTitle}"` : ""}.${clip.reviewReason ? ` Why it was clipped: ${clip.reviewReason}` : ""}`,
    ...(drawnLanguage(clip.language) === "en"
      ? []
      : [`Write its Short in: ${LANGUAGE_NAMES[drawnLanguage(clip.language)]}.`]),
    transcript
      ? `Said: ${transcript.length > MAX_TRANSCRIPT ? `${transcript.slice(0, MAX_TRANSCRIPT)}...` : transcript}`
      : "Said: (no transcript)",
    chatLine(clip),
  ]
}

export const planPrompt = (
  clips: PlanClip[],
  examples: PlanExample[],
  templates: readonly ShortTemplate[],
) =>
  [
    ...(clips.some((clip) => drawnLanguage(clip.language) !== "en")
      ? [
          "Some clips below are marked with a language to write their Short in, such as Hinglish. A Short that opens on one has its title, hook and thumbnailText in that language.",
          "",
        ]
      : []),
    "You plan YouTube Shorts for a clips channel from a library of livestream clips. The channel's Shorts lose viewers in the first seconds, so every suggestion must give a scroller a reason to stay to the end.",
    `Suggest ${MIN_SUGGESTIONS} to ${MAX_SUGGESTIONS} Shorts, the strongest first, mixing kinds where the clips allow. Each Short is one kind:`,
    ...PLAN_KINDS.map((kind) => `- ${kind}: ${KIND_GUIDE[kind]}`),
    "",
    "Each Short uses one template:",
    ...templates.map((template) => `- ${template}: ${TEMPLATE_GUIDE[template].text}`),
    "When none of them fits the shape well, use the closest and say in templateNote what template would suit better; otherwise templateNote is an empty string.",
    "",
    "For each Short give:",
    "- clips: the clips in the order the template takes them, each by its name (c1, c2...). Each part is cut around its moment on its own, from when chat went off and how loud it got, so pick clips by what happens in them. A countdown part plays about 8 seconds.",
    `- title: under 70 characters, punchy and specific, the streamer's name in it when it fits.`,
    `- hook: the text on screen over the first 2 seconds, at most ${MAX_HOOK_WORDS} words, that makes someone stay.`,
    `- voiceoverIntro and voiceoverOutro: what an AI voice reads over the start and the end, at most ${MAX_LINE_WORDS} words each, casual spoken English; voiceoverOutro may be empty.`,
    `- voiceoverPlaces: one line per clip, in the same order, read as that clip starts (at most ${MAX_LINE_WORDS} words), or an empty list.`,
    `- thumbnailText: ${MAX_THUMBNAIL_WORDS} words at most, big and punchy.`,
    "- reason: one or two sentences on why these clips in this shape will hold viewers.",
    "Never invent what happened: work only from the notes, the transcripts and the chat below. Many clips have only what was said, with no rating or chat: that is enough to plan from, so build on the words, the streams and the times, and keep titles and hooks to what the words show.",
    "Always answer with suggestions, never with a question or a refusal: when the clips say little, suggest the plainest Shorts they support. No emojis, hashtags or stage directions in anything a voice reads.",
    `A clip marked with a language to write its Short in gets the title, hook and thumbnailText of a Short that opens on it in that language, and its voice lines too when the voice speaks it (${Object.keys(
      SPOKEN,
    )
      .map((code) => LANGUAGE_NAMES[code]!.split(/[:,]/)[0])
      .filter((name, index, names) => names.indexOf(name) === index)
      .join(", ")}); other voice lines are in English. Every other Short is written in English.`,
    "The names c1, c2... are only for the clips list: in every text, name the streamer or the moment instead. Use commas, not dashes, for a pause.",
    ...(examples.length
      ? [
          "",
          "Shorts that went viral for these streamers, as examples of shapes that work:",
          ...examples.map(
            (example) =>
              `- ${streamerName(example.channel)}, ${example.views.toLocaleString("en-US")} views. Hook: ${example.hook} Recipe: ${example.template} Why it worked: ${example.whyItWorked}`,
          ),
        ]
      : []),
    "",
    `The library, ${clips.length} ${clips.length === 1 ? "clip" : "clips"}, newest first:`,
    ...clips.flatMap(clipLines),
    "",
    // Said last, since haiku otherwise answered a library of words-only clips with a refusal.
    `Every clip above was cut by the app at a moment worth a look. These suggestions are drafts a person watches and edits before anything is posted, so plain, honest suggestions built from what was said are useful, and a refusal or a question back is not. Give ${MIN_SUGGESTIONS} to ${MAX_SUGGESTIONS} suggestions now.`,
  ].join("\n")

// One line with no angle brackets, and a comma where a long dash made a pause, since the app's copy never uses one.
const oneLine = (text: unknown) =>
  String(text ?? "")
    .replace(/[<>]/g, "")
    .replace(/\s*[\u2013\u2014]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim()

const fitText = (text: unknown, max: number) => {
  const tidy = oneLine(text)
  return [...tidy].length > max ? [...tidy].slice(0, max).join("").trimEnd() : tidy
}

const fitWords = (text: unknown, words: number, max: number) =>
  fitText(oneLine(text).split(" ").slice(0, words).join(" "), max).replace(/[,;:\s-]+$/, "")

const asSuggestionClip = (clip: PlanClip): SuggestionClip => ({
  channelName: clip.channelName,
  clipId: clip.id,
  durationMs: clip.durationMs,
  platform: clip.platform,
  reviewScore: clip.reviewScore,
  reviewTitle: clip.reviewTitle,
  startSeconds: null,
})

// The template a suggestion can render with: one clip goes on a one-clip template, several on a story when they tell one or a countdown otherwise, and split needs background footage. Clips past the template's limit are dropped after.
export const fitTemplate = (
  template: ShortTemplate,
  count: number,
  { backgrounds, kind }: { backgrounds: boolean; kind: PlanKind },
): ShortTemplate => {
  const usable = template === "split" && !backgrounds ? "full" : template
  if (kind === "coldOpen" || count < 2) return TEMPLATE_GUIDE[usable].max === 1 ? usable : "full"
  if (TEMPLATE_GUIDE[usable].max > 1) return usable
  if (kind === "crossover" && count === 2) return "versus"
  return kind === "countdown" ? "float" : "story"
}

const newId = () => crypto.randomUUID().slice(0, 8)

const keyOf = (suggestion: Pick<EditSuggestion, "clips" | "template">) =>
  `${suggestion.template}:${suggestion.clips.map((clip) => clip.clipId).join(",")}`

// A story plays in the order things happened, whatever order it was given in; a clip with no time keeps its place.
const inOrder = (picked: { clip: SuggestionClip }[], clips: PlanClip[]) => {
  const at = new Map(clips.map((clip) => [clip.id, clip.at]))
  if (picked.some((entry) => at.get(entry.clip.clipId) === null)) return
  picked.sort((a, b) => at.get(a.clip.clipId)! - at.get(b.clip.clipId)!)
}

// A clip's prompt name that slipped into the text, swapped for the streamer it stands for.
export const unalias = (text: unknown, clips: Pick<PlanClip, "channelName">[]) =>
  String(text ?? "").replace(/\bc(\d+)\b/g, (match, number: string) => {
    const clip = clips[Number(number) - 1]
    return clip ? streamerName(clip.channelName) : match
  })

// Claude's answer held to what can be rendered: known clips only, each once, the right count for the template, text cut to fit, and no two suggestions alike.
export const finishPlan = (
  answer: PlanAnswer,
  clips: PlanClip[],
  { backgrounds }: { backgrounds: boolean },
): EditSuggestion[] => {
  const byAlias = new Map(clips.map((clip, index) => [aliasOf(index), clip]))
  const seen = new Set<string>()
  const suggestions: EditSuggestion[] = []
  for (const raw of Array.isArray(answer?.suggestions) ? answer.suggestions : []) {
    const kind = PLAN_KINDS.find((item) => item === raw.kind) ?? "countdown"
    const say = (text: unknown) => unalias(text, clips)
    const places = Array.isArray(raw.voiceoverPlaces) ? raw.voiceoverPlaces : []
    // Each clip keeps the voice line given beside it, whatever is dropped or reordered.
    const picked: { clip: SuggestionClip; place: string }[] = []
    for (const [index, item] of (Array.isArray(raw.clips) ? raw.clips : []).entries()) {
      const clip = byAlias.get(String(item?.clip ?? "").trim())
      if (!clip || picked.some((entry) => entry.clip.clipId === clip.id)) continue
      picked.push({ clip: asSuggestionClip(clip), place: say(places[index]) })
    }
    if (!picked.length) continue
    if (kind === "story") inOrder(picked, clips)
    const asked = SHORT_TEMPLATES.find((item) => item === raw.template) ?? "float"
    const template = fitTemplate(asked, picked.length, { backgrounds, kind })
    const used = picked.slice(0, TEMPLATE_GUIDE[template].max)
    const title = fitText(say(raw.title), MAX_TITLE)
    const suggestion: EditSuggestion = {
      clips: used.map((entry) => entry.clip),
      hook: fitWords(say(raw.hook), MAX_HOOK_WORDS, 60),
      id: newId(),
      kind,
      reason: fitText(say(raw.reason), MAX_REASON),
      template,
      templateNote: fitText(say(raw.templateNote), MAX_NOTE) || null,
      thumbnailText: fitWords(say(raw.thumbnailText), MAX_THUMBNAIL_WORDS, 32),
      title: title || fitText(used[0]!.clip.reviewTitle ?? "", MAX_TITLE),
      voiceover: finishLines(
        say(raw.voiceoverIntro),
        say(raw.voiceoverOutro),
        used.map((entry) => entry.place),
      ),
    }
    if (!suggestion.title || seen.has(keyOf(suggestion))) continue
    seen.add(keyOf(suggestion))
    suggestions.push(suggestion)
    if (suggestions.length >= MAX_SUGGESTIONS) break
  }
  return suggestions
}

// One line per clip, or none at all when every line is empty.
const finishLines = (intro: string, outro: string, places: string[]) => {
  const spoken = places.map(speakable)
  return {
    intro: speakable(intro),
    outro: speakable(outro),
    places: spoken.some(Boolean) ? spoken : [],
  }
}

const byScore = (a: PlanClip, b: PlanClip) =>
  (b.reviewScore ?? 0) - (a.reviewScore ?? 0) ||
  (b.at ?? 0) - (a.at ?? 0) ||
  a.id.localeCompare(b.id)

const names = (clips: PlanClip[]) => [
  ...new Set(clips.map((clip) => streamerName(clip.channelName))),
]

const titleOf = (clip: PlanClip) =>
  clip.reviewTitle ? clip.reviewTitle : `${streamerName(clip.channelName)} did not see this coming`

// Groups of clips from different channels within minutes of each other, likely the same moment seen twice.
const CROSSOVER_MS = 10 * 60_000

const crossovers = (clips: PlanClip[]) => {
  const live = clips.filter((clip) => clip.at !== null).toSorted((a, b) => a.at! - b.at!)
  const groups: PlanClip[][] = []
  for (const clip of live) {
    const group = groups.at(-1)
    if (group && clip.at! - group[0]!.at! <= CROSSOVER_MS) group.push(clip)
    else groups.push([clip])
  }
  return groups
    .map((group) => {
      const channels = new Set<string>()
      return group.filter((clip) => {
        const channel = `${clip.platform}:${clip.channelName.toLowerCase()}`
        if (channels.has(channel)) return false
        channels.add(channel)
        return true
      })
    })
    .filter((group) => group.length >= 2)
    .map((group) => group.slice(0, TEMPLATE_GUIDE.story.max))
}

// Without Claude: a best-of countdown, a stream told in order, the same moment from two channels, a streamer's best, and single clips opened on their peak, built from the scores, the streams and the times. Plain, but they never claim more than the clips show.
export const basicPlan = (
  clips: PlanClip[],
  { backgrounds }: { backgrounds: boolean },
): EditSuggestion[] => {
  const suggestions: EditSuggestion[] = []
  const seen = new Set<string>()
  const add = (
    suggestion: Omit<EditSuggestion, "id" | "template"> & { template: ShortTemplate },
  ) => {
    const template = fitTemplate(suggestion.template, suggestion.clips.length, {
      backgrounds,
      kind: suggestion.kind,
    })
    const full = {
      ...suggestion,
      clips: suggestion.clips.slice(0, TEMPLATE_GUIDE[template].max),
      id: newId(),
      template,
    }
    if (suggestions.length >= MAX_SUGGESTIONS || seen.has(keyOf(full))) return
    seen.add(keyOf(full))
    suggestions.push(full)
  }
  const entries = (group: PlanClip[]) => group.map((clip) => asSuggestionClip(clip))
  const placeLines = (group: PlanClip[]) =>
    group.map((clip, index) => speakable(`Number ${index + 1}, ${streamerName(clip.channelName)}.`))

  const rated = clips.filter((clip) => clip.reviewScore !== null).toSorted(byScore)
  const best = rated.slice(0, 5)
  if (best.length >= 2) {
    const lines = basicVoiceover(best, best.map((clip) => clip.id).join(","))
    add({
      clips: entries(best),
      hook: `Number 1 broke chat`,
      kind: "countdown",
      reason: `The ${best.length} highest rated clips, best first: a countdown keeps people watching for number one.`,
      template: "float",
      templateNote: null,
      thumbnailText: `TOP ${best.length} MOMENTS`,
      title: `Top ${best.length} moments chat lost it over`,
      voiceover: { ...lines, places: placeLines(best) },
    })
  }

  const streams = new Map<string, PlanClip[]>()
  for (const clip of clips)
    streams.set(clip.stream.key, [...(streams.get(clip.stream.key) ?? []), clip])
  const story = [...streams.values()]
    .filter((group) => group.length >= 2)
    .toSorted((a, b) => b.length - a.length || (b[0]!.at ?? 0) - (a[0]!.at ?? 0))[0]
  if (story) {
    const ordered = story
      .toSorted((a, b) => (a.at ?? 0) - (b.at ?? 0))
      .slice(0, TEMPLATE_GUIDE.story.max)
    const name = names(ordered)[0]!
    add({
      clips: entries(ordered),
      hook: fitWords(titleOf(ordered[0]!), MAX_HOOK_WORDS, 60),
      kind: "story",
      reason: `${ordered.length} moments from one ${name} stream, in the order they happened, so it plays as one story.`,
      template: "story",
      templateNote: null,
      thumbnailText: fitWords(`${name}'s wild stream`, MAX_THUMBNAIL_WORDS, 32),
      title: fitText(`${name}'s stream in ${ordered.length} moments`, MAX_TITLE),
      voiceover: {
        intro: speakable(`Watch how this ${name} stream unfolds.`),
        outro: "",
        places: [],
      },
    })
  }

  const crossover = crossovers(clips)[0]
  if (crossover) {
    const [first, second] = names(crossover)
    add({
      clips: entries(crossover),
      hook: "Same moment, different reactions",
      kind: "crossover",
      reason: `${names(crossover).join(" and ")} were clipped within minutes of each other, likely reacting to the same thing.`,
      template: "versus",
      templateNote: null,
      thumbnailText: "SAME MOMENT",
      title: fitText(`${first} and ${second} saw the same moment`, MAX_TITLE),
      voiceover: {
        intro: speakable(`${first} and ${second} saw the same thing.`),
        outro: "",
        places: [],
      },
    })
  }

  const channels = new Map<string, PlanClip[]>()
  for (const clip of rated) {
    const key = `${clip.platform}:${clip.channelName.toLowerCase()}`
    channels.set(key, [...(channels.get(key) ?? []), clip])
  }
  for (const group of channels.values()) {
    if (group.length < 3) continue
    const top = group.slice(0, 5)
    const name = names(top)[0]!
    add({
      clips: entries(top),
      hook: fitWords(`${name}'s best moments, ranked`, MAX_HOOK_WORDS, 60),
      kind: "countdown",
      reason: `${name}'s ${top.length} highest rated clips, ranked: fans of one streamer watch to see what made number one.`,
      template: "top",
      templateNote: null,
      thumbnailText: fitWords(`BEST OF ${name}`, MAX_THUMBNAIL_WORDS, 32),
      title: fitText(`Best of ${name} this week`, MAX_TITLE),
      voiceover: {
        ...basicVoiceover(top, top.map((clip) => clip.id).join(",")),
        places: placeLines(top),
      },
    })
  }

  for (const clip of [...rated, ...clips.filter((item) => item.reviewScore === null)]) {
    if (suggestions.length >= MAX_SUGGESTIONS) break
    if (suggestions.length >= MIN_SUGGESTIONS && (clip.reviewScore ?? 0) < 7) break
    add({
      clips: entries([clip]),
      hook: fitWords(titleOf(clip), MAX_HOOK_WORDS, 60),
      kind: "coldOpen",
      reason:
        `${clip.reviewScore === null ? "A clip" : `Rated ${clip.reviewScore}/10`}${clip.reviewReason ? `: ${clip.reviewReason}` : "."} Opening on its peak shows the payoff before anyone can scroll.`.slice(
          0,
          MAX_REASON,
        ),
      template: "full",
      templateNote: null,
      thumbnailText: fitWords(titleOf(clip).toUpperCase(), MAX_THUMBNAIL_WORDS, 32),
      title: fitText(titleOf(clip), MAX_TITLE),
      voiceover: { ...basicVoiceover([clip], clip.id), places: [] },
    })
  }
  return suggestions
}

// Claude's suggestions, topped up from the plain ones when it gave too few to choose from.
export const toppedUp = (
  suggestions: EditSuggestion[],
  basic: EditSuggestion[],
  min = MIN_SUGGESTIONS,
) => {
  const seen = new Set(suggestions.map(keyOf))
  const extra = basic.filter((suggestion) => !seen.has(keyOf(suggestion)))
  return [...suggestions, ...extra.slice(0, Math.max(0, min - suggestions.length))]
}

// A saved plan read back, or null for a file that is not one. Suggestions whose template is gone are left out.
export const restoredPlan = (value: unknown): EditPlan | null => {
  if (typeof value !== "object" || value === null) return null
  const plan = value as Partial<EditPlan>
  if (
    !Array.isArray(plan.suggestions) ||
    typeof plan.createdAt !== "string" ||
    (plan.source !== "ai" && plan.source !== "basic")
  ) {
    return null
  }
  return {
    suggestions: plan.suggestions.filter(
      (suggestion) =>
        SHORT_TEMPLATES.includes(suggestion?.template) && Array.isArray(suggestion?.clips),
    ),
    clipCount: Number(plan.clipCount) || 0,
    createdAt: plan.createdAt,
    read: Array.isArray(plan.read)
      ? plan.read.filter((id): id is string => typeof id === "string")
      : [],
    reason: typeof plan.reason === "string" ? plan.reason : null,
    source: plan.source,
    transcribed: Number(plan.transcribed) || 0,
  }
}

// The suggestions whose clips are all still in the library; a deleted clip takes its suggestions with it.
export const withClips = (plan: EditPlan, present: ReadonlySet<string>): EditPlan => ({
  ...plan,
  suggestions: plan.suggestions.filter((suggestion) =>
    suggestion.clips.every((clip) => present.has(clip.clipId)),
  ),
})

// How many of the newest clips a plan did not read: cut since, or left out of a plan made from chosen clips. A plan saved before it kept what it read counts them all.
export const newClipCount = (newest: readonly string[], plan: Pick<EditPlan, "read">) => {
  const read = new Set(plan.read)
  return newest.filter((id) => !read.has(id)).length
}
