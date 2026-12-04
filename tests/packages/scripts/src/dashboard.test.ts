import { describe, expect, test } from "bun:test"

import { portOf } from "../../../../packages/scripts/src/dashboard"

describe("portOf", () => {
  test("reads the port a URL names", () => {
    expect(portOf("http://localhost:4310", 4000)).toBe(4310)
    expect(portOf("http://localhost:3310/", 3000)).toBe(3310)
  })

  test("falls back when the URL is missing, unreadable, or leaves the port implicit", () => {
    expect(portOf(undefined, 4000)).toBe(4000)
    expect(portOf("", 4000)).toBe(4000)
    expect(portOf("not a url", 4000)).toBe(4000)
    expect(portOf("https://api.example.com", 4000)).toBe(4000)
  })
})
