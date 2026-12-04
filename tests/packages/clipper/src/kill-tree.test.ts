import { describe, expect, test } from "bun:test"

import { killTree } from "../../../../packages/clipper/src/vod"

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe("killTree", () => {
  test("stops a process and the child it started", async () => {
    const parent = Bun.spawn(["sh", "-c", "sleep 30 & echo $!; wait"], { stdout: "pipe" })
    const reader = parent.stdout.getReader()
    const child = Number(new TextDecoder().decode((await reader.read()).value).trim())
    expect(alive(parent.pid)).toBe(true)
    expect(alive(child)).toBe(true)

    killTree(parent.pid)
    await parent.exited
    await Bun.sleep(100)

    expect(alive(child)).toBe(false)
  })

  test("does nothing for a process that is already gone", () => {
    expect(() => killTree(2 ** 30)).not.toThrow()
  })
})
