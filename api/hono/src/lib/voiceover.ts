import { languageRule, spokenLanguage } from "@packages/clipper"

import {
  clipNotes,
  isNonAnswer,
  NO_META_RULE,
  streamerName,
  type CopyClip,
} from "@/lib/publish-copy"
import { isCountdown, type ShortTemplate } from "@/lib/shorts"

// The lines an AI voice reads over a Short: a hook over the start, on a countdown or a story a line as each clip starts, on a versus a line for each side, and a line to close on after the moment.
export type VoiceoverLines = {
  intro: string
  outro: string
  // One per voiced clip in the order the clips are given: on a countdown or a story every clip but the one played first, which opens on the hook (a countdown's last place, a story's first part); on a versus the top side then the bottom. Empty for a one-clip Short.
  places: string[]
}

// What Claude answers with: each clip's line carries the clip's number, so the order cannot get mixed up.
export type VoiceoverAnswer = {
  intro: string
  outro: string
  places?: { line: string; place: number }[]
}

// About three seconds of speech at the voice's pace, so the hook is over before the moment and the closing line fits after it.
export const MAX_LINE_WORDS = 10
// A clip's line opens a part only a few seconds long, so it stays shorter.
export const MAX_PLACE_WORDS = 8

// The clips that get a line of their own, numbered from 1 in the order they are given: every clip of a countdown or a story but the one played first, which opens on the hook, and both sides of a versus. A countdown plays its last place first, a story its first part.
export const voicedClips = (template: ShortTemplate, clipCount: number): number[] => {
  if (clipCount < 2) return []
  if (template === "versus") return clipCount === 2 ? [1, 2] : []
  if (isCountdown(template)) return Array.from({ length: clipCount - 1 }, (_, index) => index + 1)
  if (template === "story") return Array.from({ length: clipCount - 1 }, (_, index) => index + 2)
  return []
}

export const voiceoverSchema = (numbers: number[]) => ({
  properties: {
    intro: { type: "string" },
    outro: { type: "string" },
    ...(numbers.length
      ? {
          places: {
            items: {
              properties: {
                line: { type: "string" },
                place: { enum: numbers, type: "integer" },
              },
              required: ["line", "place"],
              type: "object",
            },
            type: "array",
          },
        }
      : {}),
  },
  required: numbers.length ? ["intro", "outro", "places"] : ["intro", "outro"],
  type: "object",
})

