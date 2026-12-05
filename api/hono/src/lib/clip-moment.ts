import { stat } from "node:fs/promises"

import { loadEngine } from "@/lib/short-runner"

export type ClipMoment = {
  durationMs: number
  peakMs: number
}

declare global {
  var clipMoments: Map<string, { mtimeMs: number; moment: ClipMoment }> | undefined
}

const moments = (globalThis.clipMoments ??= new Map())

// Where a clip's moment is, found the way a render finds it, read once per file and kept until the file changes.
export const clipMoment = async (id: string, file: string): Promise<ClipMoment> => {
  const { mtimeMs } = await stat(file)
  const kept = moments.get(id)
  if (kept && kept.mtimeMs === mtimeMs) return kept.moment
  const engine = await loadEngine()
  const found = await engine.findMoment(file)
  const moment = { durationMs: Math.round(found.durationMs), peakMs: Math.round(found.peakMs) }
  moments.set(id, { mtimeMs, moment })
  return moment
}
