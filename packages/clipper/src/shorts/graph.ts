import type { ColdOpenPlan } from "@/shorts/cold-open"
import type { Cut } from "@/shorts/cuts"
import {
  CLIP_HEIGHT,
  FACECAM_HEIGHT,
  type FrameBox,
  RANKED_PANEL,
  SHORT_FPS,
  SHORT_HEIGHT,
  SHORT_WIDTH,
  SPLIT_HEIGHT,
} from "@/shorts/layout"

const seconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(2)

const VIDEO_ENCODE = [
  "-c:v",
  "libx264",
  "-preset",
  "veryfast",
  "-crf",
  "20",
  "-r",
  String(SHORT_FPS),
  "-pix_fmt",
  "yuv420p",
]

const AUDIO_ENCODE = ["-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"]

const ENCODE = [...VIDEO_ENCODE, ...AUDIO_ENCODE, "-movflags", "+faststart"]

// Scaled up and cropped to fill a box this size.
const fillBox = (width: number, height: number) =>
  `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`

// Scaled up and cropped to fill a band the width of the frame and this tall.
const fillBand = (height: number) => fillBox(SHORT_WIDTH, height)

// The clip blurred and darkened to fill the frame behind a smaller copy of it. Blurred small and scaled back up, which looks the same and costs a fraction of blurring at full size.
const BLURRED_FILL = `${fillBox(SHORT_WIDTH / 4, SHORT_HEIGHT / 4)},gblur=sigma=9,scale=${SHORT_WIDTH}:${SHORT_HEIGHT},eq=brightness=-0.14:saturation=0.9`

const fraction = (value: number) => value.toFixed(4)

// Every segment of a countdown or a story tagged with the same color, whatever its clip was tagged with: a joined file whose tags change partway makes the pass that lays the hook over it rebuild its filters and stall once the hook has ended.
const SAME_COLOR = "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709"

export type FramedOptions = {
  clip: string
  // The box the clip is fitted into, centered across the frame; a 16:9 band the width of the frame when left out.
  clipHeight?: number
  clipWidth?: number
  clipY: number
  durationMs: number
  output: string
  overlay: string
  startMs: number
}

// The clip fitted into its box (a 16:9 band at full width unless told otherwise) over a blurred, darkened copy of itself that fills the frame, with the overlay image on top.
export const framedArgs = ({
  clip,
  clipHeight = CLIP_HEIGHT,
  clipWidth = SHORT_WIDTH,
  clipY,
  durationMs,
  output,
  overlay,
  startMs,
}: FramedOptions) => [
  "-ss",
  seconds(startMs),
  "-t",
  seconds(durationMs),
  "-i",
  clip,
  "-i",
  overlay,
  "-filter_complex",
  [
    `[0:v]fps=${SHORT_FPS},split[main][fill]`,
    `[fill]${BLURRED_FILL}[bg]`,
    `[main]scale=${clipWidth}:${clipHeight}:force_original_aspect_ratio=decrease,pad=${clipWidth}:${clipHeight}:(ow-iw)/2:(oh-ih)/2:black[fg]`,
    `[bg][fg]overlay=${(SHORT_WIDTH - clipWidth) / 2}:${clipY}[framed]`,
    `[framed][1:v]overlay=0:0,${SAME_COLOR}[v]`,
  ].join(";"),
  "-map",
  "[v]",
  "-map",
  "0:a",
  "-t",
  seconds(durationMs),
  ...ENCODE,
  output,
]

// The clip scaled up and cropped to fill the whole frame, with the overlay image on top. A 16:9 clip keeps its middle third this way, so it suits a moment whose action is in the center.
export const coverArgs = ({
  clip,
  durationMs,
  output,
  overlay,
  startMs,
}: Omit<FramedOptions, "clipY">) => [
  "-ss",
  seconds(startMs),
  "-t",
  seconds(durationMs),
  "-i",
  clip,
  "-i",
  overlay,
  "-filter_complex",
  [
    `[0:v]fps=${SHORT_FPS},scale=${SHORT_WIDTH}:${SHORT_HEIGHT}:force_original_aspect_ratio=increase,crop=${SHORT_WIDTH}:${SHORT_HEIGHT}[cover]`,
    `[cover][1:v]overlay=0:0,${SAME_COLOR}[v]`,
  ].join(";"),
  "-map",
  "[v]",
  "-map",
  "0:a",
  "-t",
  seconds(durationMs),
  ...ENCODE,
  output,
]

