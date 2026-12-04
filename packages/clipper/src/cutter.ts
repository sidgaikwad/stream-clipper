import { rm } from "node:fs/promises"

import { SEGMENT_SECONDS } from "@/recorder"

export type Segment = {
  path: string
  start: number
}

export type Moment = {
  from: number
  to: number
}

// How long a segment can run: the recorder starts the next one every SEGMENT_SECONDS, at a keyframe. A segment with nothing after it for longer was the last before the recording stopped, and the time past it has no video.
const MAX_SEGMENT_MS = 2 * SEGMENT_SECONDS * 1000

// The unbroken stretches of recording, each a run of segments with no gap between them, and when its video ends.
const stretches = (segments: Segment[]) => {
  const result: { end: number; segments: Segment[] }[] = []
  for (const segment of [...segments].sort((a, b) => a.start - b.start)) {
    const last = result.at(-1)
    if (last && segment.start <= last.end) last.segments.push(segment)
    else result.push({ end: 0, segments: [segment] })
    result.at(-1)!.end = segment.start + MAX_SEGMENT_MS
  }
  return result
}

// The segments a clip of from..to is cut from, and how far into the first one it starts. They come only from the stretch of recording that holds the whole moment, so a moment the recorder never caught picks nothing, and video from across a gap never lands in the clip at the wrong time.
export const pickSegments = (
  segments: Segment[],
  from: number,
  to: number,
  moment: Moment = { from, to },
) => {
  const stretch = stretches(segments).find(
    (s) => s.segments[0]!.start <= moment.from && s.end >= moment.to,
  )
  const picked = (stretch?.segments ?? []).filter((segment, i, all) => {
    const end = all[i + 1]?.start ?? stretch!.end
    return segment.start < to && end > from
  })
  return { offsetMs: picked.length ? Math.max(0, from - picked[0]!.start) : 0, segments: picked }
}

const seconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(2)

const encode = async (input: string[], durationMs: number, output: string) => {
  const ffmpeg = Bun.spawn(
    [
      "ffmpeg",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      ...input,
      "-t",
      seconds(durationMs),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
      "-abort_on",
      "empty_output",
      output,
    ],
    { stderr: "pipe" },
  )
  if ((await ffmpeg.exited) !== 0) {
    await rm(output, { force: true })
    throw new Error(`ffmpeg failed: ${await new Response(ffmpeg.stderr).text()}`)
  }
}

// Cuts from..to out of the recording into output. It fails, writing nothing, when the recording has no video for the moment (the whole window unless told otherwise).
export const cutClip = async (
  segments: Segment[],
  from: number,
  to: number,
  output: string,
  moment: Moment = { from, to },
) => {
  const picked = pickSegments(segments, from, to, moment)
  if (!picked.segments.length) throw new Error("no recorded video covers this moment")

  const list = `${output}.txt`
  await Bun.write(
    list,
    picked.segments.map((s) => `file '${s.path.replaceAll("'", "'\\''")}'`).join("\n"),
  )

  try {
    await encode(
      ["-f", "concat", "-safe", "0", "-i", list, "-ss", seconds(picked.offsetMs)],
      to - from,
      output,
    )
  } finally {
    await rm(list, { force: true })
  }
}

export const cutFile = (input: string, from: number, to: number, output: string) =>
  encode(["-ss", seconds(from), "-i", input], to - from, output)
