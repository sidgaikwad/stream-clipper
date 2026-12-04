// The Google endpoints, the scopes and the pure shapes of a YouTube upload. Everything that talks to Google goes through `google` below, so a test can swap the fetch.

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
export const YOUTUBE_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"
export const YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"

// Upload a video, and read which channel the account picked. Nothing that can delete or edit existing videos.
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.upload",
]

export const YOUTUBE_PRIVACY = ["private", "public", "unlisted"] as const
export type YoutubePrivacy = (typeof YOUTUBE_PRIVACY)[number]

// Gaming. YouTube asks for a category on every upload; a streamer clip belongs here more often than not.
export const DEFAULT_CATEGORY = "20"

export const MAX_TITLE = 100
export const MAX_DESCRIPTION = 5000

export type OAuthClient = { clientId: string; clientSecret: string; redirectUri: string }

// The consent page. offline and consent together make Google return a refresh token every time, not only on the first connect, which is what lets a channel be connected again after it was removed.
export const authorizeUrl = ({ clientId, redirectUri }: OAuthClient, state: string) => {
  const url = new URL(GOOGLE_AUTH_URL)
  url.searchParams.set("access_type", "offline")
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("include_granted_scopes", "true")
  url.searchParams.set("prompt", "consent select_account")
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", YOUTUBE_SCOPES.join(" "))
  url.searchParams.set("state", state)
  return url.toString()
}

// YouTube refuses a title or description with angle brackets, and counts the title in characters.
// YouTube counts the tags together, commas included, and a tag with a space as two characters more for its quotes.
export const MAX_TAGS_LENGTH = 500

export const tagsLength = (tags: string[]) =>
  tags.reduce(
    (total, tag, index) => total + tag.length + (tag.includes(" ") ? 2 : 0) + (index ? 1 : 0),
    0,
  )

export const uploadTextProblem = (title: string, description: string, tags: string[] = []) => {
  if (!title.trim()) return "Give the video a title."
  if ([...title].length > MAX_TITLE) return `Keep the title to ${MAX_TITLE} characters.`
  if (new TextEncoder().encode(description).length > MAX_DESCRIPTION) {
    return `Keep the description to ${MAX_DESCRIPTION} bytes.`
  }
  if (tagsLength(tags) > MAX_TAGS_LENGTH)
    return `Keep the tags to ${MAX_TAGS_LENGTH} characters in all.`
  if (/[<>]/.test(title) || /[<>]/.test(description) || tags.some((tag) => /[<>]/.test(tag))) {
    return "YouTube does not allow < or > here."
  }
  return null
}

export const uploadMetadata = (input: {
  description: string
  privacy: YoutubePrivacy
  tags?: string[]
  title: string
}) => ({
  snippet: {
    categoryId: DEFAULT_CATEGORY,
    description: input.description,
    ...(input.tags?.length ? { tags: input.tags } : {}),
    title: input.title.trim(),
  },
  status: { privacyStatus: input.privacy, selfDeclaredMadeForKids: false },
})

export const videoUrl = (videoId: string) => `https://www.youtube.com/shorts/${videoId}`

// Google's error body, in one line: an OAuth failure has `error_description`, an API failure `error.message`.
export const googleError = async (response: Response, what: string) => {
  const text = await response.text()
  let detail = text.slice(0, 300)
  try {
    const body = JSON.parse(text) as {
      error?: string | { message?: string }
      error_description?: string
    }
    if (body.error_description) detail = body.error_description
    else if (typeof body.error === "object" && body.error.message) detail = body.error.message
    else if (typeof body.error === "string") detail = body.error
  } catch {
    detail = text.slice(0, 300)
  }
  return new Error(`${what} failed (${response.status}): ${detail ? detail : response.statusText}`)
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export const google = { fetch: ((input, init) => fetch(input, init)) as Fetch }

const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString()

export const exchangeCode = async (client: OAuthClient, code: string) => {
  const response = await google.fetch(GOOGLE_TOKEN_URL, {
    body: form({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: client.redirectUri,
    }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  })
  if (!response.ok) throw await googleError(response, "Connecting to Google")
  const body = (await response.json()) as { access_token?: string; refresh_token?: string }
  if (!body.access_token || !body.refresh_token) {
    throw new Error(
      "Google did not grant offline access. Remove the app from your Google account and connect again.",
    )
  }
  return { accessToken: body.access_token, refreshToken: body.refresh_token }
}

export const refreshAccess = async (client: OAuthClient, refreshToken: string) => {
  const response = await google.fetch(GOOGLE_TOKEN_URL, {
    body: form({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  })
  if (!response.ok) throw await googleError(response, "Refreshing the YouTube connection")
  const body = (await response.json()) as { access_token?: string }
  if (!body.access_token) throw new Error("Google returned no access token.")
  return body.access_token
}

// The channel the account chose on the consent page. A Google account with brand channels picks one of them there.
export const myChannel = async (accessToken: string) => {
  const url = new URL(YOUTUBE_CHANNELS_URL)
  url.searchParams.set("mine", "true")
  url.searchParams.set("part", "snippet")
  const response = await google.fetch(url, { headers: { authorization: `Bearer ${accessToken}` } })
  if (!response.ok) throw await googleError(response, "Reading the YouTube channel")
  const body = (await response.json()) as {
    items?: { id: string; snippet?: { title?: string } }[]
  }
  const channel = body.items?.[0]
  if (!channel)
    throw new Error("This Google account has no YouTube channel yet. Create one on YouTube first.")
  return {
    channelId: channel.id,
    title: channel.snippet?.title ? channel.snippet.title : channel.id,
  }
}

export const revokeToken = async (token: string) => {
  await google
    .fetch(GOOGLE_REVOKE_URL, {
      body: form({ token }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
    })
    .catch(() => undefined)
}

// A resumable upload in its two steps: open a session with the metadata, then send the file to the address it returns.
export const uploadVideo = async (input: {
  accessToken: string
  description: string
  file: Blob
  privacy: YoutubePrivacy
  signal?: AbortSignal
  tags?: string[]
  title: string
}) => {
  const url = new URL(YOUTUBE_UPLOAD_URL)
  url.searchParams.set("part", "snippet,status")
  url.searchParams.set("uploadType", "resumable")
  const session = await google.fetch(url, {
    body: JSON.stringify(uploadMetadata(input)),
    headers: {
      authorization: `Bearer ${input.accessToken}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-length": String(input.file.size),
      "x-upload-content-type": "video/mp4",
    },
    method: "POST",
    signal: input.signal,
  })
  if (!session.ok) throw await googleError(session, "Starting the upload")
  const location = session.headers.get("location")
  if (!location) throw new Error("YouTube did not return an upload address.")
  const sent = await google.fetch(location, {
    body: input.file,
    headers: { "content-type": "video/mp4" },
    method: "PUT",
    signal: input.signal,
  })
  if (!sent.ok) throw await googleError(sent, "Uploading the video")
  const video = (await sent.json()) as { id?: string; status?: { privacyStatus?: string } }
  if (!video.id) throw new Error("YouTube accepted the file but returned no video id.")
  const privacy = YOUTUBE_PRIVACY.find((value) => value === video.status?.privacyStatus)
  return { privacy: privacy ?? input.privacy, videoId: video.id }
}
