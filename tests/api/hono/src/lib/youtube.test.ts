import { afterEach, describe, expect, test } from "bun:test"

import {
  authorizeUrl,
  exchangeCode,
  google,
  myChannel,
  refreshAccess,
  uploadTextProblem,
  uploadVideo,
  videoUrl,
} from "../../../../../api/hono/src/lib/youtube"

const client = {
  clientId: "client-id",
  clientSecret: "client-secret",
  redirectUri: "http://localhost:4310/api/youtube/callback",
}

const realFetch = google.fetch
afterEach(() => {
  google.fetch = realFetch
})

type Call = { body: string; headers: Headers; method: string; url: string }

// Answers each request with the next response in line and records what was sent.
const fakeGoogle = (...responses: Response[]) => {
  const calls: Call[] = []
  google.fetch = async (input, init) => {
    const body = init?.body
    calls.push({
      body: typeof body === "string" ? body : body instanceof Blob ? `<blob ${body.size}>` : "",
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      url: String(input),
    })
    const next = responses.shift()
    if (!next) throw new Error("no response left")
    return next
  }
  return calls
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", ...headers },
    status,
  })

describe("authorizeUrl", () => {
  test("asks for offline access to upload and read the channel, and carries the state", () => {
    const url = new URL(authorizeUrl(client, "state-123"))
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth")
    expect(url.searchParams.get("access_type")).toBe("offline")
    expect(url.searchParams.get("prompt")).toContain("consent")
    expect(url.searchParams.get("redirect_uri")).toBe(client.redirectUri)
    expect(url.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload",
    )
    expect(url.searchParams.get("state")).toBe("state-123")
    expect(url.searchParams.get("client_secret")).toBeNull()
  })
})

describe("uploadTextProblem", () => {
  test("passes a normal title and description", () => {
    expect(uploadTextProblem("He did not see that coming #shorts", "Clipped live.")).toBeNull()
  })

  test("names what YouTube would refuse", () => {
    expect(uploadTextProblem("  ", "")).toBe("Give the video a title.")
    expect(uploadTextProblem("x".repeat(101), "")).toBe("Keep the title to 100 characters.")
    expect(uploadTextProblem("ok", "é".repeat(2501))).toBe("Keep the description to 5000 bytes.")
    expect(uploadTextProblem("a <b>", "")).toBe("YouTube does not allow < or > here.")
  })
})

describe("exchangeCode", () => {
  test("trades the code for tokens", async () => {
    const calls = fakeGoogle(json({ access_token: "at", refresh_token: "rt" }))
    expect(await exchangeCode(client, "the-code")).toEqual({
      accessToken: "at",
      refreshToken: "rt",
    })
    const sent = new URLSearchParams(calls[0]!.body)
    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/token")
    expect(sent.get("grant_type")).toBe("authorization_code")
    expect(sent.get("code")).toBe("the-code")
    expect(sent.get("redirect_uri")).toBe(client.redirectUri)
  })

  test("refuses an answer with no refresh token", async () => {
    fakeGoogle(json({ access_token: "at" }))
    await expect(exchangeCode(client, "c")).rejects.toThrow("did not grant offline access")
  })

  test("reports Google's own reason", async () => {
    fakeGoogle(json({ error: "invalid_grant", error_description: "Bad Request" }, 400))
    await expect(exchangeCode(client, "c")).rejects.toThrow(
      "Connecting to Google failed (400): Bad Request",
    )
  })
})

describe("refreshAccess", () => {
  test("says when the connection has been revoked or has expired", async () => {
    fakeGoogle(
      json(
        { error: "invalid_grant", error_description: "Token has been expired or revoked." },
        400,
      ),
    )
    await expect(refreshAccess(client, "rt")).rejects.toThrow("Token has been expired or revoked.")
  })
})

describe("myChannel", () => {
  test("reads the chosen channel", async () => {
    const calls = fakeGoogle(json({ items: [{ id: "UC1", snippet: { title: "Clips Daily" } }] }))
    expect(await myChannel("at")).toEqual({ channelId: "UC1", title: "Clips Daily" })
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer at")
    expect(calls[0]!.url).toContain("mine=true")
  })

  test("explains an account with no channel", async () => {
    fakeGoogle(json({ items: [] }))
    await expect(myChannel("at")).rejects.toThrow("has no YouTube channel yet")
  })
})

describe("uploadVideo", () => {
  test("opens a resumable session, sends the file there, and reports what YouTube applied", async () => {
    const calls = fakeGoogle(
      new Response(null, {
        headers: { location: "https://upload.example/session-1" },
        status: 200,
      }),
      json({ id: "vid123", status: { privacyStatus: "private" } }),
    )
    const result = await uploadVideo({
      accessToken: "at",
      description: "Clipped live.",
      file: new Blob([new Uint8Array(1234)]),
      privacy: "public",
      title: " No way #shorts ",
    })
    expect(result).toEqual({ privacy: "private", videoId: "vid123" })
    expect(calls[0]!.url).toContain("uploadType=resumable")
    expect(calls[0]!.headers.get("x-upload-content-length")).toBe("1234")
    expect(JSON.parse(calls[0]!.body)).toEqual({
      snippet: { categoryId: "20", description: "Clipped live.", title: "No way #shorts" },
      status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
    })
    expect(calls[1]).toMatchObject({
      body: "<blob 1234>",
      method: "PUT",
      url: "https://upload.example/session-1",
    })
    expect(videoUrl(result.videoId)).toBe("https://www.youtube.com/shorts/vid123")
  })

  test("reports an upload YouTube refused before any file was sent", async () => {
    const calls = fakeGoogle(
      json(
        {
          error: {
            message: "The request cannot be completed because you have exceeded your quota.",
          },
        },
        403,
      ),
    )
    await expect(
      uploadVideo({
        accessToken: "at",
        description: "",
        file: new Blob(["x"]),
        privacy: "private",
        title: "t",
      }),
    ).rejects.toThrow("Starting the upload failed (403): The request cannot be completed")
    expect(calls).toHaveLength(1)
  })
})
