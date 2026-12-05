import { describe, expect, test } from "bun:test"

import { facecamSchema } from "../../../../../api/hono/src/lib/facecam"

describe("facecamSchema", () => {
  test("takes a box inside the frame", () => {
    expect(facecamSchema.safeParse({ height: 0.3, width: 0.25, x: 0.72, y: 0.65 }).success).toBe(
      true,
    )
    expect(facecamSchema.safeParse({ height: 0.3, width: 0.3, x: 0.7, y: 0.7 }).success).toBe(true)
  })

  test("refuses a box past the edge or too small to cut out", () => {
    expect(facecamSchema.safeParse({ height: 0.3, width: 0.4, x: 0.72, y: 0.65 }).success).toBe(
      false,
    )
    expect(facecamSchema.safeParse({ height: 0.01, width: 0.25, x: 0.1, y: 0.1 }).success).toBe(
      false,
    )
    expect(facecamSchema.safeParse({ height: 0.3, width: 0.25, x: -0.1, y: 0.1 }).success).toBe(
      false,
    )
  })
})