export type SplitOptions = {
  background: string
  clip: string
  durationMs: number
  output: string
  overlay: string
}

// The clip cropped to the top half and the background footage, looped and silent, cropped to the bottom half.
export const splitArgs = ({ background, clip, durationMs, output, overlay }: SplitOptions) => {
  const half = fillBand(SPLIT_HEIGHT)
  return [
    "-i",
    clip,
    "-stream_loop",
    "-1",
    "-i",
    background,
    "-i",
    overlay,
    "-filter_complex",
    [
      `[0:v]fps=${SHORT_FPS},${half}[top]`,
      `[1:v]fps=${SHORT_FPS},${half}[bottom]`,
      "[top][bottom]vstack=inputs=2[stacked]",
      "[stacked][2:v]overlay=0:0[v]",
    ].join(";"),
    "-map",
    "[v]",
    "-map",
    "0:a",
    "-t",
    seconds(durationMs),
    ...ENCODE,
    output,
  ]
}

export type FacecamOptions = {
  clip: string
  durationMs: number
  // Where the streamer's camera sits in the clip.
  facecam: FrameBox
  output: string
  overlay: string
}

// Where the gameplay is cut from the clip, scaled to the height of its box, `width` wide: the middle, moved aside just enough to leave out a camera sitting to one side, so the camera is not shown twice. A camera over the middle stays in.
export const gameplayX = (facecam: FrameBox, width: number = SHORT_WIDTH) => {
  const middle = `(iw-${width})/2`
  if (facecam.x >= 0.5) {
    return `max(0\\,min(${middle}\\,iw*${fraction(facecam.x)}-${width}))`
  }
  if (facecam.x + facecam.width <= 0.5) {
    return `min(iw-${width}\\,max(${middle}\\,iw*${fraction(facecam.x + facecam.width)}))`
  }
  return middle
}

// The streamer's camera cut out of the clip.
const camCrop = (facecam: FrameBox) =>
  `crop=w=iw*${fraction(facecam.width)}:h=ih*${fraction(facecam.height)}:x=iw*${fraction(facecam.x)}:y=ih*${fraction(facecam.y)}`

// The gameplay filling a box this size, cropped clear of the camera.
const playCrop = (facecam: FrameBox, width: number, height: number) =>
  `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=w=${width}:h=${height}:x=${gameplayX(facecam, width)}:y=(ih-${height})/2`

// The streamer's camera cut out of the clip and filling the top band, the clip cropped to fill the band under it.
export const facecamArgs = ({ clip, durationMs, facecam, output, overlay }: FacecamOptions) => {
  const cam = camCrop(facecam)
  const play = playCrop(facecam, SHORT_WIDTH, SHORT_HEIGHT - FACECAM_HEIGHT)
  return [
    "-i",
    clip,
    "-i",
    overlay,
    "-filter_complex",
    [
      `[0:v]fps=${SHORT_FPS},split[face][play]`,
      `[face]${cam},${fillBand(FACECAM_HEIGHT)}[top]`,
      `[play]${play}[bottom]`,
      "[top][bottom]vstack=inputs=2[stacked]",
      "[stacked][1:v]overlay=0:0[v]",
    ].join(";"),
    "-map",
    "[v]",
    "-map",
    "0:a",
    "-t",
    seconds(durationMs),
    ...ENCODE,
    output,
  ]
}

export type RankedOptions = {
  clip: string
  durationMs: number
  // Where the streamer's camera sits in the clip; null fills the panel with the clip.
  facecam: FrameBox | null
  output: string
  overlay: string
  startMs: number
}

// A countdown place on a facecam stack: a blurred, darkened copy of the clip fills the frame, and the panel over it holds the streamer's camera cut out on top and the gameplay under it, or the clip filling the whole panel when no camera was marked, with the overlay on top.
export const rankedArgs = ({
  clip,
  durationMs,
  facecam,
  output,
  overlay,
  startMs,
}: RankedOptions) => {
  const { camHeight, playHeight, width, x, y } = RANKED_PANEL
  const panel = facecam
    ? [
        `[main]split[face][play]`,
        `[face]${camCrop(facecam)},${fillBox(width, camHeight)}[top]`,
        `[play]${playCrop(facecam, width, playHeight)}[bottom]`,
        "[top][bottom]vstack=inputs=2[panel]",
      ]
    : [`[main]${fillBox(width, camHeight + playHeight)}[panel]`]
  return [
    "-ss",
    seconds(startMs),
    "-t",
    seconds(durationMs),
    "-i",
    clip,
    "-i",
    overlay,
    "-filter_complex",
    [
      `[0:v]fps=${SHORT_FPS},split[main][fill]`,
      `[fill]${BLURRED_FILL}[bg]`,
      ...panel,
      `[bg][panel]overlay=${x}:${y}[framed]`,
      `[framed][1:v]overlay=0:0,${SAME_COLOR}[v]`,
    ].join(";"),
    "-map",
    "[v]",
    "-map",
    "0:a",
    "-t",
    seconds(durationMs),
    ...ENCODE,
    output,
  ]
}

