import { dirname, join } from "node:path"

import type { ViralMeta } from "@packages/clipper"
import { env } from "@packages/env/api-hono"

import { viralFolderOfClip } from "@/lib/viral"

// Beside the clips folder, where `bun run viral` also saves by default.
export const viralDir = () => join(dirname(env.CLIPS_DIR ?? "."), "viral")

// The breakdown of the viral clip a copy in the clips was made from, read fresh so one written after the copy counts. Null for any other clip, or once the viral clip is gone or has none.
export const viralStoryOfClip = async (fileKey: string) => {
  const folder = viralFolderOfClip(fileKey)
  if (!folder) return null
  const meta = (await Bun.file(join(viralDir(), folder, "viral.json"))
    .json()
    .catch(() => null)) as ViralMeta | null
  return meta?.story ?? null
}
