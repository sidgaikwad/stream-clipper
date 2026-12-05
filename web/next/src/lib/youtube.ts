export type YoutubePrivacy = "private" | "public" | "unlisted"

export const PRIVACY_LABELS: Record<YoutubePrivacy, string> = {
  private: "Private",
  public: "Public",
  unlisted: "Unlisted",
}

export const MAX_TITLE = 100
export const MAX_DESCRIPTION = 5000

export const MAX_TAGS_LENGTH = 500

// Tags as typed in one field, comma separated.
export function parseTags(text: string): string[] {
  const tags: string[] = []
  for (const part of text.split(",")) {
    const tag = part.trim().replace(/^#/, "").replace(/\s+/g, " ")
    if (tag && !tags.some((existing) => existing.toLowerCase() === tag.toLowerCase()))
      tags.push(tag)
  }
  return tags
}

// The length YouTube counts: commas between tags, and two quotes around a tag with a space.
export function tagsLength(tags: string[]): number {
  return tags.reduce(
    (total, tag, index) => total + tag.length + (tag.includes(" ") ? 2 : 0) + (index ? 1 : 0),
    0,
  )
}

// The same checks the API makes, so the dialog can say what is wrong before sending.
export function uploadTextProblem(
  title: string,
  description: string,
  tags: string[] = [],
): string | null {
  if (!title.trim()) return "Give the video a title."
  if ([...title].length > MAX_TITLE) return `Keep the title to ${MAX_TITLE} characters.`
  if (new TextEncoder().encode(description).length > MAX_DESCRIPTION) {
    return `Keep the description to ${MAX_DESCRIPTION} bytes.`
  }
  if (tagsLength(tags) > MAX_TAGS_LENGTH) {
    return `Keep the tags to ${MAX_TAGS_LENGTH} characters in all.`
  }
  if (/[<>]/.test(title) || /[<>]/.test(description) || tags.some((tag) => /[<>]/.test(tag))) {
    return "YouTube does not allow < or > here."
  }
  return null
}

// A Short's title as a starting point, with the tag that helps YouTube file it as a Short, kept inside the limit.
export function suggestedUploadTitle(title: string): string {
  const base = title.trim() ? title.trim() : "Stream moment"
  const tagged = /#shorts\b/i.test(base) ? base : `${base} #shorts`
  return [...tagged].length > MAX_TITLE ? [...base].slice(0, MAX_TITLE).join("") : tagged
}

// What the row under a Short says about one of its uploads.
export function uploadLine(upload: {
  channelTitle: string
  error: string | null
  privacy: YoutubePrivacy | null
  requestedPrivacy: YoutubePrivacy
  status: "done" | "failed" | "queued" | "running"
}): string {
  if (upload.status === "queued") return `Waiting to upload to ${upload.channelTitle}`
  if (upload.status === "running") return `Uploading to ${upload.channelTitle}`
  if (upload.status === "failed") {
    return `Upload to ${upload.channelTitle} failed: ${upload.error ? upload.error : "unknown error"}`
  }
  const privacy = upload.privacy ? upload.privacy : upload.requestedPrivacy
  const held =
    privacy !== upload.requestedPrivacy
      ? " (YouTube kept it private until your project is audited)"
      : ""
  return `On ${upload.channelTitle}, ${PRIVACY_LABELS[privacy].toLowerCase()}${held}`
}

// What became of the Short's chosen thumbnail on an upload.
export function thumbnailNote(thumbnail: {
  error: string | null
  status: "failed" | "set" | "waiting"
}): string {
  if (thumbnail.status === "waiting")
    return "Thumbnail goes up once YouTube has processed the video."
  if (thumbnail.status === "set") return "Thumbnail set."
  return `Thumbnail not set: ${thumbnail.error ? thumbnail.error : "unknown error"}`
}

// The message the API's callback leaves in the address after connecting, read once and then cleared.
export function connectResult(search: string): { message: string; ok: boolean } | null {
  const params = new URLSearchParams(search)
  const state = params.get("youtube")
  if (state === "connected") {
    const channel = params.get("channel")
    return { message: channel ? `Connected ${channel}` : "Channel connected", ok: true }
  }
  if (state === "error") {
    const message = params.get("message")
    return { message: message ? message : "Could not connect the channel", ok: false }
  }
  return null
}
