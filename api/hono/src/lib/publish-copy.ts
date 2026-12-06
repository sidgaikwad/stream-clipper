// The title, description and tags offered when a Short is published: written by Claude when it is signed in, put together from the clips otherwise.

import { languageRule, type ViralStory } from "@packages/clipper"

// What a breakdown found in a clip added from Viral clips, which has no AI notes or chat of its own.
export type ClipStory = Pick<
  ViralStory,
  "hook" | "language" | "payoff" | "setup" | "transcript" | "whyItWorked"
>

export type CopyClip = {
  channelName: string
  chat: string[]
  platform: "kick" | "twitch" | "youtube"
  reviewReason: string | null
  reviewTitle: string | null
  // What its streamer's Shorts are written in: the one picked for them, or the one heard in the clip; null for English.
  language?: string | null
  story?: ClipStory | null
  // What is said in a recorded clip, timestamped; empty when it has no words or none were heard yet.
  transcript?: string
}

// Enough of what is said for Claude to hear the clip's voice, without crowding out the rest.
const MAX_SPOKEN_CHARS = 800

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

// What a prompt says about one clip: its title, why it was clipped, its chat and what is said in it, and for a clip added from Viral clips, what its breakdown found. Empty lines are dropped by the prompt.
export const clipNotes = (clip: CopyClip): string[] => {
  const { story } = clip
  return [
    clip.reviewTitle ? `${story ? "Title" : "Rated title"}: ${clip.reviewTitle}` : "",
    clip.reviewReason ? `Why it was clipped: ${clip.reviewReason}` : "",
    clip.chat.length ? `Chat during it: ${clip.chat.slice(0, 40).join(" | ")}` : "",
    !story && clip.transcript?.trim()
      ? `What is said, a rough machine transcript: ${oneLine(clip.transcript).slice(0, MAX_SPOKEN_CHARS)}`
      : "",
    ...(story
      ? [
          "It went viral. What a breakdown of it found:",
          story.hook.trim() ? `- What hooks viewers: ${oneLine(story.hook)}` : "",
          story.setup.trim() ? `- The setup: ${oneLine(story.setup)}` : "",
          story.payoff.trim() ? `- The payoff: ${oneLine(story.payoff)}` : "",
          story.whyItWorked.trim() ? `- Why it worked: ${oneLine(story.whyItWorked)}` : "",
          story.transcript.trim()
            ? `- What is said: ${oneLine(story.transcript).slice(0, MAX_SPOKEN_CHARS)}`
            : "",
        ]
      : []),
  ]
}

// Said in every prompt that writes for viewers: with little to go on, Claude otherwise writes about the prompt instead.
export const NO_META_RULE =
  "There is always enough to write from: the streamer's name and the title at least. Never write about missing notes, chat or details."

