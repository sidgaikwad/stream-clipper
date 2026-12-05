import { describe, expect, test } from "bun:test"

import {
  captionFromSuggestion,
  captionProblem,
  hashtagCount,
  instagramConnectResult,
  postLine,
} from "../../../../../web/next/src/lib/instagram"

describe("captionProblem", () => {
  test("matches what the API refuses", () => {
    expect(captionProblem("Swarmed #reels")).toBeNull()
    expect(captionProblem("x".repeat(2201))).toBe("Keep the caption to 2200 characters.")
    expect(captionProblem(Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" "))).toBe(
      "Instagram allows at most 30 hashtags.",
    )
    expect(hashtagCount("#a #b c#d")).toBe(3)
  })
})

describe("captionFromSuggestion", () => {
  test("opens with the title and swaps the Shorts hashtag for the Reels one", () => {
    expect(
      captionFromSuggestion({
        description: "Chat lost it.\n\nWatch them live:\nxqc: https://kick.com/xqc\n\n#shorts #xqc",
        title: "xQc did not see that coming #shorts",
      }),
    ).toBe(
      "xQc did not see that coming\n\nChat lost it.\n\nWatch them live:\nxqc: https://kick.com/xqc\n\n#reels #xqc",
    )
  })
})

describe("postLine", () => {
  const post = {
    cover: null,
    error: null,
    progress: null,
    status: "queued" as const,
    username: "clips",
  }

  test("follows a Reel through its states", () => {
    expect(postLine(post)).toBe("Waiting to post to @clips")
    expect(
      postLine({ ...post, progress: "Instagram is processing the video", status: "running" }),
    ).toBe("Posting to @clips: instagram is processing the video")
    expect(postLine({ ...post, error: "Invalid token", status: "failed" })).toBe(
      "Reel on @clips failed: Invalid token",
    )
    expect(postLine({ ...post, status: "done" })).toBe("Reel on @clips")
  })

  test("says whether the chosen thumbnail became the cover", () => {
    expect(postLine({ ...post, cover: "sent", status: "done" })).toBe(
      "Reel on @clips, with the chosen thumbnail as its cover",
    )
    expect(postLine({ ...post, cover: "unreachable", status: "done" })).toBe(
      "Reel on @clips. Instagram picked the cover: it only takes one from a public link, and this server has no public address",
    )
  })
})

describe("instagramConnectResult", () => {
  test("reads the callback's message and ignores YouTube's", () => {
    expect(instagramConnectResult("?instagram=connected&account=clips")).toEqual({
      message: "Connected clips",
      ok: true,
    })
    expect(
      instagramConnectResult("?instagram=error&message=Facebook+access+was+not+granted."),
    ).toEqual({ message: "Facebook access was not granted.", ok: false })
    expect(instagramConnectResult("?youtube=connected&channel=x")).toBeNull()
  })
})
