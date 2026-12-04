import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { readLibrary } from "../../../../packages/clipper/src/library"

const root = await mkdtemp(join(tmpdir(), "clip-library-"))
afterAll(() => rm(root, { force: true, recursive: true }))

const save = async (dir: string, meta: string | null, video = true) => {
  await mkdir(join(root, dir), { recursive: true })
  if (meta !== null) await Bun.write(join(root, dir, "meta.json"), meta)
  if (video) await Bun.write(join(root, dir, "clip.mp4"), "video")
}

describe("readLibrary", () => {
  test("lists every saved clip by its path under the root", async () => {
    await save("twitch-xqc/2026-11-03_14-22-05", JSON.stringify({ channel: "xqc" }))
    await save("kick-xqc/2026-11-03_15-00-00", JSON.stringify({ channel: "xqc" }))
    await save("kick-xqc/no-video", JSON.stringify({ channel: "xqc" }), false)
    await save("kick-xqc/broken", "{not json")
    await save("kick-xqc/.segments", null)

    const clips = await readLibrary(root)
    expect(clips.map((c) => c.fileKey)).toEqual([
      "kick-xqc/2026-11-03_15-00-00/clip.mp4",
      "twitch-xqc/2026-11-03_14-22-05/clip.mp4",
    ])
    expect(clips[0]!.meta.channel).toBe("xqc")
    expect(clips[0]!.savedAt).toBeGreaterThan(0)
  })

  test("answers nothing for a folder that does not exist", async () => {
    expect(await readLibrary(join(root, "missing"))).toEqual([])
  })
})
