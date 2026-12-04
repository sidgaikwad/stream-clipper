import { streamerName, type CopyClip } from "@/lib/publish-copy"

// The two lines an AI voice reads over a Short: a hook over the start, and a line to close on after the moment.
export type VoiceoverLines = {
  intro: string
  outro: string
}

// About three seconds of speech at the voice's pace, so the hook is over before the moment and the closing line fits after it.
export const MAX_LINE_WORDS = 10

export const voiceoverSchema = {
  properties: {
    intro: { type: "string" },
    outro: { type: "string" },
  },
  required: ["intro", "outro"],
  type: "object",
}

export const voiceoverPrompt = (title: string, template: string, clips: CopyClip[]) =>
  [
    "You write the voiceover for a YouTube Short made from livestream clips. An AI voice reads it, and the clip's own sound ducks under it.",
    `Write two lines, each at most ${MAX_LINE_WORDS} words, in casual spoken English the way a clips channel narrator talks.`,
    "intro: a hook read over the first seconds, before the moment happens. Make a scroller stay: tease what is coming without giving it away.",
    "outro: a short reaction read over the last seconds, after the moment, or an empty string if the clip says it all.",
    "Never invent what happened: work only from the notes and the chat below. No emojis, hashtags, quotes or stage directions, and nothing a voice cannot read aloud.",
    "",
    `The Short is a "${template}" titled "${title.trim() ? title.trim() : "untitled"}" with ${clips.length} ${clips.length === 1 ? "clip" : "clips"}:`,
    ...clips.flatMap((clip, index) => [
      "",
      `Clip ${index + 1}: ${streamerName(clip.channelName)}.`,
      clip.reviewTitle ? `Rated title: ${clip.reviewTitle}` : "",
      clip.reviewReason ? `Why it was clipped: ${clip.reviewReason}` : "",
      clip.chat.length ? `Chat during it: ${clip.chat.slice(0, 40).join(" | ")}` : "",
    ]),
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")

// A line a voice can read: one line, no emojis, hashtags, links, quotes or bracketed directions, cut to the word limit at a word.
export const speakable = (text: string) => {
  const words = text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ")
    .replace(/https?:\/\/\S+|#\S+|@/g, " ")
    .replace(/[^\p{L}\p{N}\s.,!?'’-]/gu, " ")
    .replace(/^['’]+|['’]+$/g, "")
    .split(/\s+/)
    .filter(Boolean)
  const kept = words.slice(0, MAX_LINE_WORDS).join(" ")
  return words.length > MAX_LINE_WORDS ? kept.replace(/[,\s-]+$/, "") : kept
}

export const finishVoiceover = (answer: VoiceoverLines): VoiceoverLines => ({
  intro: speakable(answer.intro),
  outro: speakable(answer.outro),
})

const INTROS = [
  (name: string) => `Watch ${name}'s chat the second this happens.`,
  (name: string) => `${name} was not ready for this one.`,
  (name: string) => `Nobody in ${name}'s chat saw this coming.`,
]

const OUTROS = [
  "Chat completely lost it.",
  "Chat is still recovering.",
  "Yeah, chat went crazy for that.",
]

// A small, stable number from the clips, so the same Short always gets the same lines and different Shorts get different ones.
const pick = (seed: string, count: number) =>
  [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7) % count

// Without Claude: a hook and a closing line built from who is in the Short. Plain, but they never claim more than the clips show.
export const basicVoiceover = (clips: CopyClip[], seed: string): VoiceoverLines => {
  const names = [...new Set(clips.map((clip) => streamerName(clip.channelName)))]
  if (clips.length > 1) {
    return {
      intro: `${clips.length} moments that broke chat.`,
      outro: "Which one was the best?",
    }
  }
  const index = pick(seed, INTROS.length)
  return {
    intro: INTROS[index]!(names[0] ?? "This streamer"),
    outro: OUTROS[index]!,
  }
}
