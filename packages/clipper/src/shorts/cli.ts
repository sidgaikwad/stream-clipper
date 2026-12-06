import { dirname, join, resolve } from "node:path"
import { parseArgs } from "node:util"

import type { ClipMeta } from "@/output"
import { stamp } from "@/output"
import { clampBox } from "@/shorts/layout"
import {
  renderFacecam,
  renderFull,
  renderSmart,
  renderSplit,
  renderStory,
  renderTop,
  renderVersus,
  type Edits,
} from "@/shorts/render"
import { makeThumbnails, THUMBNAIL_LAYOUTS } from "@/shorts/thumbnail"
import { claudeChooser } from "@/shorts/thumbnail-ai"
import { DEFAULT_VOICE, isVoice, VOICES } from "@/shorts/voice"

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    background: { type: "string" },
    caption: { multiple: true, type: "string" },
    captions: { type: "boolean" },
    claude: { type: "boolean" },
    "cold-open": { type: "boolean" },
    cuts: { type: "boolean" },
    end: { type: "string" },
    facecam: { type: "string" },
    hook: { type: "string" },
    labels: { type: "string" },
    language: { type: "string" },
    models: { type: "string" },
    out: { type: "string" },
    outro: { type: "string" },
    place: { multiple: true, type: "string" },
    seconds: { type: "string" },
    start: { type: "string" },
    subtitle: { type: "string" },
    title: { type: "string" },
    voice: { type: "string" },
    voiceover: { type: "string" },
  },
})

const usage = `Usage: bun run short <template> <clip...> [options]

Templates (every Short is 1080x1920):
  top     a countdown: give the clips first place first, it plays them from last place up to first,
          with the list on the right, under the clip, filling in as it goes
  float   the same countdown with the clip filling the frame and the list floating over it in white
  ranked  the same countdown on a facecam stack: a panel over a blurred copy of the clip, the
          streamer's camera cut out on top and their gameplay under it, the list down its left edge
  story   2 to 4 clips from one stream played back to back in the order given, each filling the
          frame, with a title on top: the setup, the build-up, then the payoff
  full    one clip played whole, with a title above it
  smart   one clip filling the frame, the crop following the streamer's face (YuNet, run locally
          through uv), for just chatting and IRL
  split   one clip on the top half over background footage (gameplay) on the bottom half
  versus  two clips of the same moment from two streamers, one over the other, lined up so both
          moments land together, with both their sounds and each one's name
  facecam one clip as a stack: the streamer's camera cut out and filling the top, the gameplay
          filling the rest

Thumbnails: bun run short thumbnail <clip> [--title <text>] [--out <dir>] [--claude]
  three 1080x1920 JPEG thumbnails from frames around the clip's moment, one per layout
  (${THUMBNAIL_LAYOUTS.join(", ")}), saved to ./shorts/ by default. With --claude, Claude looks at
  the frames, picks the best reactions and writes the words (the claude CLI must be signed in);
  otherwise the loudest, sharpest frames are used, with a title of up to 4 words or stock lines

Options:
  --title <text>        the title drawn on the Short (default: built from the clips)
  --labels <a,b,c>      top, float and ranked: the name on each list row, first place first; versus: the
                        name on each side, top first (default: each clip's streamer)
  --seconds <n>         top, float, ranked and story: seconds shown per clip (default: 8); versus: how
                        long it runs (default: 12); full, smart, split and facecam: how long the
                        Short runs, cold open included, cut from around the moment (default: the
                        whole clip, or about 15 with --cuts)
  --start <n>           seconds into each clip to start from (default: a moment before its moment
                        on a countdown, story or versus, the clip's start on a one-clip template)
  --end <n>             with --start, seconds into each clip to end at: that exact stretch plays,
                        whatever --seconds says; on a one-clip template fast cuts and the cold open
                        work inside it
  --subtitle <text>     full only: a tag under the clip (default: the clip's streamer)
  --background <file>   split only: the footage for the bottom half; it loops and plays silent
  --facecam <x,y,w,h>   facecam: where the camera is, as fractions of the frame from its top
                        left corner (0.72,0.6,0.26,0.36 is a box in the lower right); ranked: the
                        same box for every clip, or left out to fill the panel with each clip
  --caption <text>      ranked only: a few words drawn where the camera meets the gameplay, given
                        once per clip in the order the clips are given
  --out <file>          where to save (default: ./shorts/<template>-<time>.mp4)

Edits (each is off unless given):
  --cuts                full and split: cut the clip down to its moment, drop the dead air,
                        and punch in on the peak; facecam and smart: the same without the punch in;
                        story: drop the dead air from each part and punch in on the payoff
  --cold-open           one-clip templates: play the moment first, rewind, then play the build-up
  --voiceover <text>    a hook read over the start of the Short with an AI voice (Kokoro, run
                        locally through uv); the clip's own sound ducks under it
  --place <text>        top, float, ranked and story: a line read as a clip starts, given once per clip in
                        the order the clips are given, for every clip but the one played first
                        (a countdown's last place, a story's first part), which opens on --voiceover;
                        versus: the top side's line, then the bottom's, read once the reactions land
  --outro <text>        a line read at the end, after the moment
  --voice <id>          the voice: ${VOICES.map((voice) => voice.id).join(", ")} (default: ${DEFAULT_VOICE})
  --hook <text>         big text over the first two seconds, a few words that make a scroller stay
  --captions            burn in word-by-word captions of what is heard (Whisper, run locally)
  --language <code>     what the Short is in: hi-Latn (Hinglish), es, fr, de and so on; captions are
                        heard in it (Hindi spelled as Hinglish), and the voice speaks it when it can
                        (Hinglish, Hindi, Spanish, French, Italian, Portuguese); left out, the spoken
                        language is found and the voice is English
  --models <dir>        where the voice, caption and face models are kept, downloaded once
                        (default: ./models)`

