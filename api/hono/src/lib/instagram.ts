// The Meta endpoints and the pure shapes of posting a Reel through the Instagram API with Facebook Login. Everything that talks to Meta goes through `meta` below, so a test can swap the fetch.

export const GRAPH_VERSION = "v27.0"
export const GRAPH_URL = `https://graph.facebook.com/${GRAPH_VERSION}`
export const DIALOG_URL = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`
export const RUPLOAD_URL = `https://rupload.facebook.com/ig-api-upload/${GRAPH_VERSION}`

// Read the Pages and the Instagram account linked to each, and publish to it. Nothing that reads messages, comments or ads.
export const INSTAGRAM_SCOPES = [
  "business_management",
  "instagram_basic",
  "instagram_content_publish",
  "pages_read_engagement",
  "pages_show_list",
]

export const MAX_CAPTION = 2200
export const MAX_HASHTAGS = 30
export const MAX_MENTIONS = 20

export type MetaApp = { appId: string; appSecret: string; redirectUri: string }

// The Facebook Login dialog, in its Instagram onboarding form so a person can link a Page and an Instagram account on the way.
export const authorizeUrl = ({ appId, redirectUri }: MetaApp, state: string) => {
  const url = new URL(DIALOG_URL)
  url.searchParams.set("client_id", appId)
  url.searchParams.set("display", "page")
  url.searchParams.set("extras", JSON.stringify({ setup: { channel: "IG_API_ONBOARDING" } }))
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", INSTAGRAM_SCOPES.join(","))
  url.searchParams.set("state", state)
  return url.toString()
}

export const captionProblem = (caption: string) => {
  if ([...caption].length > MAX_CAPTION) return `Keep the caption to ${MAX_CAPTION} characters.`
  if ((caption.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).length > MAX_HASHTAGS) {
    return `Instagram allows at most ${MAX_HASHTAGS} hashtags.`
  }
  if ((caption.match(/@[\w.]+/g) ?? []).length > MAX_MENTIONS) {
    return `Instagram allows at most ${MAX_MENTIONS} @mentions.`
  }
  return null
}

