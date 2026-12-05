import { afterEach, describe, expect, test } from "bun:test"

import {
  authorizeUrl,
  captionProblem,
  containerStatus,
  coverLink,
  createReelContainer,
  exchangeCode,
  isPublicUrl,
  linkedAccounts,
  meta,
  publishContainer,
  uploadReelBytes,
} from "../../../../../api/hono/src/lib/instagram"

const app = {
  appId: "app-id",
  appSecret: "app-secret",
  redirectUri: "http://localhost:4310/api/instagram/callback",
}

const realFetch = meta.fetch
afterEach(() => {
  meta.fetch = realFetch
})

type Call = { body: string; headers: Headers; method: string; url: URL }

// Answers each request with the next response in line and records what was sent.
const fakeMeta = (...responses: Response[]) => {
  const calls: Call[] = []
  meta.fetch = async (input, init) => {
    const body = init?.body
    calls.push({
      body: typeof body === "string" ? body : body instanceof Blob ? `<blob ${body.size}>` : "",
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      url: new URL(String(input)),
    })
    const next = responses.shift()
    if (!next) throw new Error("no response left")
    return next
  }
  return calls
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status })

describe("authorizeUrl", () => {
  test("opens Facebook Login in its Instagram onboarding form with the publishing scopes", () => {
    const url = new URL(authorizeUrl(app, "state-1"))
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth")
    expect(url.searchParams.get("response_type")).toBe("code")
    expect(url.searchParams.get("redirect_uri")).toBe(app.redirectUri)
    expect(url.searchParams.get("state")).toBe("state-1")
    expect(url.searchParams.get("scope")?.split(",")).toContain("instagram_content_publish")
    expect(JSON.parse(url.searchParams.get("extras")!)).toEqual({
      setup: { channel: "IG_API_ONBOARDING" },
    })
    expect(url.searchParams.get("client_secret")).toBeNull()
  })
})

describe("captionProblem", () => {
  test("holds a caption to Instagram's limits", () => {
    expect(captionProblem("Speed gets swarmed #reels #ishowspeed")).toBeNull()
    expect(captionProblem("x".repeat(2201))).toBe("Keep the caption to 2200 characters.")
    expect(captionProblem(Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(" "))).toBe(
      "Instagram allows at most 30 hashtags.",
    )
    expect(captionProblem(Array.from({ length: 21 }, (_, i) => `@user${i}`).join(" "))).toBe(
      "Instagram allows at most 20 @mentions.",
    )
  })
})

describe("exchangeCode", () => {
  test("trades the code for a user token and then for a long-lived one", async () => {
    const calls = fakeMeta(json({ access_token: "short" }), json({ access_token: "long" }))
    expect(await exchangeCode(app, "the-code")).toBe("long")
    expect(calls[0]!.url.pathname).toBe("/v27.0/oauth/access_token")
    expect(calls[0]!.url.searchParams.get("code")).toBe("the-code")
    expect(calls[0]!.url.searchParams.get("redirect_uri")).toBe(app.redirectUri)
    expect(calls[1]!.url.searchParams.get("grant_type")).toBe("fb_exchange_token")
    expect(calls[1]!.url.searchParams.get("fb_exchange_token")).toBe("short")
  })

  test("reports Meta's own message", async () => {
    fakeMeta(
      json(
        { error: { message: "Invalid verification code format.", type: "OAuthException" } },
        400,
      ),
    )
    await expect(exchangeCode(app, "x")).rejects.toThrow(
      "Connecting to Facebook failed (400): Invalid verification code format.",
    )
  })
})

describe("linkedAccounts", () => {
  test("keeps the Pages that have an Instagram account, with each Page's token", async () => {
    const calls = fakeMeta(
      json({
        data: [
          {
            access_token: "page-token-1",
            id: "p1",
            instagram_business_account: { id: "ig1", username: "streamclipsdaily" },
          },
          { access_token: "page-token-2", id: "p2" },
          { access_token: "page-token-3", id: "p3", instagram_business_account: { id: "ig3" } },
        ],
      }),
    )
    expect(await linkedAccounts("long")).toEqual([
      { accessToken: "page-token-1", igUserId: "ig1", username: "streamclipsdaily" },
      { accessToken: "page-token-3", igUserId: "ig3", username: "ig3" },
    ])
    expect(calls[0]!.url.pathname).toBe("/v27.0/me/accounts")
    expect(calls[0]!.url.searchParams.get("access_token")).toBe("long")
  })
})

