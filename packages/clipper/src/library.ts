import { stat } from "node:fs/promises"
import { dirname, join } from "node:path"

import type { ClipMeta } from "@/output"

export type StoredClip = {
  fileKey: string
  meta: ClipMeta
  savedAt: number
}

const CLIP_FILE = "clip.mp4"

export const readLibrary = async (root: string): Promise<StoredClip[]> => {
  const clips: StoredClip[] = []
  if (!(await stat(root).catch(() => null))) return clips
  for await (const path of new Bun.Glob("*/*/meta.json").scan({ cwd: root })) {
    const dir = dirname(path).replaceAll("\\", "/")
    const fileKey = `${dir}/${CLIP_FILE}`
    if (!(await Bun.file(join(root, fileKey)).exists())) continue
    try {
      const meta = (await Bun.file(join(root, path)).json()) as ClipMeta
      const { mtimeMs } = await stat(join(root, path))
      clips.push({ fileKey, meta, savedAt: mtimeMs })
    } catch {
      continue
    }
  }
  return clips.sort((a, b) => a.fileKey.localeCompare(b.fileKey))
}
