import type { BunFile } from "bun"
import type { Context } from "hono"

import { parseRange } from "@/lib/clips"

// One MP4 from disk, honoring a Range header, which is what lets a player seek.
export const videoResponse = async (c: Context, file: BunFile) => {
  const headers = { "accept-ranges": "bytes", "content-type": "video/mp4" }
  const range = parseRange(c.req.header("range"), file.size)
  if (range === "unsatisfiable") {
    return c.body(null, 416, { ...headers, "content-range": `bytes */${file.size}` })
  }
  if (!range) return c.body(file.stream(), 200, headers)
  // Read into memory rather than streamed or handed over as a Bun.file: for a slice that starts at byte 0 Bun sends the whole file as a file and ends a stream without closing the response properly, and a player's first request is exactly that slice.
  const bytes = await file.slice(range.start, range.end + 1).arrayBuffer()
  return c.body(bytes, 206, {
    ...headers,
    "content-length": String(bytes.byteLength),
    "content-range": `bytes ${range.start}-${range.end}/${file.size}`,
  })
}

// The responses every video route documents.
export const videoResponses = {
  200: { description: "The whole file", content: { "video/mp4": {} } },
  206: { description: "The requested byte range", content: { "video/mp4": {} } },
  416: { description: "The range starts past the end of the file" },
}
