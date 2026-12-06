import { tmpdir } from "node:os"

import type { ChatMessage } from "@/chat"

export type AiBackend = "claude" | "none" | "ollama"

export type ClipReview = {
  reason: string
  score: number
  title: string
}

const schema = {
  properties: {
    reason: { type: "string" },
    score: { maximum: 10, minimum: 1, type: "integer" },
    title: { type: "string" },
  },
  required: ["reason", "score", "title"],
  type: "object",
}

export const buildPrompt = (channel: string, from: number, messages: ChatMessage[]) =>
  [
    `You review moments from the streamer "${channel}" for a clips channel.`,
    "Chat suddenly got much busier. Below is the chat during the clip window, with seconds from the start of the clip.",
    "Judge from the chat reaction how clip-worthy the moment probably is.",
    "Return score (1 = nothing happened, 10 = must clip), a punchy YouTube Shorts title under 60 characters, and a one-sentence reason.",
    "",
    ...messages
      .slice(-300)
      .map((m) => `[${Math.round((m.at - from) / 1000)}s] ${m.user}: ${m.text}`),
  ].join("\n")

export type ClaudeOptions = {
  // Where the CLI runs. With tools, the only folder it reads: it asks before reading anywhere else, and with nobody to answer, the read is refused.
  cwd?: string
  // Stops the CLI, for a call that has run too long or is no longer wanted.
  signal?: AbortSignal
  // false answers in seconds where haiku would otherwise think for minutes on a long prompt.
  thinking?: boolean
  // The CLI's own tools it may use, none by default; ["Read"] lets it look at images in `cwd`.
  tools?: string[]
}

// One prompt to the logged-in Claude CLI, answered as JSON shaped by `jsonSchema`, asked once more when it answers in words instead, which haiku now and then does with little to go on. Throws with the CLI's own message, such as an expired login.
export const askClaude = async <T>(
  prompt: string,
  jsonSchema: object,
  options: ClaudeOptions = {},
): Promise<T> => {
  try {
    return await askClaudeOnce<T>(prompt, jsonSchema, options)
  } catch (error) {
    if (!String(error).includes("answered in words")) throw error
    return askClaudeOnce<T>(prompt, jsonSchema, options)
  }
}

const askClaudeOnce = async <T>(
  prompt: string,
  jsonSchema: object,
  { cwd = tmpdir(), signal, thinking = true, tools = [] }: ClaudeOptions = {},
): Promise<T> => {
  signal?.throwIfAborted()
  const claude = Bun.spawn(
    [
      "claude",
      "-p",
      "--model",
      "haiku",
      "--output-format",
      "json",
      "--tools",
      tools.join(","),
      "--no-session-persistence",
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--json-schema",
      JSON.stringify(jsonSchema),
    ],
    {
      cwd,
      env: thinking ? process.env : { ...process.env, MAX_THINKING_TOKENS: "0" },
      stderr: "pipe",
      stdin: new Blob([prompt]),
      stdout: "pipe",
    },
  )
  const kill = () => claude.kill()
  signal?.addEventListener("abort", kill, { once: true })
  const output = await new Response(claude.stdout).text()
  await claude.exited
  signal?.removeEventListener("abort", kill)
  if (signal?.aborted) throw new Error("claude: stopped before it answered")
  return readAnswer<T>(output)
}

// The CLI's JSON output read back as the answer. One written in words instead of the asked shape, such as a question back, throws with its opening words rather than a JSON parse error.
export const readAnswer = <T>(output: string): T => {
  const result = JSON.parse(output)
  if (result.is_error) throw new Error(`claude: ${result.result}`)
  if (result.structured_output !== undefined && result.structured_output !== null) {
    return result.structured_output as T
  }
  try {
    return JSON.parse(result.result) as T
  } catch {
    const said = String(result.result ?? "")
      .replace(/\s+/g, " ")
      .trim()
    throw new Error(
      `claude: answered in words, not the shape asked for: "${said.length > 120 ? `${said.slice(0, 120)}...` : said}"`,
    )
  }
}

const reviewWithOllama = async (prompt: string, model: string): Promise<ClipReview> => {
  const response = await fetch("http://localhost:11434/api/generate", {
    body: JSON.stringify({ format: schema, model, prompt, stream: false }),
    method: "POST",
  })
  if (!response.ok) throw new Error(`ollama: ${response.status} ${await response.text()}`)
  return JSON.parse((await response.json()).response)
}

export const reviewClip = async (
  backend: AiBackend,
  prompt: string,
  ollamaModel = "llama3.2",
): Promise<ClipReview | null> => {
  if (backend === "claude") return askClaude<ClipReview>(prompt, schema)
  if (backend === "ollama") return reviewWithOllama(prompt, ollamaModel)
  return null
}