// The crop's left edge over time as an ffmpeg expression of `t`, in seconds, a share of how far it can travel: still between moves, eased in and out across each pan. The first move is where it starts.
export const followExpr = (moves: { at: number; x: number }[], panMs: number) => {
  const value = (x: number) => x.toFixed(4)
  const pan = panMs / 1000
  const held = (index: number) => {
    const move = moves[index]!
    if (index === 0) return value(move.x)
    const start = move.at / 1000
    const from = moves[index - 1]!.x
    const part = `((t-${start.toFixed(3)})/${pan.toFixed(3)})`
    const eased = `${part}*${part}*(3-2*${part})`
    return `if(lt(t\\,${(start + pan).toFixed(3)})\\,${value(from)}+${value(move.x - from)}*${eased}\\,${value(move.x)})`
  }
  let expression = held(moves.length - 1)
  for (let index = moves.length - 2; index >= 0; index -= 1) {
    expression = `if(lt(t\\,${(moves[index + 1]!.at / 1000).toFixed(3)})\\,${held(index)}\\,${expression})`
  }
  return expression
}

export type SmartOptions = {
  clip: string
  // The share of the clip's width a 9:16 crop of it takes.
  cropWidth: number
  durationMs: number
  // Where the crop starts and each pan it makes, from followFace.
  moves: { at: number; x: number }[]
  output: string
  overlay: string
  panMs: number
}

// The clip cropped to 9:16 at its full height and scaled to fill the frame, the crop panning to keep the face in it, with the overlay on top. A clip already as narrow as the frame is just filled.
export const smartArgs = ({
  clip,
  cropWidth,
  durationMs,
  moves,
  output,
  overlay,
  panMs,
}: SmartOptions) => {
  const crop =
    cropWidth < 1
      ? `crop=w=trunc(ih*9/16/2)*2:h=ih:x=(iw-ow)*(${followExpr(moves, panMs)}):y=0,scale=${SHORT_WIDTH}:${SHORT_HEIGHT}`
      : fillBand(SHORT_HEIGHT)
  return [
    "-i",
    clip,
    "-i",
    overlay,
    "-filter_complex",
    [`[0:v]fps=${SHORT_FPS},${crop},setsar=1[cover]`, "[cover][1:v]overlay=0:0[v]"].join(";"),
    "-map",
    "[v]",
    "-map",
    "0:a",
    "-t",
    seconds(durationMs),
    ...ENCODE,
    output,
  ]
}

export type VersusInput = {
  clip: string
  // Where in the clip its stretch starts, so both sides reach the moment together.
  startMs: number
}

export type VersusOptions = {
  bottom: VersusInput
  durationMs: number
  output: string
  overlay: string
  top: VersusInput
}

// Each side brought to the same format and turned down a little, so the two together leave the limiter room.
const SIDE_SOUND = "aresample=48000,aformat=channel_layouts=stereo,volume=0.8"

// Two clips of the same moment, one over the other, each cropped to fill its half, with both their sounds mixed so either reaction can be heard.
export const versusArgs = ({ bottom, durationMs, output, overlay, top }: VersusOptions) => {
  const half = fillBand(SPLIT_HEIGHT)
  return [
    "-ss",
    seconds(top.startMs),
    "-t",
    seconds(durationMs),
    "-i",
    top.clip,
    "-ss",
    seconds(bottom.startMs),
    "-t",
    seconds(durationMs),
    "-i",
    bottom.clip,
    "-i",
    overlay,
    "-filter_complex",
    [
      `[0:v]fps=${SHORT_FPS},${half}[top]`,
      `[1:v]fps=${SHORT_FPS},${half}[bottom]`,
      "[top][bottom]vstack=inputs=2[stacked]",
      "[stacked][2:v]overlay=0:0[v]",
      `[0:a]${SIDE_SOUND}[a0]`,
      `[1:a]${SIDE_SOUND}[a1]`,
      "[a0][a1]amix=inputs=2:duration=shortest:normalize=0,alimiter=limit=0.95[a]",
    ].join(";"),
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-t",
    seconds(durationMs),
    ...ENCODE,
    output,
  ]
}

