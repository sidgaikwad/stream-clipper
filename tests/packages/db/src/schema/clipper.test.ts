import { describe, expect, test } from "bun:test"

import { channel } from "../../../../../packages/db/src/schema/clipper"

describe("channel.facecam", () => {
  test("is a jsonb column, null until a box is marked", () => {
    expect(channel.facecam.getSQLType()).toBe("jsonb")
    expect(channel.facecam.notNull).toBe(false)
  })

  test("hands the box to the driver as an object, so it is not stored as a JSON string", () => {
    const box = { height: 0.32, width: 0.26, x: 0.72, y: 0.65 }
    expect(channel.facecam.mapToDriverValue(box)).toBe(box)
  })
})
