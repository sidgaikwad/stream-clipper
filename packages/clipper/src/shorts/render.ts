import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { voiceFor } from "@/languages"
import { measureLoudness, type LoudnessSample } from "@/loudness"
import type { ClipMeta } from "@/output"
import {
  captionStates,
  devanagariWords,
  groupWords,
  imageList,
  latinWords,
  respell,
  romanizes,
  romanizeWords,
  transcribeSpeech,
  type Word,
  whisperLanguage,
} from "@/shorts/captions"
import { coldOpenLengthMs, planColdOpen } from "@/shorts/cold-open"
import {
  cutsLength,
  findPeak,
  momentAnchor,
  planCuts,
  planCutsToLength,
  planLength,
  planPart,
  type Span,
} from "@/shorts/cuts"
import { defaultFollowOptions, findFaces, followFace } from "@/shorts/faces"
import {
  coldOpenArgs,
  concatArgs,
  concatList,
  coverArgs,
  editArgs,
  facecamArgs,
  finishArgs,
  framedArgs,
  mixArgs,
  rankedArgs,
  smartArgs,
  splitArgs,
  versusArgs,
} from "@/shorts/graph"
import {
  CAPTION_TOP,
  captionOverlay,
  clampBox,
  facecamOverlay,
  floatingOverlay,
  type FrameBox,
  fullLayout,
  fullOverlay,
  HOOK_TOP,
  hookOverlay,
  rankedOverlay,
  splitOverlay,
  storyOverlay,
  titleOverlay,
  TOP_CLIP_Y,
  topOverlay,
  versusOverlay,
} from "@/shorts/layout"
import { run } from "@/shorts/run"
import { loadFont } from "@/shorts/text"
import { DEFAULT_VOICE, devanagari, speak, type VoiceId } from "@/shorts/voice"

// What makes a Short more than a template: each is off unless asked for.
export type Edits = {
  // What the captions are written in, when it is not the Short's own language: Hinglish captions over a Hindi voiceover, say.
  captionLanguage?: string
  // Captions burned in word by word, of whatever is heard in the finished Short.
  captions?: boolean
  // The moment played first, then a quick rewind and the build-up from the start. Single-clip templates only.
  coldOpen?: boolean
  // The clip cut down to its moment, its dead air dropped and its peak punched in on. Not on a countdown or a versus; a story keeps each part's stretch and cuts the dead air out of it.
  cuts?: boolean
  // Big text over the first seconds, a few words that make a scroller stay.
  hookText?: string
  // What the Short is written in, a BCP 47 code (hi-Latn is Hinglish); captions are heard in its spoken language and, for Hinglish, spelled in Roman letters. Left out, the spoken language is found, and Hindi is spelled as Hinglish.
  language?: string
  // Where the voice and caption models are kept; they are downloaded there the first time.
  modelsDir?: string
  // Narration read by an AI voice, with the clip's own sound ducked under it: a hook over the start, on a countdown or a story a line as each clip starts, on a versus a line for each side, and, optionally, a line to close on.
  voiceover?: Voiceover
}

export type Voiceover = {
  intro: string
  // What the voice speaks, when it is not the Short's own language; a language Kokoro cannot speak is read in English.
  language?: string
  outro?: string
  // Countdowns, stories and versus only, in the order the clips are given. On a countdown or a story a line read as each clip starts, leaving out the clip played first, which opens on the intro: a countdown's last place, a story's first part. On a versus the top side's then the bottom side's, read one after the other once the reactions have landed.
  places?: string[]
  voice?: VoiceId
}

export type TopEntry = {
  // The stack only: a few words drawn where the camera meets the gameplay while it plays.
  caption?: string
  // Where its part ends; with startMs, that exact stretch plays, whatever the length asked for.
  endMs?: number
  // The stack only: where the streamer's camera sits in the clip; left out, the clip fills the panel.
  facecam?: FrameBox
  file: string
  label: string
  // Where in the clip its part starts; left out, it starts a moment before the clip's peak.
  startMs?: number
}

export type TopOptions = {
  edits?: Edits
  // First place first. The Short plays them from last place up to first.
  entries: TopEntry[]
  log?: (message: string) => void
  output: string
  secondsPerEntry?: number
  signal?: AbortSignal
  // "below" keeps the whole clip and lists the places under it; "floating" fills the frame with the clip and floats the list over it; "stack" puts each streamer's camera over their gameplay in a panel and floats the list down its left edge.
  style?: "below" | "floating" | "stack"
  title: string
}