// Joins segments that were all encoded the same way, by framedArgs, coverArgs or rankedArgs, so they can be copied without encoding again.
export const concatArgs = (list: string, output: string) => [
  "-f",
  "concat",
  "-safe",
  "0",
  "-i",
  list,
  "-c",
  "copy",
  "-movflags",
  "+faststart",
  output,
]

export const concatList = (files: string[]) =>
  files.map((file) => `file '${file.replaceAll("'", "'\\''")}'`).join("\n")

export type EditOptions = {
  clip: string
  cuts: Cut[]
  height: number
  output: string
  width: number
}

// Audio fades this long at every cut, so a jump cut does not click.
const CUT_FADE = 0.03

// The clip rebuilt from its cuts, end to end, each pushed in by its zoom and scaled back to the clip's own size. Kept near lossless, since a template encodes it again.
export const editArgs = ({ clip, cuts, height, output, width }: EditOptions) => {
  const count = cuts.length
  const parts = [
    `[0:v]split=${count}${cuts.map((_, index) => `[v${index}]`).join("")}`,
    `[0:a]asplit=${count}${cuts.map((_, index) => `[a${index}]`).join("")}`,
  ]
  for (const [index, cut] of cuts.entries()) {
    const start = seconds(cut.startMs)
    const end = seconds(cut.endMs)
    const length = (cut.endMs - cut.startMs) / 1000
    const zoom = cut.zoom > 1 ? `,crop=iw/${cut.zoom}:ih/${cut.zoom},scale=${width}:${height}` : ""
    parts.push(
      `[v${index}]trim=start=${start}:end=${end},setpts=PTS-STARTPTS${zoom},setsar=1[cv${index}]`,
      `[a${index}]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,afade=t=in:d=${CUT_FADE},afade=t=out:st=${Math.max(0, length - CUT_FADE).toFixed(3)}:d=${CUT_FADE}[ca${index}]`,
    )
  }
  parts.push(
    `${cuts.map((_, index) => `[cv${index}][ca${index}]`).join("")}concat=n=${count}:v=1:a=1[v][a]`,
  )
  return [
    "-i",
    clip,
    "-filter_complex",
    parts.join(";"),
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "16",
    "-pix_fmt",
    "yuv420p",
    ...AUDIO_ENCODE,
    output,
  ]
}

export type ColdOpenArgs = {
  clip: string
  output: string
  plan: ColdOpenPlan
}

// The clip with its cold open in front: the teaser, the rewind (sampled frames played backwards, washed out and grainy, over the sound before it reversed and sped up), then the whole clip coming in from a white flash. Each part reads the clip on its own, so no part waits in memory for another. Kept near lossless, since a template encodes it again.
export const coldOpenArgs = ({ clip, output, plan }: ColdOpenArgs) => {
  const { flashMs, rewind, teaser } = plan
  const teaserLength = (teaser.endMs - teaser.startMs) / 1000
  const speed = rewind.soundMs / rewind.lengthMs
  return [
    "-ss",
    seconds(teaser.startMs),
    "-t",
    seconds(teaser.endMs - teaser.startMs),
    "-i",
    clip,
    "-t",
    seconds(teaser.endMs),
    "-i",
    clip,
    "-i",
    clip,
    "-filter_complex",
    [
      `[0:v]fps=${SHORT_FPS},setpts=PTS-STARTPTS,setsar=1[teaser]`,
      `[0:a]aresample=48000,asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, teaserLength - CUT_FADE).toFixed(3)}:d=${CUT_FADE}[teaserA]`,
      `[1:v]fps=${SHORT_FPS},select='not(mod(n\\,${rewind.every}))',reverse,setpts=N/(${SHORT_FPS}*TB),eq=saturation=0.4,noise=alls=24:allf=t,setsar=1[rewind]`,
      `[1:a]aresample=48000,atrim=start=${seconds(teaser.endMs - rewind.soundMs)},asetpts=PTS-STARTPTS,areverse,asetrate=${Math.round(48_000 * speed)},aresample=48000,volume=0.7,apad,atrim=duration=${(rewind.lengthMs / 1000).toFixed(3)}[rewindA]`,
      `[2:v]fps=${SHORT_FPS},setpts=PTS-STARTPTS,fade=t=in:st=0:d=${(flashMs / 1000).toFixed(2)}:color=white,setsar=1[body]`,
      "[2:a]aresample=48000,asetpts=PTS-STARTPTS[bodyA]",
      "[teaser][teaserA][rewind][rewindA][body][bodyA]concat=n=3:v=1:a=1[v][a]",
    ].join(";"),
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "16",
    "-pix_fmt",
    "yuv420p",
    ...AUDIO_ENCODE,
    output,
  ]
}