const fail = (message: string): never => {
  console.log(`${message}\n\n${usage}`)
  process.exit(1)
}

const cwd = process.env.INIT_CWD ?? process.cwd()
const [template, ...inputs] = positionals
const clips = inputs.map((input) => resolve(cwd, input))
if (
  !template ||
  ![
    "facecam",
    "float",
    "full",
    "ranked",
    "smart",
    "split",
    "story",
    "thumbnail",
    "top",
    "versus",
  ].includes(template)
) {
  fail("pick a template")
}
if (!clips.length) fail("no clip given")

if (template === "thumbnail") {
  const name = `thumbnail-${stamp(Date.now())}`
  const folder = resolve(cwd, values.out ?? "shorts")
  const title = values.title ?? ""
  const made = await makeThumbnails({
    choose: values.claude ? claudeChooser({ clip: clips[0]!, title }) : undefined,
    clip: clips[0]!,
    log: (message) => console.log(`[short] ${message}`),
    outputs: THUMBNAIL_LAYOUTS.map((_, index) => join(folder, `${name}-${index + 1}.jpg`)),
    title,
  })
  if (made.error)
    console.log(`[short] Claude could not pick, so the loudest frames were used: ${made.error}`)
  for (const thumbnail of made.thumbnails) {
    console.log(`[short] saved ${thumbnail.file} (${thumbnail.layout}: ${thumbnail.text})`)
  }
  process.exit(0)
}

// The streamer a clip came from, read from the meta.json the clipper saves beside it.
const streamerOf = async (clip: string) => {
  const meta = Bun.file(join(dirname(clip), "meta.json"))
  if (!(await meta.exists())) return "clip"
  return ((await meta.json()) as ClipMeta).channel.replace(/^@/, "")
}