export type FullOptions = {
  clip: string
  edits?: Edits
  // The stretch of the clip picked by hand, from startMs to endMs; with either set, lengthMs is ignored and fast cuts and the cold open work inside it.
  endMs?: number
  // How long the Short runs, cold open included, cut from around the moment; left out, the whole clip plays, or about 15 seconds of it with fast cuts. Never longer than the clip.
  lengthMs?: number
  log?: (message: string) => void
  output: string
  signal?: AbortSignal
  // Where the stretch picked by hand starts; the clip's start when only endMs is set.
  startMs?: number
  subtitle?: string
  title: string
}

export type SplitRenderOptions = {
  background: string
  clip: string
  edits?: Edits
  // The stretch of the clip picked by hand, from startMs to endMs; with either set, lengthMs is ignored and fast cuts and the cold open work inside it.
  endMs?: number
  // How long the Short runs, cold open included, cut from around the moment; left out, the whole clip plays, or about 15 seconds of it with fast cuts. Never longer than the clip.
  lengthMs?: number
  log?: (message: string) => void
  output: string
  signal?: AbortSignal
  // Where the stretch picked by hand starts; the clip's start when only endMs is set.
  startMs?: number
  title?: string
}

export type FacecamRenderOptions = {
  clip: string
  edits?: Edits
  // The stretch of the clip picked by hand, from startMs to endMs; with either set, lengthMs is ignored and fast cuts and the cold open work inside it.
  endMs?: number
  // Where the streamer's camera sits in the clip.
  facecam: FrameBox
  // How long the Short runs, cold open included, cut from around the moment; left out, the whole clip plays, or about 15 seconds of it with fast cuts. Never longer than the clip.
  lengthMs?: number
  log?: (message: string) => void
  output: string
  signal?: AbortSignal
  // Where the stretch picked by hand starts; the clip's start when only endMs is set.
  startMs?: number
  title?: string
}

export type SmartRenderOptions = {
  clip: string
  edits?: Edits
  // The stretch of the clip picked by hand, from startMs to endMs; with either set, lengthMs is ignored and fast cuts and the cold open work inside it.
  endMs?: number
  // How long the Short runs, cold open included, cut from around the moment; left out, the whole clip plays, or about 15 seconds of it with fast cuts. Never longer than the clip.
  lengthMs?: number
  log?: (message: string) => void
  // Where the face model is kept; it is downloaded there the first time.
  modelsDir: string
  output: string
  signal?: AbortSignal
  // Where the stretch picked by hand starts; the clip's start when only endMs is set.
  startMs?: number
  title: string
}

export type VersusSide = {
  // Where its part ends; with startMs, that exact stretch plays, whatever the length asked for.
  endMs?: number
  file: string
  // The name drawn against the seam.
  label: string
  // Where in the clip its side starts; a moment before its peak when not given, so both moments land together.
  startMs?: number
}

export type VersusRenderOptions = {
  edits?: Edits
  log?: (message: string) => void
  output: string
  secondsLong?: number
  signal?: AbortSignal
  // Who is on top, then who is under them.
  sides: [VersusSide, VersusSide]
  title?: string
}

export type StoryPart = {
  // Where its part ends; with startMs, that exact stretch plays, whatever the length asked for.
  endMs?: number
  file: string
  // Where in the clip its part starts; a moment before its peak when not given, like a countdown place.
  startMs?: number
}

export type StoryOptions = {
  edits?: Edits
  log?: (message: string) => void
  output: string
  // In the order they play: the setup first, the payoff last.
  parts: StoryPart[]
  secondsPerPart?: number
  signal?: AbortSignal
  title: string
}

const ffmpeg = (args: string[], signal?: AbortSignal) =>
  run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", ...args], { signal })

export const probeDurationMs = async (file: string) => {
  const proc = Bun.spawn(
    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { stderr: "ignore", stdout: "pipe" },
  )
  const seconds = Number((await new Response(proc.stdout).text()).trim())
  if ((await proc.exited) !== 0 || !Number.isFinite(seconds)) {
    throw new Error(`could not read the length of ${file}`)
  }
  return seconds * 1000
}

const probeSize = async (file: string) => {
  const output = await run([
    "ffprobe",
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0",
    file,
  ])
  const [width, height] = output.trim().split(",").map(Number)
  if (!width || !height) throw new Error(`could not read the size of ${file}`)
  return { height, width }
}

// Loaded by name at run time so a bundler never follows it: sharp is a native module, and only a machine that renders needs it.
const rasterize = async (svg: string, file: string) => {
  const name = "sharp"
  const { default: sharp } = (await import(name)) as typeof import("sharp")
  await sharp(Buffer.from(svg)).png().toFile(file)
}

