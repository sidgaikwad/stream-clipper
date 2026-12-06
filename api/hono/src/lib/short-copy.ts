import { dirname, join } from "node:path"

import { askClaude, writtenFromHeard } from "@packages/clipper"
import { clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq, inArray } from "drizzle-orm"

import { clipPath } from "@/lib/clips"
import { streamerKey, streamerLanguages } from "@/lib/languages"
import {
  basicCopy,
  chatSample,
  copyPrompt,
  copySchema,
  finishCopy,
  isNonAnswer,
  type ClaudeCopy,
  type CopyClip,
} from "@/lib/publish-copy"
import type { ShortCopy, ShortJob, ShortTemplate } from "@/lib/shorts"
import { readTranscript, readTranscriptLanguage } from "@/lib/transcript-runner"
import { transcriptText } from "@/lib/viral"
import { viralStoryOfClip } from "@/lib/viral-files"
import { errorSummary } from "@/lib/vods"
import {
  basicVoiceover,
  finishVoiceover,
  voiceoverPrompt,
  voiceoverSchema,
  voicedClips,
  type VoiceoverAnswer,
  type VoiceoverLines,
} from "@/lib/voiceover"

// What the clips in a Short have to say: who, where, the AI's notes, the chat beside each clip's video and what is said in it, or for a clip added from Viral clips, which has neither, its breakdown. A clip removed since is left out.
export const copyClips = async (userId: string, clipIds: string[]): Promise<CopyClip[]> => {
  if (!clipIds.length) return []
  const rows = await db
    .select({
      channelName: clip.channelName,
      fileKey: clip.fileKey,
      id: clip.id,
      platform: clip.platform,
      reviewReason: clip.reviewReason,
      reviewTitle: clip.reviewTitle,
      signal: clip.signal,
    })
    .from(clip)
    .where(and(eq(clip.userId, userId), inArray(clip.id, clipIds)))
  const byId = new Map(rows.map((row) => [row.id, row]))
  const picked = await streamerLanguages(userId, rows)
  const clips: CopyClip[] = []
  for (const id of clipIds) {
    const row = byId.get(id)
    if (!row) continue
    const story = row.signal === "viral" ? await viralStoryOfClip(row.fileKey) : null
    const video = env.CLIPS_DIR ? clipPath(env.CLIPS_DIR, row.fileKey) : null
    const meta = video ? Bun.file(join(dirname(video), "meta.json")) : null
    const saved =
      meta && (await meta.exists())
        ? ((await meta.json().catch(() => null)) as { chat?: { text?: string }[] } | null)
        : null
    const chat = (saved?.chat ?? []).map((message) => String(message.text ?? ""))
    clips.push({
      channelName: row.channelName,
      chat: chatSample(chat),
      language:
        picked.get(streamerKey(row)) ??
        writtenFromHeard(story ? story.language : await readTranscriptLanguage(row.fileKey)),
      platform: row.platform,
      reviewReason: row.reviewReason,
      reviewTitle: row.reviewTitle,
      story,
      transcript: transcriptText((await readTranscript(row.fileKey)) ?? []),
    })
  }
  return clips
}

// The clips, each marked to be written in the language given, when one was picked; as they are otherwise.
export const inLanguage = (clips: CopyClip[], language?: string) =>
  language ? clips.map((clip) => ({ ...clip, language })) : clips

// Why Claude did not write something, in words for the person who asked.
export const whyNoAi = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  if (/ENOENT|not found|No such file/i.test(message) && !/claude:/.test(message)) {
    return "The Claude CLI is not installed on this machine."
  }
  if (/authenticate|login|logged in|expired/i.test(message)) {
    return "Claude is not signed in on this machine. Run claude, then /login."
  }
  return `Claude could not write it: ${errorSummary(error)}`
}

export type WrittenVoiceover = VoiceoverLines & {
  reason: string | null
  source: "ai" | "basic"
}

// The voiceover for a Short, with a line for each place of a countdown: Claude writes it from the clips when it is signed in on this machine; otherwise plain lines are built from who is in it, and reason says why.
export const writeVoiceover = async (
  userId: string,
  clipIds: string[],
  title: string,
  template: ShortTemplate,
  // Written in this rather than the clips' own language, when it was picked for the voice.
  language?: string,
): Promise<WrittenVoiceover> => {
  const clips = inLanguage(await copyClips(userId, clipIds), language)
  const numbers = voicedClips(template, clips.length)
  const basic = basicVoiceover(clips, clipIds.join(","), template)
  try {
    const answer = await askClaude<VoiceoverAnswer>(
      voiceoverPrompt(title, template, clips),
      voiceoverSchema(numbers),
      { thinking: false },
    )
    const lines = finishVoiceover(answer, basic.places, numbers)
    if (!lines.intro && !lines.outro) throw new Error("Claude answered with no lines")
    return { ...lines, reason: null, source: "ai" }
  } catch (error) {
    return { ...basic, reason: whyNoAi(error), source: "basic" }
  }
}

// The title, description and tags for posting a finished Short: Claude writes them from its clips, their notes and their chat when it is signed in on this machine; otherwise they are put together from the clips, and reason says why.
export const writePublishCopy = async (
  userId: string,
  job: Pick<ShortJob, "clipIds" | "template" | "title">,
): Promise<ShortCopy> => {
  const clips = await copyClips(userId, job.clipIds)
  try {
    const answer = await askClaude<ClaudeCopy>(
      copyPrompt(job.title, job.template, clips),
      copySchema,
      { thinking: false },
    )
    if (isNonAnswer(answer.title) || isNonAnswer(answer.description)) {
      throw new Error("Claude wrote about missing details instead of the Short")
    }
    return { ...finishCopy(answer, clips), reason: null, source: "ai" }
  } catch (error) {
    return { ...basicCopy(job.title, clips), reason: whyNoAi(error), source: "basic" }
  }
}