// An answer about the prompt instead of for the viewer, which Claude gives when it thinks it was told too little ("Unable to complete missing livestream notes", "Waiting for clip details to write voiceover", "I need the livestream notes and").
const NON_ANSWER =
  /\b(unable to|cannot (write|complete|determine|tell)|can't (write|complete|determine|tell)|insufficient|not enough (info|information|context|details|notes)|waiting for (the )?(clip|more|details|notes|information|context|input)|(missing|need|needs|provide|share) (the |more |some )?(\w+ )?(notes|details|information|info|context|chat))\b/i

export const isNonAnswer = (text: string) => NON_ANSWER.test(text)

export type PublishCopy = {
  description: string
  tags: string[]
  title: string
}

const MAX_TITLE = 100
const MAX_DESCRIPTION = 5000
// YouTube counts the tags together, commas included, and a tag with a space as two characters more for its quotes.
const MAX_TAGS_LENGTH = 500

const PLATFORM_NAMES = { kick: "Kick", twitch: "Twitch", youtube: "YouTube" } as const

export const streamerName = (channel: string) => channel.replace(/^@/, "")

export const channelUrl = (platform: CopyClip["platform"], channel: string) =>
  platform === "kick"
    ? `https://kick.com/${channel}`
    : platform === "youtube"
      ? `https://www.youtube.com/${channel.startsWith("@") ? channel : `@${channel}`}`
      : `https://www.twitch.tv/${channel}`

const hashtag = (text: string) => `#${text.replace(/[^\p{L}\p{M}\p{N}_]/gu, "")}`

const unique = <T>(values: T[]) => [...new Set(values)]

// YouTube refuses angle brackets in any of the three, and the API's own checks refuse them too.
const clean = (text: string) =>
  text
    .replace(/[<>]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim()

// The chat lines that say most about the moment: the most repeated ones first, since a reaction shows up as many people typing the same thing.
export const chatSample = (messages: string[], limit = 40) => {
  const counts = new Map<string, number>()
  for (const message of messages) {
    const text = message.trim().replace(/\s+/g, " ").slice(0, 80)
    if (text) counts.set(text, (counts.get(text) ?? 0) + 1)
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([text, count]) => (count > 1 ? `${text} (x${count})` : text))
}

export const fitTitle = (title: string) => {
  const tidy = clean(title).replace(/\s+/g, " ")
  return [...tidy].length > MAX_TITLE ? [...tidy].slice(0, MAX_TITLE).join("").trimEnd() : tidy
}

export const fitTags = (tags: string[]) => {
  const kept: string[] = []
  let length = 0
  for (const raw of tags) {
    const tag = clean(raw).replace(/^#/, "").replace(/,/g, " ").replace(/\s+/g, " ")
    if (!tag || kept.some((existing) => existing.toLowerCase() === tag.toLowerCase())) continue
    const cost = tag.length + (tag.includes(" ") ? 2 : 0) + (kept.length ? 1 : 0)
    if (length + cost > MAX_TAGS_LENGTH) continue
    kept.push(tag)
    length += cost
  }
  return kept
}

// Every streamer in the Short, named and linked, so the people in it are credited wherever it is posted.
export const credits = (clips: CopyClip[]) =>
  unique(
    clips.map(
      (clip) => `${streamerName(clip.channelName)}: ${channelUrl(clip.platform, clip.channelName)}`,
    ),
  )

const withCredits = (body: string, clips: CopyClip[], hashtags: string[]) => {
  const credit = credits(clips)
  const description = [
    body.trim(),
    credit.length ? `Watch them live:\n${credit.join("\n")}` : "",
    unique(hashtags.map(hashtag)).join(" "),
  ]
    .filter(Boolean)
    .join("\n\n")
  return clean(description).slice(0, MAX_DESCRIPTION)
}

const tagsFor = (clips: CopyClip[]) => {
  const names = unique(clips.map((clip) => streamerName(clip.channelName)))
  const platforms = unique(clips.map((clip) => PLATFORM_NAMES[clip.platform]))
  return [
    ...names,
    ...names.map((name) => `${name} clips`),
    ...names.map((name) => `${name} highlights`),
    ...platforms.map((platform) => `${platform} clips`),
    "stream highlights",
    "funny moments",
    "best moments",
    "shorts",
  ]
}

// Without Claude: the Short's own title, a line about who is in it, credits, and tags from the streamers and platforms.
export const basicCopy = (title: string, clips: CopyClip[]): PublishCopy => {
  const names = unique(clips.map((clip) => streamerName(clip.channelName)))
  const base = title.trim()
    ? title.trim()
    : names.length
      ? `${names.join(", ")} moments`
      : "Stream moments"
  const reasons = unique(
    clips.map((clip) => clip.reviewReason).filter((reason): reason is string => Boolean(reason)),
  )
  const body = reasons.length
    ? reasons.slice(0, 3).join(" ")
    : names.length
      ? `The moments chat went off for ${names.join(", ")}.`
      : "The moments chat went off for."
  return {
    description: withCredits(body, clips, ["shorts", ...names, "streamer"]),
    tags: fitTags(tagsFor(clips)),
    title: fitTitle(/#shorts\b/i.test(base) ? base : `${base} #shorts`),
  }
}

export const copySchema = {
  properties: {
    description: { type: "string" },
    hashtags: { items: { type: "string" }, type: "array" },
    tags: { items: { type: "string" }, type: "array" },
    title: { type: "string" },
  },
  required: ["description", "hashtags", "tags", "title"],
  type: "object",
}

export type ClaudeCopy = { description: string; hashtags: string[]; tags: string[]; title: string }

export const copyPrompt = (title: string, template: string, clips: CopyClip[]) => {
  const rule = languageRule(
    clips.find((clip) => clip.language)?.language,
    "the title, the description, the hashtags and most of the tags",
  )
  // Said first and last: said once, haiku answered in English anyway.
  return [
    ...(rule ? [rule, ""] : []),
    "You write the title, description and tags for a YouTube Short made from livestream clips.",
    "The goal is reach: a curious scroller should stop, and search should find it. Never invent what happened: work only from what is given about the clips below.",
    NO_META_RULE,
    `Title: under 70 characters, punchy, specific to what happens, the main streamer's name in it when it fits, no clickbait lies, no angle brackets, and end it with " #shorts".`,
    "Description: two or three short lines in plain English that hook and say what happens. Do not add links or credits; they are added after you.",
    "Hashtags: 3 to 5 without the # sign, the most searched first (streamer names, the game or topic, a broad one).",
    "Tags: 10 to 15 search phrases people type, most specific first: streamer names, the game or topic, what happens, broad ones last.",
    "",
    `The Short is a "${template}" titled "${title.trim() ? title.trim() : "untitled"}" with ${clips.length} ${clips.length === 1 ? "clip" : "clips"}:`,
    ...clips.flatMap((clip, index) => [
      "",
      `Clip ${index + 1}: ${streamerName(clip.channelName)} on ${PLATFORM_NAMES[clip.platform]}.`,
      ...clipNotes(clip),
    ]),
    "",
    // Said last, since haiku otherwise answered clips with no chat or notes with a question back.
    "This is a draft a person checks before posting, so a plain, honest title, description and tags from the streamer, the title and what is said are useful, and a question back or a refusal is not. Write them now.",
    ...(rule ? [rule] : []),
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
}

// Claude's answer held to the same limits and credits as the basic version.
export const finishCopy = (answer: ClaudeCopy, clips: CopyClip[]): PublishCopy => {
  const title = fitTitle(answer.title)
  return {
    description: withCredits(answer.description, clips, ["shorts", ...answer.hashtags]),
    tags: fitTags([...answer.tags, ...tagsFor(clips)]),
    title:
      /#shorts\b/i.test(title) || [...title].length > MAX_TITLE - 8 ? title : `${title} #shorts`,
  }
}