describe("posting a Reel", () => {
  test("opens a resumable Reels container with the caption", async () => {
    const calls = fakeMeta(
      json({ id: "c1", uri: "https://rupload.facebook.com/ig-api-upload/v27.0/c1" }),
    )
    const container = await createReelContainer({
      accessToken: "page-token",
      caption: "Swarmed #reels",
      igUserId: "ig1",
    })
    expect(container).toEqual({
      containerId: "c1",
      uploadUrl: "https://rupload.facebook.com/ig-api-upload/v27.0/c1",
    })
    expect(calls[0]!.method).toBe("POST")
    expect(calls[0]!.url.pathname).toBe("/v27.0/ig1/media")
    const sent = new URLSearchParams(calls[0]!.body)
    expect(sent.get("media_type")).toBe("REELS")
    expect(sent.get("upload_type")).toBe("resumable")
    expect(sent.get("caption")).toBe("Swarmed #reels")
  })

  test("sends no cover link unless one is given", async () => {
    const calls = fakeMeta(json({ id: "c1" }), json({ id: "c2" }))
    await createReelContainer({ accessToken: "t", caption: "", igUserId: "ig1" })
    expect(new URLSearchParams(calls[0]!.body).has("cover_url")).toBe(false)
    await createReelContainer({
      accessToken: "t",
      caption: "",
      coverUrl: "https://clips.example.com/api/instagram/cover/abc",
      igUserId: "ig1",
    })
    const sent = new URLSearchParams(calls[1]!.body)
    expect(sent.get("cover_url")).toBe("https://clips.example.com/api/instagram/cover/abc")
    expect(sent.get("upload_type")).toBe("resumable")
  })

  test("builds the upload address itself when Meta leaves it out", async () => {
    fakeMeta(json({ id: "c2" }))
    const container = await createReelContainer({ accessToken: "t", caption: "", igUserId: "ig1" })
    expect(container.uploadUrl).toBe("https://rupload.facebook.com/ig-api-upload/v27.0/c2")
  })

  test("sends the bytes with the headers the upload host asks for", async () => {
    const calls = fakeMeta(json({ message: "Upload successful.", success: true }))
    await uploadReelBytes({
      accessToken: "page-token",
      file: new Blob([new Uint8Array(4321)]),
      uploadUrl: "https://rupload.facebook.com/ig-api-upload/v27.0/c1",
    })
    expect(calls[0]!.headers.get("authorization")).toBe("OAuth page-token")
    expect(calls[0]!.headers.get("offset")).toBe("0")
    expect(calls[0]!.headers.get("file_size")).toBe("4321")
    expect(calls[0]!.body).toBe("<blob 4321>")
  })

  test("reports an upload the host refused", async () => {
    fakeMeta(json({ debug_info: { message: "Processing failed", retriable: false } }, 400))
    await expect(
      uploadReelBytes({
        accessToken: "t",
        file: new Blob(["x"]),
        uploadUrl: "https://rupload.facebook.com/x",
      }),
    ).rejects.toThrow("Uploading the video failed (400): Processing failed")
  })

  test("reads the container status and publishes it", async () => {
    const calls = fakeMeta(
      json({ status: "Finished: Media has been uploaded", status_code: "FINISHED" }),
      json({ id: "media-1" }),
    )
    expect(await containerStatus("t", "c1")).toEqual({
      detail: "Finished: Media has been uploaded",
      status: "FINISHED",
    })
    expect(await publishContainer({ accessToken: "t", containerId: "c1", igUserId: "ig1" })).toBe(
      "media-1",
    )
    expect(calls[1]!.url.pathname).toBe("/v27.0/ig1/media_publish")
    expect(new URLSearchParams(calls[1]!.body).get("creation_id")).toBe("c1")
  })
})

describe("cover links", () => {
  test("are offered only from an https address Instagram can reach", () => {
    expect(isPublicUrl("https://clips.example.com")).toBe(true)
    expect(isPublicUrl("https://203.0.113.7:8443")).toBe(true)
    for (const local of [
      "http://clips.example.com",
      "https://localhost:4310",
      "https://api.stream-clipper.localhost",
      "https://studio.local",
      "https://127.0.0.1",
      "https://10.0.0.4",
      "https://172.20.1.1",
      "https://192.168.1.20",
      "https://[::1]:4310",
      "not a url",
    ]) {
      expect(isPublicUrl(local)).toBe(false)
    }
  })

  test("point at the cover route under the API, or nowhere for a local server", () => {
    expect(coverLink("https://clips.example.com/", "tok")).toBe(
      "https://clips.example.com/api/instagram/cover/tok",
    )
    expect(coverLink("http://localhost:4310", "tok")).toBeNull()
  })
})
