export const MAX_CAPTION = 2200
export const MAX_HASHTAGS = 30
export const MAX_MENTIONS = 20

export const hashtagCount = (caption: string) =>
  (caption.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).length

// The same checks the API makes, so the dialog can say what is wrong before sending.
export function captionProblem(caption: string): string | null {
  if ([...caption].length > MAX_CAPTION) return `Keep the caption to ${MAX_CAPTION} characters.`
  if (hashtagCount(caption) > MAX_HASHTAGS)
    return `Instagram allows at most ${MAX_HASHTAGS} hashtags.`
  if ((caption.match(/@[\w.]+/g) ?? []).length > MAX_MENTIONS) {
    return `Instagram allows at most ${MAX_MENTIONS} @mentions.`
  }
  return null
}

// A caption from the suggestion written for YouTube: its title as the opening line, then its description, with the Shorts hashtag swapped for the Reels one.
export function captionFromSuggestion(suggestion: { description: string; title: string }): string {
  const opening = suggestion.title.replace(/\s*#shorts\b/gi, "").trim()
  const body = suggestion.description.replace(/#shorts\b/gi, "#reels").trim()
  return [opening, body].filter(Boolean).join("\n\n")
}

// What the row under a Short says about one of its Reels.
export function postLine(post: {
  cover: "sent" | "unreachable" | null
  error: string | null
  progress: string | null
  status: "done" | "failed" | "queued" | "running"
  username: string
}): string {
  if (post.status === "queued") return `Waiting to post to @${post.username}`
  if (post.status === "running") {
    return `Posting to @${post.username}: ${post.progress ? post.progress.toLowerCase() : "starting"}`
  }
  if (post.status === "failed") {
    return `Reel on @${post.username} failed: ${post.error ? post.error : "unknown error"}`
  }
  return `Reel on @${post.username}${coverNote(post.cover)}`
}

// What became of the Short's chosen thumbnail as the Reel's cover.
const coverNote = (cover: "sent" | "unreachable" | null) =>
  cover === "sent"
    ? ", with the chosen thumbnail as its cover"
    : cover === "unreachable"
      ? ". Instagram picked the cover: it only takes one from a public link, and this server has no public address"
      : ""

// The message the API's callback leaves in the address after connecting, read once and then cleared.
export function instagramConnectResult(search: string): { message: string; ok: boolean } | null {
  const params = new URLSearchParams(search)
  const state = params.get("instagram")
  if (state === "connected") {
    const account = params.get("account")
    return { message: account ? `Connected ${account}` : "Instagram connected", ok: true }
  }
  if (state === "error") {
    const message = params.get("message")
    return { message: message ? message : "Could not connect Instagram", ok: false }
  }
  return null
}