export type MixOptions = {
  input: string
  output: string
  // Each line of the voiceover and when it starts.
  voices: { delayMs: number; file: string }[]
}

// The voiceover over the video's own sound, which ducks under it while it speaks and comes back after. Each line is brought to a steady level first, as loud as a Short's speech usually is.
export const mixArgs = ({ input, output, voices }: MixOptions) => {
  const lines = voices.map(
    (voice, index) =>
      `[${index + 1}:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(voice.delayMs)}:all=1[line${index}]`,
  )
  const together =
    voices.length > 1
      ? `${voices.map((_, index) => `[line${index}]`).join("")}amix=inputs=${voices.length}:duration=longest:normalize=0,`
      : "[line0]"
  return [
    "-i",
    input,
    ...voices.flatMap((voice) => ["-i", voice.file]),
    "-filter_complex",
    [
      ...lines,
      `${together}apad,asplit=2[voice][key]`,
      "[0:a]aresample=48000,aformat=channel_layouts=stereo[own]",
      "[own][key]sidechaincompress=threshold=0.015:ratio=10:attack=20:release=450[ducked]",
      "[ducked][voice]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]",
    ].join(";"),
    "-map",
    "[a]",
    "-c:a",
    "pcm_s16le",
    output,
  ]
}

export type FinishOptions = {
  // A mixed soundtrack to use instead of the video's own.
  audio?: string
  // An image list from imageList, laid over the frame at captionTop.
  captions?: string
  captionTop: number
  durationMs: number
  // The hook image, laid over the frame at `top` for the Short's first seconds.
  hook?: { file: string; top: number }
  output: string
  video: string
}

// The hook stays up this long and fades out over the last part of it.
export const HOOK_MS = 2_200
const HOOK_FADE_MS = 300

// The last pass over a rendered Short: its new soundtrack, its captions and its hook. Without captions or a hook the picture is copied as it is, so only the sound is encoded again.
export const finishArgs = ({
  audio,
  captions,
  captionTop,
  durationMs,
  hook,
  output,
  video,
}: FinishOptions) => {
  const inputs = ["-i", video]
  if (audio) inputs.push("-i", audio)
  const captionInput = audio ? 2 : 1
  if (captions) inputs.push("-f", "concat", "-safe", "0", "-i", captions)
  const hookInput = captionInput + (captions ? 1 : 0)
  if (hook) {
    inputs.push("-loop", "1", "-framerate", String(SHORT_FPS), "-t", seconds(HOOK_MS))
    inputs.push("-i", hook.file)
  }
  const layers = [
    captions ? `[0:v][${captionInput}:v]overlay=0:${captionTop}:eof_action=pass` : "",
    hook
      ? `[${hookInput}:v]format=rgba,fade=t=out:st=${seconds(HOOK_MS - HOOK_FADE_MS)}:d=${seconds(HOOK_FADE_MS)}:alpha=1[hook];${captions ? "[captioned]" : "[0:v]"}[hook]overlay=0:${hook.top}:eof_action=pass`
      : "",
  ].filter(Boolean)
  const picture = layers.length
    ? ["-filter_complex", `${layers.join("[captioned];")}[v]`, "-map", "[v]", ...VIDEO_ENCODE]
    : ["-map", "0:v", "-c:v", "copy"]
  const sound = audio ? ["-map", "1:a", ...AUDIO_ENCODE] : ["-map", "0:a", "-c:a", "copy"]
  return [
    ...inputs,
    ...picture,
    ...sound,
    "-t",
    seconds(durationMs),
    "-movflags",
    "+faststart",
    output,
  ]
}
