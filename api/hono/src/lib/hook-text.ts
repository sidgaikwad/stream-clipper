import { drawnLanguage, languageRule } from "@packages/clipper"

import {
  clipNotes,
  isNonAnswer,
  NO_META_RULE,
  streamerName,
  type CopyClip,
} from "@/lib/publish-copy"

// The big text over a Short's first two seconds: short enough to read at a glance before the thumb moves on.
export const MIN_HOOK_WORDS = 3
export const MAX_HOOK_WORDS = 6
// Six long words with room to spare; the words are what is held to the limit.
export const MAX_HOOK_CHARS = 60
// How many viral hooks are shown to Claude as examples, and the longest one kept.
const MAX_EXAMPLES = 6
const MAX_EXAMPLE_CHARS = 160

export const hookTextSchema = {
  properties: { text: { type: "string" } },
  required: ["text"],
  type: "object",
}

export type HookExample = {
  hook: string
  title: string
  views: number
}

// What made viral clips work in their first seconds, from the stories Claude wrote for them: the most watched first, each a single tidy line.
export const hookExamples = (
  stored: { meta: { story?: { by: string; hook: string }; title: string; views: number } }[],
): HookExample[] =>
  stored
    .filter(({ meta }) => meta.story?.by === "ai" && meta.story.hook.trim())
    .toSorted((a, b) => b.meta.views - a.meta.views)
    .slice(0, MAX_EXAMPLES)
    .map(({ meta }) => ({
      hook: meta.story!.hook.replace(/\s+/g, " ").trim().slice(0, MAX_EXAMPLE_CHARS),
      title: meta.title,
      views: meta.views,
    }))

export const hookTextPrompt = (
  title: string,
  template: string,
  clips: CopyClip[],
  examples: HookExample[],
) => {
  const rule = languageRule(
    drawnLanguage(clips.find((clip) => clip.language)?.language),
    "the hook",
  )
  // Said first and last: said once, haiku answered in English anyway.
  return [
    ...(rule ? [rule, ""] : []),
    "You write the hook text for a YouTube Short made from livestream clips: big words drawn on screen over the first two seconds, before the moment happens.",
    `Write ${MIN_HOOK_WORDS} to ${MAX_HOOK_WORDS} words that make a scroller stop and stay: tease what is coming, raise a question, or promise a reaction, without giving the moment away.`,
    "Never invent what happened: work only from what is given about the clips below. No emojis, hashtags, quotes or names of the platform. It is read, not spoken, so it can be punchy.",
    NO_META_RULE,
    ...(examples.length
      ? [
          "",
          "What held viewers in the first seconds of clips that went viral for the streamers you track. Learn the pattern; do not copy the words:",
          ...examples.map(
            (example) =>
              `- ${example.hook} (${example.views.toLocaleString("en-US")} views, "${example.title}")`,
          ),
        ]
      : []),
    "",
    `The Short is a "${template}" titled "${title.trim() ? title.trim() : "untitled"}" with ${clips.length} ${clips.length === 1 ? "clip" : "clips"}:`,
    ...clips.flatMap((clip, index) => [
      "",
      `Clip ${index + 1}: ${streamerName(clip.channelName)}.`,
      ...clipNotes(clip),
    ]),
    "",
    ...(rule ? [rule] : []),
    `Answer with one hook in text: ${MIN_HOOK_WORDS} to ${MAX_HOOK_WORDS} words on one line, and nothing else. No options, no list, no label, no explanation.`,
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
}

// The plain words of a line of hook text: no emojis, hashtags, links, quotes or bracketed notes.
const plainWords = (text: string) =>
  text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ")
    .replace(/https?:\/\/\S+|#\S+|@/g, " ")
    .replace(/[^\p{L}\p{M}\p{N}\s.,!?'’-]/gu, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^['’]+|['’]+$/g, ""))
    .filter((word) => /[\p{L}\p{N}]/u.test(word))

// Hook text as it is drawn: one line of plain words, cut to the word limit at a word.
export const hookWords = (text: string) => {
  const words = plainWords(text)
  const kept = words.slice(0, MAX_HOOK_WORDS).join(" ")
  return (words.length > MAX_HOOK_WORDS ? kept.replace(/[,.\s-]+$/, "") : kept).slice(
    0,
    MAX_HOOK_CHARS,
  )
}

const LIST_MARK = /^\s*(\d+[.)]|[-*•])\s+/

// Claude's answer as drawn, or nothing when it does not work as a hook: one about the prompt instead of for the viewer, or too short. An answer that lists options or explains itself anyway gives its first line that fits the word limits on its own.
export const finishHookText = (answer: { text: string }) => {
  if (isNonAnswer(answer.text)) return ""
  const lines = answer.text.split(/\n+/).filter((line) => line.trim())
  if (lines.length === 1) {
    const text = hookWords(lines[0]!)
    return plainWords(text).length >= MIN_HOOK_WORDS ? text : ""
  }
  const listed = lines.filter((line) => LIST_MARK.test(line))
  const fits = (listed.length ? listed : lines)
    .map((line) => line.replace(LIST_MARK, ""))
    .find((line) => {
      const count = plainWords(line).length
      return count >= MIN_HOOK_WORDS && count <= MAX_HOOK_WORDS
    })
  return fits ? hookWords(fits) : ""
}

const SINGLE: ((name: string) => string)[] = [
  (name) => `${name} was not ready`,
  (name) => `Watch ${name}'s reaction`,
  () => "Nobody saw this coming",
]

// A small, stable number from the clips, so the same Short always gets the same hook and different Shorts get different ones.
const pick = (seed: string, count: number) =>
  [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7) % count

// Without Claude: the AI's own title for the clip when it reads as a hook, otherwise a plain line built from who is in it. Never claims more than the clips show.
export const basicHookText = (clips: CopyClip[], seed: string) => {
  if (clips.length > 1) return `${clips.length} moments that broke chat`
  const [clip] = clips
  const rated = clip?.reviewTitle ? hookWords(clip.reviewTitle) : ""
  const count = rated.split(" ").filter(Boolean).length
  if (count >= MIN_HOOK_WORDS && count <= MAX_HOOK_WORDS) return rated
  const name = clip ? streamerName(clip.channelName) : "This streamer"
  return hookWords(SINGLE[pick(seed, SINGLE.length)]!(name))
}
