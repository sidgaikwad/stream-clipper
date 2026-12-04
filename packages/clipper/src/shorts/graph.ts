import { CLIP_HEIGHT, SHORT_FPS, SHORT_HEIGHT, SHORT_WIDTH, SPLIT_HEIGHT } from "@/shorts/layout"

const seconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(2)

const ENCODE = [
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
  "-c:a",
  "aac",
  "-b:a",
  "160k",
  "-ar",
  "48000",
  "-ac",
  "2",
  "-movflags",
  "+faststart",
]

export type FramedOptions = {
  clip: string
  clipY: number
  durationMs: number
  output: string
  overlay: string
  startMs: number
}

// A 16:9 clip at full width over a blurred, darkened copy of itself that fills the frame, with the overlay image on top. The copy is blurred small and scaled back up, which looks the same and costs a fraction of blurring at full size.
export const framedArgs = ({
  clip,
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
    `[fill]scale=${SHORT_WIDTH / 4}:${SHORT_HEIGHT / 4}:force_original_aspect_ratio=increase,crop=${SHORT_WIDTH / 4}:${SHORT_HEIGHT / 4},gblur=sigma=9,scale=${SHORT_WIDTH}:${SHORT_HEIGHT},eq=brightness=-0.14:saturation=0.9[bg]`,
    `[main]scale=${SHORT_WIDTH}:${CLIP_HEIGHT}:force_original_aspect_ratio=decrease,pad=${SHORT_WIDTH}:${CLIP_HEIGHT}:(ow-iw)/2:(oh-ih)/2:black[fg]`,
    `[bg][fg]overlay=0:${clipY}[framed]`,
    "[framed][1:v]overlay=0:0[v]",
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
    "[cover][1:v]overlay=0:0[v]",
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
  const half = `scale=${SHORT_WIDTH}:${SPLIT_HEIGHT}:force_original_aspect_ratio=increase,crop=${SHORT_WIDTH}:${SPLIT_HEIGHT}`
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

// Joins segments that were all encoded by framedArgs, so they can be copied without encoding again.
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
