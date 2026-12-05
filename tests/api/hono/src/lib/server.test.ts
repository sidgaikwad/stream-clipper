import { describe, expect, test } from "bun:test"

import { createServer, IDLE_TIMEOUT_SECONDS } from "../../../../../api/hono/src/lib/server"

const app = { fetch: () => new Response("ok") } as unknown as Parameters<typeof createServer>[0]

describe("createServer", () => {
  test("keeps a slow request open past Bun's 10s idle default, at Bun's 255s maximum", () => {
    const server = createServer(app) as { idleTimeout?: number }
    expect(IDLE_TIMEOUT_SECONDS).toBe(255)
    expect(server.idleTimeout).toBe(IDLE_TIMEOUT_SECONDS)
  })
})