export const voiceoverPrompt = (title: string, template: ShortTemplate, clips: CopyClip[]) => {
  const countdown = isCountdown(template) && clips.length > 1
  const story = template === "story" && clips.length > 1
  const versus = template === "versus" && clips.length === 2
  const last = clips.length
  const language = spokenLanguage(clips.find((clip) => clip.language)?.language)
  const rule = languageRule(language, "every line")
  // Said first and last: said once, haiku answered in English anyway.
  return [
    ...(rule ? [rule, ""] : []),
    "You write the voiceover for a YouTube Short made from livestream clips. An AI voice reads it, and the clip's own sound ducks under it.",
    `Write ${language === "en" ? "in casual spoken English" : "casual spoken lines"} the way a clips channel narrator talks. The intro and outro are each at most ${MAX_LINE_WORDS} words.`,
    "intro: a hook read over the first seconds, before the moment happens. Make a scroller stay: tease what is coming without giving it away.",
    ...(countdown
      ? [
          `The Short is a countdown: it plays #${last} first and counts up to #1, so the intro is read over #${last}.`,
          `places: a line for each of #${last - 1} down to #1, read as that place starts, at most ${MAX_PLACE_WORDS} words each, with its place number. Say the place the way a narrator would ("Number two", "And number one") and tease that clip without giving it away, so the viewer stays for the next one.`,
        ]
      : []),
    ...(story
      ? [
          "The Short is a story: its clips play back to back in the order given, so the intro is read over clip 1.",
          `places: a line for each of clips 2 to ${last}, read as that clip starts, at most ${MAX_PLACE_WORDS} words each, with the clip's number as place. Carry the story on ("Then it gets worse", "And then") and tease what that clip shows without giving it away, so the viewer stays for the next part.`,
        ]
      : []),
    ...(versus
      ? [
          "The Short is a versus: two streamers react to the same moment at once, one above the other, and the intro is read before the moment.",
          `places: two lines read one after the other once both have reacted, at most ${MAX_PLACE_WORDS} words each: place 1 about the top streamer's reaction, place 2 about the bottom's, each naming its streamer.`,
        ]
      : []),
    "outro: a short reaction read over the last seconds, after the moment, or an empty string if the clip says it all.",
    "Never invent what happened: work only from what is given about the clips below. No emojis, hashtags, quotes or stage directions, and nothing a voice cannot read aloud.",
    NO_META_RULE,
    "",
    `The Short is a "${template}" titled "${title.trim() ? title.trim() : "untitled"}" with ${clips.length} ${clips.length === 1 ? "clip" : "clips"}${countdown ? ", first place first" : story ? ", in the order they play" : versus ? ", the top first" : ""}:`,
    ...clips.flatMap((clip, index) => [
      "",
      `${countdown ? `#${index + 1}` : versus ? (index === 0 ? "Top" : "Bottom") : `Clip ${index + 1}`}: ${streamerName(clip.channelName)}.`,
      ...clipNotes(clip),
    ]),
    ...(rule ? ["", rule] : []),
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
}

// What a voice can read of a line: one line, no emojis, hashtags, links, quotes or bracketed directions, cut to the word limit at a word.
const readable = (text: string, limit: number) => {
  const words = text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ")
    .replace(/https?:\/\/\S+|#\S+|@/g, " ")
    .replace(/[^\p{L}\p{M}\p{N}\s.,!?'’-]/gu, " ")
    .replace(/^['’]+|['’]+$/g, "")
    .split(/\s+/)
    .filter(Boolean)
  const kept = words.slice(0, limit).join(" ")
  return words.length > limit ? kept.replace(/[,\s-]+$/, "") : kept
}

// A hook or closing line a voice can read. One argument only, so it is safe to pass to map.
export const speakable = (text: string) => readable(text, MAX_LINE_WORDS)

// A place's line a voice can read, held to the shorter place limit.
export const speakablePlace = (text: string) => readable(text, MAX_PLACE_WORDS)

// A line Claude wrote about the prompt instead of for the viewer is no line at all.
const usable = (line: string) => (isNonAnswer(line) ? "" : line)

// Claude's answer made readable, each clip's line found by its number in `numbers`; a clip it left out or left empty gets its plain line from `basicPlaces`, so every voiced clip has one. A line about missing notes or details is dropped.
export const finishVoiceover = (
  answer: VoiceoverAnswer,
  basicPlaces: string[],
  numbers: number[],
): VoiceoverLines => ({
  intro: speakable(usable(answer.intro)),
  outro: speakable(usable(answer.outro)),
  places: numbers.map((number, index) => {
    const written = answer.places?.find((entry) => entry.place === number)?.line ?? ""
    return speakablePlace(usable(written)) || (basicPlaces[index] ?? "")
  }),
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

// Spelled out, so the voice says a number the way a narrator would.
const PLACE_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]

// A small, stable number from the clips, so the same Short always gets the same lines and different Shorts get different ones.
const pick = (seed: string, count: number) =>
  [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7) % count

// Without Claude: a hook, a line naming each countdown place and its streamer, each story part or each versus side, and a closing line, built from who is in the Short. Plain, but they never claim more than the clips show. Without a template, a Short of several clips is read as a countdown with no line per place.
export const basicVoiceover = (
  clips: CopyClip[],
  seed: string,
  template?: ShortTemplate,
): VoiceoverLines => {
  const names = [...new Set(clips.map((clip) => streamerName(clip.channelName)))]
  const numbers = template ? voicedClips(template, clips.length) : []
  if (template === "story" && clips.length > 1) {
    return {
      intro: `Watch how this ${names[0] ?? "stream"} stream unfolds.`,
      outro: "Chat could not believe it.",
      places: numbers.map((number) =>
        number === clips.length
          ? "And the last part."
          : `Part ${PLACE_WORDS[number - 1] ?? String(number)}.`,
      ),
    }
  }
  if (template === "versus" && numbers.length) {
    const [top, bottom] = clips.map((clip) => streamerName(clip.channelName))
    return {
      intro: speakable(`${top} and ${bottom} saw the same moment.`),
      outro: "Who took it better?",
      places: [
        speakablePlace(`Here is how ${top} took it.`),
        speakablePlace(`And here is ${bottom}.`),
      ],
    }
  }
  const places = numbers.map((number) => {
    const name = streamerName(clips[number - 1]?.channelName ?? "")
    const place = PLACE_WORDS[number - 1] ?? String(number)
    return speakablePlace(number === 1 ? `And number one, ${name}.` : `Number ${place}, ${name}.`)
  })
  if (clips.length > 1) {
    return {
      intro: `${clips.length} moments that broke chat.`,
      outro: "Which one was the best?",
      places,
    }
  }
  const index = pick(seed, INTROS.length)
  return {
    intro: INTROS[index]!(names[0] ?? "This streamer"),
    outro: OUTROS[index]!,
    places,
  }
}