// The stretch picked with --start and --end, in ms.
const startMs = values.start === undefined ? undefined : Number(values.start) * 1000
const endMs = values.end === undefined ? undefined : Number(values.end) * 1000
// A one-clip Short's length, from --seconds.
const lengthMs = values.seconds === undefined ? undefined : Number(values.seconds) * 1000
const output = resolve(cwd, values.out ?? join("shorts", `${template}-${stamp(Date.now())}.mp4`))
const log = (message: string) => console.log(`[short] ${message}`)
if (values.voice !== undefined && !isVoice(values.voice)) fail(`no voice called ${values.voice}`)
const edits: Edits = {
  captions: values.captions,
  coldOpen: values["cold-open"],
  cuts: values.cuts,
  hookText: values.hook,
  language: values.language,
  modelsDir: resolve(cwd, values.models ?? "models"),
  voiceover:
    values.voiceover || values.outro || values.place?.length
      ? {
          intro: values.voiceover ?? "",
          outro: values.outro,
          places: values.place,
          voice: isVoice(values.voice) ? values.voice : undefined,
        }
      : undefined,
}

// The camera box from --facecam, or undefined when it was left out.
const facecamBox = () => {
  if (values.facecam === undefined) return undefined
  const [x, y, width, height] = values.facecam.split(",").map(Number)
  if ([x, y, width, height].some((value) => value === undefined || !Number.isFinite(value))) {
    fail("--facecam takes <x,y,w,h>")
  }
  return clampBox({ height: height!, width: width!, x: x!, y: y! })
}

if (template === "top" || template === "float" || template === "ranked") {
  const named = values.labels ? values.labels.split(",").map((label) => label.trim()) : []
  const facecam = template === "ranked" ? facecamBox() : undefined
  const entries = await Promise.all(
    clips.map(async (file, index) => ({
      caption: template === "ranked" ? values.caption?.[index] : undefined,
      endMs,
      facecam,
      file,
      label: named[index] ? named[index] : await streamerOf(file),
      startMs,
    })),
  )
  await renderTop({
    edits,
    entries,
    log,
    output,
    secondsPerEntry: values.seconds === undefined ? undefined : Number(values.seconds),
    style: template === "float" ? "floating" : template === "ranked" ? "stack" : "below",
    title: values.title ?? `Top ${entries.length} moments`,
  })
} else if (template === "story") {
  if (clips.length < 2 || clips.length > 4) fail("a story takes 2 to 4 clips")
  await renderStory({
    edits,
    log,
    output,
    parts: clips.map((file) => ({
      file,
      endMs,
      startMs,
    })),
    secondsPerPart: values.seconds === undefined ? undefined : Number(values.seconds),
    title: values.title ?? "Wait for the ending",
  })
} else if (template === "facecam") {
  const facecam = facecamBox()
  if (!facecam) fail("facecam needs --facecam <x,y,w,h>")
  await renderFacecam({
    clip: clips[0]!,
    edits,
    facecam: facecam!,
    endMs,
    lengthMs,
    log,
    output,
    startMs,
    title: values.title,
  })
} else if (template === "versus") {
  if (clips.length !== 2) fail("a versus takes exactly 2 clips")
  const named = values.labels ? values.labels.split(",").map((label) => label.trim()) : []
  const sides = await Promise.all(
    clips.map(async (file, index) => ({
      file,
      label: named[index] ? named[index] : await streamerOf(file),
      endMs,
      startMs,
    })),
  )
  await renderVersus({
    edits: { ...edits, cuts: false },
    log,
    output,
    secondsLong: values.seconds === undefined ? undefined : Number(values.seconds),
    sides: [sides[0]!, sides[1]!],
    title: values.title,
  })
} else if (template === "smart") {
  await renderSmart({
    clip: clips[0]!,
    edits,
    endMs,
    lengthMs,
    log,
    modelsDir: edits.modelsDir!,
    output,
    startMs,
    title: values.title ?? `${await streamerOf(clips[0]!)} goes off`,
  })
} else if (template === "full") {
  const streamer = await streamerOf(clips[0]!)
  await renderFull({
    clip: clips[0]!,
    edits,
    endMs,
    lengthMs,
    log,
    output,
    startMs,
    subtitle: values.subtitle ?? streamer,
    title: values.title ?? `${streamer} goes off`,
  })
} else {
  if (!values.background) fail("split needs --background <file>")
  await renderSplit({
    background: resolve(cwd, values.background!),
    clip: clips[0]!,
    edits,
    endMs,
    lengthMs,
    log,
    output,
    startMs,
    title: values.title,
  })
}

log(`saved ${output}`)
