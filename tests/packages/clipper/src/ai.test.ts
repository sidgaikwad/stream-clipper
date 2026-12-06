import { describe, expect, test } from "bun:test"

import { readAnswer } from "../../../../packages/clipper/src/ai"

const output = (result: object) => JSON.stringify({ is_error: false, ...result })

describe("readAnswer", () => {
  test("takes the structured answer, or the result when it is JSON", () => {
    expect(readAnswer(output({ result: "", structured_output: { color: "blue" } }))).toEqual({
      color: "blue",
    })
    expect(readAnswer(output({ result: '{"color":"red"}' }))).toEqual({ color: "red" })
  })

  test("an answer in words says so with its opening words, not as a JSON parse error", () => {
    expect(() =>
      readAnswer(output({ result: "I understand you need the structured output, but I cannot." })),
    ).toThrow(
      'claude: answered in words, not the shape asked for: "I understand you need the structured output, but I cannot."',
    )
    expect(() => readAnswer(output({ result: `I ${"x".repeat(200)}` }))).toThrow(/\.\.\."$/)
  })

  test("an error from the CLI keeps its own message", () => {
    expect(() =>
      readAnswer(JSON.stringify({ is_error: true, result: "Invalid API key, run /login" })),
    ).toThrow("claude: Invalid API key, run /login")
  })
})
