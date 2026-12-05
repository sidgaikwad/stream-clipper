import { describe, expect, test } from "bun:test"

import {
  boxBetween,
  deleteShortsWarning,
  draftProblem,
  isFacecamBox,
  moveEntry,
  SHORT_TEMPLATES,
  shortOrders,
  suggestedTitle,
  templateOf,
  toShortOrder,
} from "../../../../../web/next/src/lib/shorts"

const draft = {
  background: "",
  entryCount: 6,
  facecam: false,
  template: "float" as const,
  title: "Top 6",
}

describe("draftProblem", () => {
  test("lets a complete draft through", () => {
    expect(draftProblem(draft, [])).toBeNull()
    expect(draftProblem({ ...draft, entryCount: 1, template: "full" }, [])).toBeNull()
    expect(
      draftProblem({ ...draft, background: "game.mp4", entryCount: 1, template: "split" }, [
        "game.mp4",
      ]),
    ).toBeNull()
  })

  test("names what is missing", () => {
    expect(draftProblem({ ...draft, entryCount: 1 }, [])).toBe("Add at least 2 clips.")
    expect(draftProblem({ ...draft, entryCount: 11 }, [])).toBe(
      "A countdown takes at most 10 clips.",
    )
    expect(draftProblem({ ...draft, entryCount: 0, template: "full" }, [])).toBe("Add a clip.")
    expect(draftProblem({ ...draft, entryCount: 2, template: "full" }, [])).toBe(
      "This template takes exactly 1 clip.",
    )
    expect(draftProblem({ ...draft, title: " " }, [])).toBe("Give the Short a title.")
  })

  test("takes exactly two clips for a versus, and no title", () => {
    const versus = { ...draft, entryCount: 2, template: "versus" as const, title: "" }
    expect(draftProblem(versus, [])).toBeNull()
    expect(draftProblem({ ...versus, entryCount: 1 }, [])).toBe("Add 2 clips.")
    expect(draftProblem({ ...versus, entryCount: 3 }, [])).toBe("A versus takes exactly 2 clips.")
  })

  test("takes one clip and a title for a smart crop", () => {
    const smart = { ...draft, entryCount: 1, template: "smart" as const, title: "She saw it" }
    expect(draftProblem(smart, [])).toBeNull()
    expect(draftProblem({ ...smart, title: "" }, [])).toBe("Give the Short a title.")
    expect(draftProblem({ ...smart, entryCount: 2 }, [])).toBe(
      "This template takes exactly 1 clip.",
    )
  })

  test("needs the camera marked for a facecam stack, and no title", () => {
    const stack = { ...draft, entryCount: 1, template: "facecam" as const, title: "" }
    expect(draftProblem(stack, [])).toBe("Mark where the streamer's camera is.")
    expect(draftProblem({ ...stack, facecam: true }, [])).toBeNull()
  })

  test("takes 2 to 4 clips for a story", () => {
    const story = { ...draft, template: "story" as const, title: "Wait for it" }
    expect(draftProblem({ ...story, entryCount: 3 }, [])).toBeNull()
    expect(draftProblem({ ...story, entryCount: 1 }, [])).toBe("Add at least 2 clips.")
    expect(draftProblem({ ...story, entryCount: 5 }, [])).toBe("A story takes at most 4 clips.")
  })

  test("asks for background footage on the split template, and needs no title there", () => {
    const split = { ...draft, entryCount: 1, template: "split" as const, title: "" }
    expect(draftProblem(split, [])).toBe("Put a gameplay video in the backgrounds folder first.")
    expect(draftProblem(split, ["game.mp4"])).toBe("Pick the background footage.")
    expect(draftProblem({ ...split, background: "game.mp4" }, ["game.mp4"])).toBeNull()
  })
})

describe("suggestedTitle", () => {
  test("counts the clips for a countdown and leaves the others blank", () => {
    expect(suggestedTitle("float", 6)).toBe("Top 6 moments this week")
    expect(suggestedTitle("top", 0)).toBe("Top 2 moments this week")
    expect(suggestedTitle("full", 1)).toBe("")
  })
})

describe("moveEntry", () => {
  test("moves one entry and leaves the input untouched", () => {
    const entries = ["a", "b", "c"]
    expect(moveEntry(entries, 2, 0)).toEqual(["c", "a", "b"])
    expect(moveEntry(entries, 0, 1)).toEqual(["b", "a", "c"])
    expect(entries).toEqual(["a", "b", "c"])
  })

  test("ignores a move that goes nowhere", () => {
    const entries = ["a", "b"]
    expect(moveEntry(entries, 0, -1)).toBe(entries)
    expect(moveEntry(entries, 1, 2)).toBe(entries)
    expect(moveEntry(entries, 1, 1)).toBe(entries)
  })
})

describe("templateOf", () => {
  test("finds every template by its id", () => {
    for (const template of SHORT_TEMPLATES) expect(templateOf(template.id)).toBe(template)
  })
})

describe("shortOrders", () => {
  test("offers Most hyped only on the hyped list", () => {
    expect(shortOrders(true).map(([, label]) => label)).toContain("Most hyped")
    expect(shortOrders(false).map(([, label]) => label)).not.toContain("Most hyped")
  })

  test("reads each order and falls back to newest", () => {
    expect(toShortOrder("title-asc")).toEqual({ dir: "asc", sort: "title" })
    expect(toShortOrder("nonsense")).toEqual({ dir: "desc", sort: "createdAt" })
  })
})

describe("deleteShortsWarning", () => {
  test("says posts stay up", () => {
    expect(deleteShortsWarning(1)).toContain("stays up")
    expect(deleteShortsWarning(4)).toContain("Posts already on YouTube or Instagram stay up")
  })
})

describe("boxBetween", () => {
  test("is the same box whichever way it was dragged", () => {
    const box = { height: 0.25, width: 0.25, x: 0.5, y: 0.5 }
    expect(boxBetween({ x: 0.5, y: 0.5 }, { x: 0.75, y: 0.75 })).toEqual(box)
    expect(boxBetween({ x: 0.75, y: 0.75 }, { x: 0.5, y: 0.5 })).toEqual(box)
  })

  test("stops at the edges of the frame", () => {
    expect(boxBetween({ x: 0.75, y: 0.5 }, { x: 1.4, y: -0.2 })).toEqual({
      height: 0.5,
      width: 0.25,
      x: 0.75,
      y: 0,
    })
  })
})

describe("isFacecamBox", () => {
  test("takes a stray click for no box", () => {
    expect(isFacecamBox({ height: 0.3, width: 0.25, x: 0.7, y: 0.6 })).toBe(true)
    expect(isFacecamBox({ height: 0.01, width: 0.3, x: 0.7, y: 0.6 })).toBe(false)
  })
})