const withWork = async <T>(output: string, run: (work: string) => Promise<T>) => {
  await mkdir(dirname(output), { recursive: true })
  const work = await mkdtemp(join(tmpdir(), "short-"))
  try {
    return await run(work)
  } catch (error) {
    // A render that failed or was canceled may have left half a file where the Short was to go.
    await rm(output, { force: true })
    throw error
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}

// Loudness is read in half seconds to find gaps worth cutting.
const GAP_WINDOW_MS = 500

// A clip's moment: the loudest second around when chat took off, read from the notes saved beside it and the clip's loudness.
export const findMoment = async (clip: string) => {
  const durationMs = await probeDurationMs(clip)
  const loudness = await measureLoudness(clip, 0, GAP_WINDOW_MS)
  const notes = Bun.file(join(dirname(clip), "meta.json"))
  const meta = (await notes.exists())
    ? ((await notes.json().catch(() => null)) as ClipMeta | null)
    : null
  const { anchorMs, search } = momentAnchor(meta, durationMs)
  return { durationMs, loudness, peakMs: findPeak(loudness, anchorMs, durationMs, search) }
}

// The edit of a clip, cut around its moment.
export const planClip = async (clip: string) => {
  const { durationMs, loudness, peakMs } = await findMoment(clip)
  return planCuts(durationMs, loudness, peakMs)
}

// A countdown place opens this long before its moment: enough of the play leading up to it to follow, a clutch or a setup line, with the moment and the reaction filling the rest.
export const ENTRY_LEAD_MS = 4_000

// Where a countdown place starts in its clip when none was picked: a moment before the peak, moved earlier when the clip ends too soon to fill the place.
export const entryStartMs = (peakMs: number, lengthMs: number, durationMs: number) =>
  Math.max(0, Math.min(peakMs - ENTRY_LEAD_MS, lengthMs - durationMs))

// A stretch picked by hand runs at least this long.
export const MIN_PICK_MS = 1_000

// A stretch picked by hand from startMs to endMs, kept inside a clip `lengthMs` long and at least MIN_PICK_MS long where the clip allows.
export const pickedSpan = (lengthMs: number, startMs: number, endMs: number): Span => {
  const start = Math.max(0, Math.min(startMs, lengthMs - MIN_PICK_MS))
  return { endMs: Math.min(lengthMs, Math.max(endMs, start + MIN_PICK_MS)), startMs: start }
}

// Where the moment falls in a stretch picked by hand, counted from its start: the clip's own peak when the stretch holds it, else the stretch's loudest sample.
export const peakIn = (loudness: LoudnessSample[], peakMs: number, span: Span) => {
  if (peakMs >= span.startMs && peakMs < span.endMs) return peakMs - span.startMs
  let loudest: LoudnessSample | null = null
  for (const sample of loudness) {
    if (sample.at < span.startMs || sample.at >= span.endMs) continue
    if (!loudest || sample.db > loudest.db) loudest = sample
  }
  return loudest ? loudest.at - span.startMs : 0
}

// The stretch of a clip a countdown place, story part or versus side plays: the one picked when both ends were, else that many seconds from the start picked, or from a moment before its peak when none was, moved earlier when the clip ends too soon.
const entryWindow = async (file: string, seconds: number, startMs?: number, endMs?: number) => {
  const moment = startMs === undefined ? await findMoment(file) : null
  const lengthMs = moment ? moment.durationMs : await probeDurationMs(file)
  if (startMs !== undefined && endMs !== undefined) {
    const span = pickedSpan(lengthMs, startMs, endMs)
    return {
      durationMs: span.endMs - span.startMs,
      lengthMs,
      loudness: undefined,
      startMs: span.startMs,
    }
  }
  const durationMs = Math.min(seconds * 1000, lengthMs)
  return {
    durationMs,
    lengthMs,
    loudness: moment?.loudness,
    startMs: moment
      ? entryStartMs(moment.peakMs, lengthMs, durationMs)
      : Math.max(0, Math.min(startMs ?? 0, lengthMs - durationMs)),
  }
}

// Room left for the clip when a cold open would take most of the length asked for.
const MIN_EDIT_MS = 3_000

type EditStep = {
  clip: string
  edits?: Edits
  // The end of a stretch picked by hand; with startMs or this set, lengthMs is ignored.
  endMs?: number
  // How long the Short runs, cold open included; left out, the clip plays whole, or cut down to about 15 seconds with fast cuts.
  lengthMs?: number
  log?: (message: string) => void
  signal?: AbortSignal
  // The start of a stretch picked by hand.
  startMs?: number
  work: string
  // False keeps every cut at the whole frame, for a template that cuts a fixed box out of it.
  zoom?: boolean
}

// The clip as a single-clip template plays it: the stretch picked by hand, or cut down to its moment and held to the length asked for, then opened on its moment, as the edits ask; otherwise the clip as it is.
const editedClip = async ({
  clip,
  edits,
  endMs,
  lengthMs,
  log,
  signal,
  startMs,
  work,
  zoom = true,
}: EditStep) => {
  const picked = startMs !== undefined || endMs !== undefined
  if (!edits?.cuts && !edits?.coldOpen && !lengthMs && !picked) return clip
  const moment = await findMoment(clip)
  const span = picked
    ? pickedSpan(moment.durationMs, startMs ?? 0, endMs ?? moment.durationMs)
    : null
  const whole = span !== null && span.startMs === 0 && span.endMs >= moment.durationMs
  const planFor = (targetMs?: number) => {
    // A stretch picked by hand plays whole, with fast cuts only dropping its dead air around its own loudest second.
    if (span) {
      if (edits?.cuts) return planPart(moment.durationMs, moment.loudness, span, true)
      return whole
        ? null
        : { cuts: [{ ...span, zoom: 1 }], peakMs: peakIn(moment.loudness, moment.peakMs, span) }
    }
    if (edits?.cuts) {
      return targetMs
        ? planCutsToLength(moment.durationMs, moment.loudness, moment.peakMs, targetMs)
        : planCuts(moment.durationMs, moment.loudness, moment.peakMs)
    }
    return targetMs && targetMs < moment.durationMs
      ? planLength(moment.durationMs, moment.peakMs, targetMs)
      : null
  }
  let plan = planFor(span ? undefined : lengthMs)
  // The teaser and the rewind play in front of the edit, so the edit makes room for them.
  if (edits?.coldOpen && lengthMs && !span) {
    const opening = plan
      ? planColdOpen(cutsLength(plan.cuts), plan.peakMs)
      : planColdOpen(moment.durationMs, moment.peakMs)
    if (opening) plan = planFor(Math.max(MIN_EDIT_MS, lengthMs - coldOpenLengthMs(opening)))
  }
  let source = clip
  let peakMs = span ? peakIn(moment.loudness, moment.peakMs, span) : moment.peakMs
  if (plan) {
    log?.(edits?.cuts ? "Cutting the clip" : "Trimming the clip")
    const cuts = zoom ? plan.cuts : plan.cuts.map((cut) => ({ ...cut, zoom: 1 }))
    source = join(work, "edited.mp4")
    await ffmpeg(editArgs({ clip, cuts, output: source, ...(await probeSize(clip)) }), signal)
    peakMs = plan.peakMs
  }
  const opening = edits?.coldOpen ? planColdOpen(await probeDurationMs(source), peakMs) : null
  if (!opening) return source
  log?.("Opening on the moment")
  const opened = join(work, "opened.mp4")
  await ffmpeg(coldOpenArgs({ clip: source, output: opened, plan: opening }), signal)
  return opened
}

const needsFinish = (edits?: Edits) =>
  Boolean(
    edits?.hookText?.trim() ||
    edits?.voiceover?.intro.trim() ||
    edits?.voiceover?.outro?.trim() ||
    edits?.voiceover?.places?.some((line) => line.trim()) ||
    edits?.captions,
  )

// The hook and each place's line start a moment in, so a part opens on the clip's own sound, and the closing line ends a moment before the Short does.
const VOICE_EDGE_MS = 300
// A place's line that would start while the line before it is still being read waits this long after it.
const VOICE_PAUSE_MS = 300
// The closing line never starts sooner than this after the line before it ends.
const VOICE_GAP_MS = 1_500

// Where a place's line may be heard in the finished Short: its part of the countdown, and how long the line runs.
export type PlaceSlot = {
  endMs: number
  lengthMs: number
  startMs: number
}

// When each line of the voiceover starts: the hook at the top, each place's line as its part begins, and the closing line timed to end with the Short. A place's line that would run into the next part, or a closing line with no room after the line before it, is left out as null.
export const voiceTimes = (
  durationMs: number,
  introMs: number,
  outroMs: number | null,
  places: PlaceSlot[] = [],
) => {
  const intro = introMs > 0 ? VOICE_EDGE_MS : null
  let spokenUntil = intro === null ? null : intro + introMs
  const placed = places.map((slot) => {
    const at = Math.max(
      slot.startMs + VOICE_EDGE_MS,
      spokenUntil === null ? 0 : spokenUntil + VOICE_PAUSE_MS,
    )
    if (slot.lengthMs <= 0 || at + slot.lengthMs > slot.endMs) return null
    spokenUntil = at + slot.lengthMs
    return at
  })
  if (outroMs === null) return { intro, outro: null, places: placed }
  const outro = durationMs - VOICE_EDGE_MS - outroMs
  const earliest = spokenUntil === null ? VOICE_EDGE_MS : spokenUntil + VOICE_GAP_MS
  return { intro, outro: outro >= earliest ? outro : null, places: placed }
}

const speakLine = async (
  name: string,
  text: string | undefined,
  edits: Edits,
  modelsDir: string,
  work: string,
  signal?: AbortSignal,
  log?: (message: string) => void,
) => {
  const line = text?.trim()
  if (!line) return null
  const { lang, voice } = voiceFor(
    edits.voiceover?.language ?? edits.language,
    edits.voiceover?.voice ?? DEFAULT_VOICE,
  )
  const file = await speak({
    lang,
    log,
    modelsDir,
    output: join(work, `${name}.wav`),
    signal,
    text: lang === "hi" ? await devanagari(line, signal) : line,
    voice,
  })
  return { file, lengthMs: await probeDurationMs(file) }
}

// One image per change on screen, each drawn once, listed for ffmpeg to play in time. Nothing when no words were heard.
const captionTrack = async (words: Word[], durationMs: number, work: string) => {
  if (!words.length) return undefined
  const font = await loadFont()
  const drawn = new Map<string, string>()
  const frames = []
  for (const state of captionStates(groupWords(words), durationMs)) {
    const key = `${state.active}|${state.words.join(" ")}`
    let file = drawn.get(key)
    if (!file) {
      file = join(work, `caption-${drawn.size}.png`)
      await rasterize(captionOverlay({ active: state.active, font, words: state.words }), file)
      drawn.set(key, file)
    }
    frames.push({ durationMs: state.endMs - state.startMs, file })
  }
  const list = join(work, "captions.txt")
  await Bun.write(list, imageList(frames))
  return list
}

// A clip's part of a rendered countdown, story or versus and the line read in it.
export type PlacePart = {
  endMs: number
  // How the log names the part: "#2" for a countdown place, "part 2" for a story, "the top" for a versus side.
  label: string
  startMs: number
  text: string
}

type FinishStep = {
  captionTop: number
  edits: Edits
  hookTop: number
  input: string
  log?: (message: string) => void
  output: string
  // In the order they play.
  parts?: PlacePart[]
  signal?: AbortSignal
  work: string
}

// The voiceover, captions and hook laid over a rendered Short.
const finish = async ({
  captionTop,
  edits,
  hookTop,
  input,
  log,
  output,
  parts = [],
  signal,
  work,
}: FinishStep) => {
  const durationMs = await probeDurationMs(input)
  const modelsDir = edits.modelsDir ?? "models"
  let audio: string | undefined
  // Each voiceover line and when it is heard, to spell its words in the captions.
  const spoken: { endMs: number; startMs: number; text: string }[] = []
  if (edits.voiceover) {
    log?.("Recording the voiceover")
    const say = (name: string, text: string | undefined) =>
      speakLine(name, text, edits, modelsDir, work, signal, log)
    const intro = await say("intro", edits.voiceover.intro)
    const lines = []
    for (const [index, part] of parts.entries()) {
      lines.push({ ...part, said: await say(`place-${index}`, part.text) })
    }
    const outro = await say("outro", edits.voiceover.outro)
    const times = voiceTimes(
      durationMs,
      intro?.lengthMs ?? 0,
      outro ? outro.lengthMs : null,
      lines.map((line) => ({
        endMs: line.endMs,
        lengthMs: line.said?.lengthMs ?? 0,
        startMs: line.startMs,
      })),
    )
    lines.forEach((line, index) => {
      if (line.said && times.places[index] === null) {
        log?.(`The line for ${line.label} runs past its part of the Short, so it is left out`)
      }
    })
    const placed = [
      intro && times.intro !== null
        ? {
            delayMs: times.intro,
            file: intro.file,
            lengthMs: intro.lengthMs,
            text: edits.voiceover.intro,
          }
        : null,
      ...lines.map((line, index) => {
        const at = times.places[index]
        return line.said && at !== null && at !== undefined
          ? { delayMs: at, file: line.said.file, lengthMs: line.said.lengthMs, text: line.text }
          : null
      }),
      outro && times.outro !== null
        ? {
            delayMs: times.outro,
            file: outro.file,
            lengthMs: outro.lengthMs,
            text: edits.voiceover.outro ?? "",
          }
        : null,
    ].filter((voice) => voice !== null)
    const voices = placed.map(({ delayMs, file }) => ({ delayMs, file }))
    for (const line of placed) {
      spoken.push({ endMs: line.delayMs + line.lengthMs, startMs: line.delayMs, text: line.text })
    }
    if (voices.length) {
      audio = join(work, "mix.wav")
      await ffmpeg(mixArgs({ input, output: audio, voices }), signal)
    }
  }
  let captions: string | undefined
  if (edits.captions) {
    log?.("Writing captions")
    const captionLanguage = edits.captionLanguage ?? edits.language
    const heard = await transcribeSpeech({
      audio: audio ?? input,
      hinglish: romanizes(captionLanguage, "hi"),
      language: whisperLanguage(captionLanguage),
      log,
      modelsDir,
      signal,
      work,
    })
    const roman = romanizes(captionLanguage, heard.language)
    const words = roman
      ? latinWords(await romanizeWords(heard.words, signal))
      : captionLanguage === "hi"
        ? await devanagariWords(heard.words, signal)
        : heard.words
    // A voice line in Devanagari, a Hindi voiceover under Hinglish captions, is heard and romanized rather than spelled from its text.
    captions = await captionTrack(
      respell(words, roman ? latinWords(spoken) : spoken),
      durationMs,
      work,
    )
  }
  const hookText = edits.hookText?.trim()
  const hook = hookText ? { file: join(work, "hook.png"), top: hookTop } : undefined
  if (hook && hookText) {
    await rasterize(hookOverlay({ font: await loadFont(), text: hookText }), hook.file)
  }
  log?.("Finishing")
  await ffmpeg(
    finishArgs({ audio, captions, captionTop, durationMs, hook, output, video: input }),
    signal,
  )
}

// The countdown: each entry is rendered as its own segment with the list as it stands at that point, then the segments are joined. On the stack each clip is cut out with its own streamer's camera box.
export const renderTop = ({
  edits,
  entries,
  log,
  output,
  secondsPerEntry = 8,
  signal,
  style = "below",
  title,
}: TopOptions) =>
  withWork(output, async (work) => {
    const rendered = needsFinish(edits) ? join(work, "rendered.mp4") : output
    const font = await loadFont()
    const labels = entries.map((entry) => entry.label)
    const segments: string[] = []
    const parts: PlacePart[] = []
    let playedMs = 0
    for (let current = entries.length - 1; current >= 0; current -= 1) {
      const entry = entries[current]!
      log?.(`place ${current + 1} of ${entries.length}: ${entry.label}`)
      const overlay = join(work, `overlay-${current}.png`)
      const draw =
        style === "floating" ? floatingOverlay : style === "stack" ? rankedOverlay : topOverlay
      await rasterize(draw({ caption: entry.caption, current, font, labels, title }), overlay)
      const window = await entryWindow(entry.file, secondsPerEntry, entry.startMs, entry.endMs)
      const segment = join(work, `segment-${current}.mp4`)
      const cut = {
        clip: entry.file,
        durationMs: window.durationMs,
        output: segment,
        overlay,
        startMs: window.startMs,
      }
      await ffmpeg(
        style === "floating"
          ? coverArgs(cut)
          : style === "stack"
            ? rankedArgs({ ...cut, facecam: entry.facecam ? clampBox(entry.facecam) : null })
            : framedArgs({ ...cut, clipY: TOP_CLIP_Y }),
        signal,
      )
      segments.push(segment)
      const line = edits?.voiceover?.places?.[current]?.trim()
      if (line && current < entries.length - 1) {
        parts.push({
          endMs: playedMs + window.durationMs,
          label: `#${current + 1}`,
          startMs: playedMs,
          text: line,
        })
      }
      playedMs += window.durationMs
    }
    const list = join(work, "segments.txt")
    await Bun.write(list, concatList(segments))
    await ffmpeg(concatArgs(list, rendered), signal)
    if (edits && rendered !== output) {
      const layout = style === "floating" ? "float" : style === "stack" ? "ranked" : "top"
      await finish({
        captionTop: CAPTION_TOP[layout],
        edits,
        hookTop: HOOK_TOP[layout],
        input: rendered,
        log,
        output,
        parts,
        signal,
        work,
      })
    }
    return output
  })

// A versus side's line waits until both moments have landed and the reactions have had a couple of seconds.
export const VERSUS_LINES_FROM_MS = ENTRY_LEAD_MS + 2_500

// Where a versus reads each side's line: the top's then the bottom's, each allowed from once the reactions have landed to the end, so the second waits for the first and either is left out if it would run past the end.
export const versusLines = (places: string[], durationMs: number): PlacePart[] =>
  places.slice(0, 2).flatMap((place, index) => {
    const text = place.trim()
    const label = index === 0 ? "the top" : "the bottom"
    return text ? [{ endMs: durationMs, label, startMs: VERSUS_LINES_FROM_MS, text }] : []
  })

// A story: each part rendered full screen as its own segment, with the bars lit up to it, then joined with hard cuts in the order given.
export const renderStory = ({
  edits,
  log,
  output,
  parts,
  secondsPerPart = 8,
  signal,
  title,
}: StoryOptions) =>
  withWork(output, async (work) => {
    const rendered = needsFinish(edits) ? join(work, "rendered.mp4") : output
    const font = await loadFont()
    const segments: string[] = []
    const lines: PlacePart[] = []
    let playedMs = 0
    for (const [index, part] of parts.entries()) {
      log?.(`part ${index + 1} of ${parts.length}`)
      const overlay = join(work, `overlay-${index}.png`)
      await rasterize(storyOverlay({ current: index, font, parts: parts.length, title }), overlay)
      const window = await entryWindow(part.file, secondsPerPart, part.startMs, part.endMs)
      let cut = { clip: part.file, durationMs: window.durationMs, startMs: window.startMs }
      if (edits?.cuts) {
        const plan = planPart(
          window.lengthMs,
          window.loudness ?? (await measureLoudness(part.file, 0, GAP_WINDOW_MS)),
          { endMs: window.startMs + window.durationMs, startMs: window.startMs },
          index === parts.length - 1,
        )
        const edited = join(work, `edited-${index}.mp4`)
        await ffmpeg(
          editArgs({
            clip: part.file,
            cuts: plan.cuts,
            output: edited,
            ...(await probeSize(part.file)),
          }),
          signal,
        )
        cut = { clip: edited, durationMs: await probeDurationMs(edited), startMs: 0 }
      }
      const segment = join(work, `segment-${index}.mp4`)
      await ffmpeg(coverArgs({ ...cut, output: segment, overlay }), signal)
      segments.push(segment)
      // The first part opens on the intro, so the lines start with the second.
      const line = index > 0 ? edits?.voiceover?.places?.[index - 1]?.trim() : undefined
      if (line) {
        lines.push({
          endMs: playedMs + cut.durationMs,
          label: `part ${index + 1}`,
          startMs: playedMs,
          text: line,
        })
      }
      playedMs += cut.durationMs
    }
    const list = join(work, "segments.txt")
    await Bun.write(list, concatList(segments))
    await ffmpeg(concatArgs(list, rendered), signal)
    if (edits && rendered !== output) {
      await finish({
        captionTop: CAPTION_TOP.story,
        hookTop: HOOK_TOP.story,
        edits,
        input: rendered,
        log,
        output,
        parts: lines,
        signal,
        work,
      })
    }
    return output
  })

export const renderFull = ({
  clip,
  edits,
  endMs,
  lengthMs,
  log,
  output,
  signal,
  startMs,
  subtitle,
  title,
}: FullOptions) =>
  withWork(output, async (work) => {
    const source = await editedClip({ clip, edits, endMs, lengthMs, log, signal, startMs, work })
    const rendered = needsFinish(edits) ? join(work, "rendered.mp4") : output
    log?.("Rendering")
    const overlay = join(work, "overlay.png")
    const layout = fullLayout(await probeSize(source))
    await rasterize(fullOverlay({ font: await loadFont(), layout, subtitle, title }), overlay)
    await ffmpeg(
      framedArgs({
        clip: source,
        clipHeight: layout.clipHeight,
        clipWidth: layout.clipWidth,
        clipY: layout.clipY,
        durationMs: await probeDurationMs(source),
        output: rendered,
        overlay,
        startMs: 0,
      }),
      signal,
    )
    if (edits && rendered !== output) {
      await finish({
        captionTop: layout.captionTop,
        hookTop: layout.hookTop,
        edits,
        input: rendered,
        log,
        output,
        signal,
        work,
      })
    }
    return output
  })

// The streamer's camera on top and the gameplay under it. Fast cuts keep the whole frame on every cut, since a punch in would move the camera out of its box.
export const renderFacecam = ({
  clip,
  edits,
  facecam,
  endMs,
  lengthMs,
  log,
  output,
  signal,
  startMs,
  title,
}: FacecamRenderOptions) =>
  withWork(output, async (work) => {
    const source = await editedClip({
      clip,
      edits,
      endMs,
      lengthMs,
      log,
      signal,
      startMs,
      work,
      zoom: false,
    })
    const rendered = needsFinish(edits) ? join(work, "rendered.mp4") : output
    log?.("Rendering")
    const overlay = join(work, "overlay.png")
    await rasterize(facecamOverlay({ font: await loadFont(), title }), overlay)
    await ffmpeg(
      facecamArgs({
        clip: source,
        durationMs: await probeDurationMs(source),
        facecam: clampBox(facecam),
        output: rendered,
        overlay,
      }),
      signal,
    )
    if (edits && rendered !== output) {
      await finish({
        captionTop: CAPTION_TOP.facecam,
        hookTop: HOOK_TOP.facecam,
        edits,
        input: rendered,
        log,
        output,
        signal,
        work,
      })
    }
    return output
  })

// One clip filling the frame, its 9:16 crop following the streamer's face rather than staying in the middle, under a pinned title. Fast cuts keep the whole frame on every cut, since a change of framing would jolt the face away from where the crop is.
export const renderSmart = ({
  clip,
  edits,
  endMs,
  lengthMs,
  log,
  modelsDir,
  output,
  signal,
  startMs,
  title,
}: SmartRenderOptions) =>
  withWork(output, async (work) => {
    const source = await editedClip({
      clip,
      edits,
      endMs,
      lengthMs,
      log,
      signal,
      startMs,
      work,
      zoom: false,
    })
    const rendered = needsFinish(edits) ? join(work, "rendered.mp4") : output
    log?.("Finding the face")
    const { height, width } = await probeSize(source)
    const cropWidth = (9 / 16) * (height / width)
    const moves = followFace(await findFaces({ log, modelsDir, signal, video: source }), cropWidth)
    log?.("Rendering")
    const overlay = join(work, "overlay.png")
    await rasterize(titleOverlay({ font: await loadFont(), title }), overlay)
    await ffmpeg(
      smartArgs({
        clip: source,
        cropWidth,
        durationMs: await probeDurationMs(source),
        moves,
        output: rendered,
        overlay,
        panMs: defaultFollowOptions.panMs,
      }),
      signal,
    )
    if (edits && rendered !== output) {
      await finish({
        captionTop: CAPTION_TOP.smart,
        hookTop: HOOK_TOP.smart,
        edits,
        input: rendered,
        log,
        output,
        signal,
        work,
      })
    }
    return output
  })

// Two streamers reacting to the same moment, one over the other, each started a moment before their own peak so both moments land together, with both their sounds. Fast cuts are not offered: each side would cut its own dead air and the two would fall out of step.
export const renderVersus = ({
  edits,
  log,
  output,
  secondsLong = 12,
  signal,
  sides,
  title,
}: VersusRenderOptions) =>
  withWork(output, async (work) => {
    const rendered = needsFinish(edits) ? join(work, "rendered.mp4") : output
    log?.("Lining up the moments")
    const [top, bottom] = await Promise.all(
      sides.map((side) => entryWindow(side.file, secondsLong, side.startMs, side.endMs)),
    )
    log?.("Rendering")
    const overlay = join(work, "overlay.png")
    const names: [string, string] = [sides[0].label, sides[1].label]
    await rasterize(versusOverlay({ font: await loadFont(), names, title }), overlay)
    const durationMs = Math.min(top!.durationMs, bottom!.durationMs)
    await ffmpeg(
      versusArgs({
        bottom: { clip: sides[1].file, startMs: bottom!.startMs },
        durationMs,
        output: rendered,
        overlay,
        top: { clip: sides[0].file, startMs: top!.startMs },
      }),
      signal,
    )
    if (edits && rendered !== output) {
      await finish({
        captionTop: CAPTION_TOP.versus,
        hookTop: HOOK_TOP.versus,
        edits,
        input: rendered,
        log,
        output,
        parts: versusLines(edits.voiceover?.places ?? [], durationMs),
        signal,
        work,
      })
    }
    return output
  })

export const renderSplit = ({
  background,
  clip,
  edits,
  endMs,
  lengthMs,
  log,
  output,
  signal,
  startMs,
  title,
}: SplitRenderOptions) =>
  withWork(output, async (work) => {
    const source = await editedClip({ clip, edits, endMs, lengthMs, log, signal, startMs, work })
    const rendered = needsFinish(edits) ? join(work, "rendered.mp4") : output
    log?.("Rendering")
    const overlay = join(work, "overlay.png")
    await rasterize(splitOverlay({ font: await loadFont(), title }), overlay)
    await ffmpeg(
      splitArgs({
        background,
        clip: source,
        durationMs: await probeDurationMs(source),
        output: rendered,
        overlay,
      }),
      signal,
    )
    if (edits && rendered !== output) {
      await finish({
        captionTop: CAPTION_TOP.split,
        hookTop: HOOK_TOP.split,
        edits,
        input: rendered,
        log,
        output,
        signal,
        work,
      })
    }
    return output
  })
