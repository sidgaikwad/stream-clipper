import { streamerName, type CopyClip } from "@/lib/publish-copy"
import { isCountdown, type ShortTemplate } from "@/lib/shorts"

// The lines an AI voice reads over a Short: a hook over the start, on a countdown a line as each place starts, and a line to close on after the moment.
export type VoiceoverLines = {
  intro: string
  outro: string
  // One per place but the last, first place first: the last place plays first and opens on the hook. Empty for a one-clip Short.
  places: string[]
}

// What Claude answers with: each place's line carries its number, so the order cannot get mixed up.
export type VoiceoverAnswer = {
  intro: string
  outro: string
  places?: { line: string; place: number }[]
}

// About three seconds of speech at the voice's pace, so the hook is over before the moment and the closing line fits after it.
export const MAX_LINE_WORDS = 10
// A place's line opens a part only a few seconds long, so it stays shorter.
export const MAX_PLACE_WORDS = 8

// How many places get a line of their own: every place of a countdown but the one played first, which opens on the hook.
export const placeLineCount = (template: ShortTemplate, clipCount: number) =>
  isCountdown(template) && clipCount > 1 ? clipCount - 1 : 0

export const voiceoverSchema = (placeCount: number) => ({
  properties: {
    intro: { type: "string" },
    outro: { type: "string" },
    ...(placeCount
      ? {
          places: {
            items: {
              properties: {
                line: { type: "string" },
                place: { maximum: placeCount, minimum: 1, type: "integer" },
              },
              required: ["line", "place"],
              type: "object",
            },
            type: "array",
          },
        }
      : {}),
  },
  required: placeCount ? ["intro", "outro", "places"] : ["intro", "outro"],
  type: "object",
})

export const voiceoverPrompt = (title: string, template: ShortTemplate, clips: CopyClip[]) => {
  const placeCount = placeLineCount(template, clips.length)
  const last = clips.length
  return [
    "You write the voiceover for a YouTube Short made from livestream clips. An AI voice reads it, and the clip's own sound ducks under it.",
    `Write in casual spoken English the way a clips channel narrator talks. The intro and outro are each at most ${MAX_LINE_WORDS} words.`,
    "intro: a hook read over the first seconds, before the moment happens. Make a scroller stay: tease what is coming without giving it away.",
    ...(placeCount
      ? [
          `The Short is a countdown: it plays #${last} first and counts up to #1, so the intro is read over #${last}.`,
          `places: a line for each of #${placeCount} down to #1, read as that place starts, at most ${MAX_PLACE_WORDS} words each, with its place number. Say the place the way a narrator would ("Number two", "And number one") and tease that clip without giving it away, so the viewer stays for the next one.`,
        ]
      : []),
    "outro: a short reaction read over the last seconds, after the moment, or an empty string if the clip says it all.",
    "Never invent what happened: work only from the notes and the chat below. No emojis, hashtags, quotes or stage directions, and nothing a voice cannot read aloud.",
    "",
    `The Short is a "${template}" titled "${title.trim() ? title.trim() : "untitled"}" with ${clips.length} ${clips.length === 1 ? "clip" : "clips"}${placeCount ? ", first place first" : ""}:`,
    ...clips.flatMap((clip, index) => [
      "",
      `${placeCount ? `#${index + 1}` : `Clip ${index + 1}`}: ${streamerName(clip.channelName)}.`,
      clip.reviewTitle ? `Rated title: ${clip.reviewTitle}` : "",
      clip.reviewReason ? `Why it was clipped: ${clip.reviewReason}` : "",
      clip.chat.length ? `Chat during it: ${clip.chat.slice(0, 40).join(" | ")}` : "",
    ]),
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
}

// What a voice can read of a line: one line, no emojis, hashtags, links, quotes or bracketed directions, cut to the word limit at a word.
const readable = (text: string, limit: number) => {
  const words = text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ")
    .replace(/https?:\/\/\S+|#\S+|@/g, " ")
    .replace(/[^\p{L}\p{N}\s.,!?'’-]/gu, " ")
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

// Claude's answer made readable; a place it left out or left empty gets its plain line from `basicPlaces`, so every place has one.
export const finishVoiceover = (
  answer: VoiceoverAnswer,
  basicPlaces: string[],
): VoiceoverLines => ({
  intro: speakable(answer.intro),
  outro: speakable(answer.outro),
  places: basicPlaces.map((basic, index) => {
    const written = answer.places?.find((entry) => entry.place === index + 1)?.line ?? ""
    return speakablePlace(written) || basic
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

// Spelled out, so the voice says a place the way a narrator would.
const PLACE_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]

// A small, stable number from the clips, so the same Short always gets the same lines and different Shorts get different ones.
const pick = (seed: string, count: number) =>
  [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7) % count

// Without Claude: a hook, a line naming each place and its streamer, and a closing line, built from who is in the Short. Plain, but they never claim more than the clips show.
export const basicVoiceover = (clips: CopyClip[], seed: string, placeCount = 0): VoiceoverLines => {
  const names = [...new Set(clips.map((clip) => streamerName(clip.channelName)))]
  const places = clips.slice(0, placeCount).map((clip, index) => {
    const place = PLACE_WORDS[index] ?? String(index + 1)
    const name = streamerName(clip.channelName)
    return speakablePlace(index === 0 ? `And number one, ${name}.` : `Number ${place}, ${name}.`)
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
