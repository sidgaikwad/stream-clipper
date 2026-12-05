import { ensureModel, MODELS } from "@/shorts/models"
import { assetPath, run } from "@/shorts/run"

// A face as fractions of the frame, from its top left corner.
export type Face = {
  height: number
  score: number
  width: number
  x: number
  y: number
}

export type FaceSample = {
  // When in the video, in ms.
  at: number
  faces: Face[]
}

export type FindFacesOptions = {
  // How often to look, in ms.
  everyMs?: number
  log?: (message: string) => void
  modelsDir: string
  signal?: AbortSignal
  video: string
}

// The faces in a video a few times a second, found by YuNet run locally through uv. The first call downloads the model into the models folder and uv installs OpenCV.
export const findFaces = async ({
  everyMs = 250,
  log,
  modelsDir,
  signal,
  video,
}: FindFacesOptions): Promise<FaceSample[]> => {
  const model = await ensureModel(modelsDir, MODELS.yunet, log)
  const output = await run(
    [
      "uv",
      "run",
      "--quiet",
      "--script",
      await assetPath("faces.py"),
      model,
      video,
      String(everyMs),
    ],
    { signal },
  )
  return output
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as FaceSample)
}

export type FollowOptions = {
  // The crop never moves again sooner than this after it last moved, so it does not chase every turn of the head.
  holdMs: number
  // A face shorter than this share of the frame is a facecam in a corner or someone in the back, not who the crop is for.
  minHeight: number
  panMs: number
  // How far the face may drift from the middle of the crop, as a share of the crop's width, before the crop moves.
  slack: number
  // Looks in a row the face has to stay out before the crop moves, so a glance or a misread frame does not move it.
  settle: number
}

export const defaultFollowOptions: FollowOptions = {
  holdMs: 1_000,
  minHeight: 0.1,
  panMs: 500,
  slack: 0.18,
  settle: 3,
}

// Where the crop starts moving and where it pans to: its left edge as a share of how far it can travel, 0 at the left of the frame and 1 at the right.
export type CropMove = {
  at: number
  x: number
}

// The face the crop is for: the largest one tall enough to count, the one nearer the crop's middle when two are the same size.
const subject = (faces: Face[], middle: number, minHeight: number) =>
  faces
    .filter((face) => face.height >= minHeight)
    .toSorted((a, b) => {
      const size = b.width * b.height - a.width * a.height
      if (Math.abs(size) > 0.001) return size
      const near = (face: Face) => Math.abs(face.x + face.width / 2 - middle)
      return near(a) - near(b)
    })[0]

// Where a 9:16 crop of a wider frame sits over time to keep the face in it: still while the face stays near its middle, then a short pan to center it again. With no face found the crop stays in the middle. `cropWidth` is the crop's width as a share of the frame's.
export const followFace = (
  samples: FaceSample[],
  cropWidth: number,
  options: FollowOptions = defaultFollowOptions,
): CropMove[] => {
  if (cropWidth >= 1) return [{ at: 0, x: 0.5 }]
  const travel = 1 - cropWidth
  const place = (center: number) => Math.min(1, Math.max(0, (center - cropWidth / 2) / travel))
  const centerOf = (sample: FaceSample, middle: number) => {
    const face = subject(sample.faces, middle, options.minHeight)
    return face ? face.x + face.width / 2 : null
  }
  const first = samples.map((sample) => centerOf(sample, 0.5)).find((center) => center !== null)
  if (first === undefined || first === null) return [{ at: 0, x: 0.5 }]
  const moves: CropMove[] = [{ at: 0, x: place(first) }]
  // The video is known whole, so a pan starts when the face first left rather than once that was sure, and aims where the face is when the pan ends.
  let outSince: number | null = null
  let out = 0
  for (const [index, sample] of samples.entries()) {
    const last = moves.at(-1)!
    const middle = last.x * travel + cropWidth / 2
    const center = centerOf(sample, middle)
    if (center === null) continue
    if (Math.abs(center - middle) / cropWidth <= options.slack) {
      out = 0
      outSince = null
      continue
    }
    out += 1
    outSince ??= sample.at
    // A face that has left the crop altogether is caught up with as soon as the last pan ends, on two looks rather than the full settle.
    const lost = Math.abs(center - middle) > cropWidth / 2
    if (out < (lost ? Math.min(2, options.settle) : options.settle)) continue
    const at = Math.max(outSince, last.at + options.panMs + (lost ? 0 : options.holdMs))
    if (at > sample.at) continue
    const landing = samples.slice(index).find((later) => later.at >= at + options.panMs)
    const target = (landing && centerOf(landing, center)) ?? center
    const x = place(target)
    out = 0
    outSince = null
    if (Math.abs(x - last.x) * travel > 0.01) moves.push({ at, x })
  }
  return moves
}