// Meta's error body in one line: the message meant for people when there is one, else the developer one.
export const graphError = async (response: Response, what: string) => {
  const text = await response.text()
  let detail = text.slice(0, 300)
  try {
    const body = JSON.parse(text) as {
      debug_info?: { message?: string }
      error?: { error_user_msg?: string; message?: string }
    }
    detail = body.error?.error_user_msg ?? body.error?.message ?? body.debug_info?.message ?? detail
  } catch {
    detail = text.slice(0, 300)
  }
  return new Error(`${what} failed (${response.status}): ${detail ? detail : response.statusText}`)
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export const meta = { fetch: ((input, init) => fetch(input, init)) as Fetch }

const graph = async <T>(path: string, params: Record<string, string>, what: string) => {
  const url = new URL(`${GRAPH_URL}${path}`)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  const response = await meta.fetch(url)
  if (!response.ok) throw await graphError(response, what)
  return (await response.json()) as T
}

const post = async <T>(
  path: string,
  params: Record<string, string>,
  what: string,
  signal?: AbortSignal,
) => {
  const response = await meta.fetch(`${GRAPH_URL}${path}`, {
    body: new URLSearchParams(params).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
    signal,
  })
  if (!response.ok) throw await graphError(response, what)
  return (await response.json()) as T
}

// The code from the dialog, traded for a short-lived user token and then for a long-lived one, about 60 days.
export const exchangeCode = async (app: MetaApp, code: string) => {
  const short = await graph<{ access_token?: string }>(
    "/oauth/access_token",
    {
      client_id: app.appId,
      client_secret: app.appSecret,
      code,
      redirect_uri: app.redirectUri,
    },
    "Connecting to Facebook",
  )
  if (!short.access_token) throw new Error("Facebook returned no access token.")
  const long = await graph<{ access_token?: string }>(
    "/oauth/access_token",
    {
      client_id: app.appId,
      client_secret: app.appSecret,
      fb_exchange_token: short.access_token,
      grant_type: "fb_exchange_token",
    },
    "Extending the Facebook connection",
  )
  if (!long.access_token) throw new Error("Facebook returned no long-lived token.")
  return long.access_token
}

export type LinkedAccount = { accessToken: string; igUserId: string; username: string }

// Every Instagram professional account linked to a Page the person manages. Each Page's token comes from the long-lived user token, which is what makes it one that does not expire.
export const linkedAccounts = async (userToken: string): Promise<LinkedAccount[]> => {
  const pages = await graph<{
    data?: {
      access_token?: string
      instagram_business_account?: { id: string; username?: string }
    }[]
  }>(
    "/me/accounts",
    {
      access_token: userToken,
      fields: "id,name,access_token,instagram_business_account{id,username}",
    },
    "Reading your Facebook Pages",
  )
  return (pages.data ?? []).flatMap((page) =>
    page.access_token && page.instagram_business_account
      ? [
          {
            accessToken: page.access_token,
            igUserId: page.instagram_business_account.id,
            username: page.instagram_business_account.username
              ? page.instagram_business_account.username
              : page.instagram_business_account.id,
          },
        ]
      : [],
  )
}

export type ContainerStatus = "ERROR" | "EXPIRED" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED"

// A resumable Reel in its steps: open a container with the caption, send the bytes to it, wait for Instagram to process them, publish, and read back the link.
export const createReelContainer = async (input: {
  accessToken: string
  caption: string
  // A public link to the cover image, which Instagram fetches itself; without one it takes a frame of the video.
  coverUrl?: string
  igUserId: string
  signal?: AbortSignal
}) => {
  const body = await post<{ id?: string; uri?: string }>(
    `/${input.igUserId}/media`,
    {
      access_token: input.accessToken,
      caption: input.caption,
      ...(input.coverUrl ? { cover_url: input.coverUrl } : {}),
      media_type: "REELS",
      upload_type: "resumable",
    },
    "Starting the Reel",
    input.signal,
  )
  if (!body.id) throw new Error("Instagram did not return a container for the Reel.")
  return { containerId: body.id, uploadUrl: body.uri ? body.uri : `${RUPLOAD_URL}/${body.id}` }
}

export const uploadReelBytes = async (input: {
  accessToken: string
  file: Blob
  signal?: AbortSignal
  uploadUrl: string
}) => {
  const response = await meta.fetch(input.uploadUrl, {
    body: input.file,
    headers: {
      authorization: `OAuth ${input.accessToken}`,
      file_size: String(input.file.size),
      offset: "0",
    },
    method: "POST",
    signal: input.signal,
  })
  if (!response.ok) throw await graphError(response, "Uploading the video")
  const body = (await response.json()) as { success?: boolean }
  if (!body.success) throw new Error("Instagram did not confirm the upload.")
}

export const containerStatus = async (accessToken: string, containerId: string) => {
  const body = await graph<{ status?: string; status_code?: ContainerStatus }>(
    `/${containerId}`,
    { access_token: accessToken, fields: "status,status_code" },
    "Checking the Reel",
  )
  return { detail: body.status ?? null, status: body.status_code ?? "IN_PROGRESS" }
}

export const publishContainer = async (input: {
  accessToken: string
  containerId: string
  igUserId: string
  signal?: AbortSignal
}) => {
  const body = await post<{ id?: string }>(
    `/${input.igUserId}/media_publish`,
    { access_token: input.accessToken, creation_id: input.containerId },
    "Publishing the Reel",
    input.signal,
  )
  if (!body.id) throw new Error("Instagram did not return the published Reel.")
  return body.id
}

export const permalinkOf = async (accessToken: string, mediaId: string) => {
  const body = await graph<{ permalink?: string }>(
    `/${mediaId}`,
    { access_token: accessToken, fields: "permalink" },
    "Reading the Reel's link",
  ).catch(() => ({ permalink: undefined }))
  return body.permalink ?? null
}

// Whether Instagram could fetch from an address: https, and not this machine or a private network. Instagram takes a cover only as a link it fetches, never as uploaded bytes.
export const isPublicUrl = (url: string) => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== "https:") return false
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false
  if (host.startsWith("[") || host === "0.0.0.0") return false
  const ip = host.split(".").map(Number)
  if (ip.length === 4 && ip.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [a, b] = ip as [number, number]
    return !(
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
  }
  return true
}

// Where Instagram can fetch a cover from this server, or null when the server cannot be reached from the internet.
export const coverLink = (base: string, token: string) =>
  isPublicUrl(base) ? `${base.replace(/\/$/, "")}/api/instagram/cover/${token}` : null
