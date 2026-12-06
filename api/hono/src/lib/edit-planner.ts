import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"

import {
  askClaude,
  isRaidSpike,
  spikeOnset,
  writtenFromHeard,
  type ClipMeta,
} from "@packages/clipper"
import { clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, desc, eq, inArray } from "drizzle-orm"

import { clipPath } from "@/lib/clips"
import {
  basicPlan,
  finishPlan,
  MAX_PLAN_CLIPS,
  newClipCount,
  planPrompt,
  planSchema,
  restoredPlan,
  streamsOf,
  toppedUp,
  withClips,
  type EditPlan,
  type PlanAnswer,
  type PlanClip,
  type PlanExample,
} from "@/lib/edit-plan"
import { streamerKey, streamerLanguages } from "@/lib/languages"
import { chatSample } from "@/lib/publish-copy"
import { whyNoAi } from "@/lib/short-copy"
import { listBackgrounds } from "@/lib/short-runner"
import { SHORT_TEMPLATES } from "@/lib/shorts"
import { readTranscriptLanguage, transcriptsWithin } from "@/lib/transcript-runner"
import { transcriptText } from "@/lib/viral"
import { listViral } from "@/lib/viral-runner"

// How long a plan waits for clips still being transcribed before it goes ahead without their words.
const TRANSCRIPT_WAIT_MS = 30_000
const MAX_EXAMPLES = 5

declare global {
  var editPlans: Map<string, Promise<EditPlan>> | undefined
}

// One plan in the making per person; a second ask while it runs answers the same one.
const making = (globalThis.editPlans ??= new Map<string, Promise<EditPlan>>())

// Beside the clips folder, one file per person, so the last plan survives a restart.
const plansDir = () => join(dirname(env.CLIPS_DIR ?? "."), "plans")
const planFile = (userId: string) =>
  /^[\w-]+$/.test(userId) ? join(plansDir(), `${userId}.json`) : null

type SavedMeta = Pick<ClipMeta, "chat" | "from" | "spike" | "vod">

const readMeta = async (video: string | null) => {
  if (!video) return null
  const file = Bun.file(join(dirname(video), "meta.json"))
  if (!(await file.exists())) return null
  return (await file.json().catch(() => null)) as Partial<SavedMeta> | null
}

// The ids of this person's newest clips, the ones a plan with no clips named reads.
const newestClipIds = async (userId: string) => {
  const rows = await db
    .select({ id: clip.id })
    .from(clip)
    .where(eq(clip.userId, userId))
    .orderBy(desc(clip.createdAt), desc(clip.id))
    .limit(MAX_PLAN_CLIPS)
  return rows.map((row) => row.id)
}

// The clips a plan reads, newest first, with their chat, words and the stream each came from, and the ids of every clip it looked at. A clip whose video is gone is left out.
const planClips = async (userId: string, clipIds?: string[]) => {
  const root = env.CLIPS_DIR
  if (!root) return { clips: [], read: [] }
  const rows = await db
    .select({
      channelName: clip.channelName,
      createdAt: clip.createdAt,
      durationMs: clip.durationMs,
      fileKey: clip.fileKey,
      id: clip.id,
      platform: clip.platform,
      reviewReason: clip.reviewReason,
      reviewScore: clip.reviewScore,
      reviewTitle: clip.reviewTitle,
      signal: clip.signal,
      startedAt: clip.startedAt,
    })
    .from(clip)
    .where(and(eq(clip.userId, userId), clipIds?.length ? inArray(clip.id, clipIds) : undefined))
    .orderBy(desc(clip.createdAt), desc(clip.id))
    .limit(MAX_PLAN_CLIPS)
  const read: { meta: Partial<SavedMeta> | null; row: (typeof rows)[number] }[] = []
  for (const row of rows) {
    const video = clipPath(root, row.fileKey)
    if (!video || !(await Bun.file(video).exists())) continue
    const meta = await readMeta(video)
    // A raid floods chat with greetings, so its spike is no moment to build a Short on.
    if (meta?.spike && isRaidSpike(meta.chat ?? [], meta.spike)) continue
    read.push({ meta, row })
  }
  const words = await transcriptsWithin(
    read.map(({ row }) => row.fileKey),
    TRANSCRIPT_WAIT_MS,
  )
  const picked = await streamerLanguages(
    userId,
    read.map(({ row }) => row),
  )
  const heard = new Map<string, string | null>()
  for (const { row } of read) heard.set(row.id, await readTranscriptLanguage(row.fileKey))
  const streams = streamsOf(
    read.map(({ meta, row }) => ({
      at: row.startedAt ? row.startedAt.getTime() : null,
      channelName: row.channelName,
      id: row.id,
      platform: row.platform,
      vod: meta?.vod ? { id: meta.vod.id, title: meta.vod.title } : null,
    })),
  )
  const clips: PlanClip[] = read.map(({ meta, row }) => {
    const from = typeof meta?.from === "number" ? meta.from : null
    const spikeAt = typeof meta?.spike?.at === "number" ? meta.spike.at : null
    const onset =
      from !== null && meta?.spike ? spikeOnset(meta.chat ?? [], meta.spike, from) : null
    return {
      at: row.startedAt ? row.startedAt.getTime() : null,
      channelName: row.channelName,
      chat: chatSample((meta?.chat ?? []).map((message) => String(message?.text ?? ""))),
      durationMs: row.durationMs,
      id: row.id,
      language: picked.get(streamerKey(row)) ?? writtenFromHeard(heard.get(row.id)),
      momentSeconds: from !== null && spikeAt !== null ? ((onset ?? spikeAt) - from) / 1000 : null,
      platform: row.platform,
      reviewReason: row.reviewReason,
      reviewScore: row.reviewScore,
      reviewTitle: row.reviewTitle,
      signal: row.signal,
      stream: streams.get(row.id)!,
      transcript: transcriptText(words.get(row.fileKey) ?? []),
    }
  })
  return {
    clips: clips.map((item, index) => ({
      item,
      transcribed: words.has(read[index]!.row.fileKey),
    })),
    read: rows.map((row) => row.id),
  }
}

// The stories written for this person's viral clips, most viewed first, as examples of what works.
const planExamples = async (userId: string): Promise<PlanExample[]> => {
  const viral = await listViral(userId).catch(() => [])
  return viral
    .filter(({ meta }) => meta.story)
    .toSorted((a, b) => b.meta.views - a.meta.views)
    .slice(0, MAX_EXAMPLES)
    .map(({ meta }) => ({
      channel: meta.channel,
      hook: meta.story!.hook,
      template: meta.story!.template,
      titleIdea: meta.story!.titleIdea,
      views: meta.views,
      whyItWorked: meta.story!.whyItWorked,
    }))
}

// A plan from the newest clips, or the ones named, without keeping it as anyone's last plan.
export const planFrom = async (userId: string, clipIds?: string[]): Promise<EditPlan> => {
  const { clips: read, read: ids } = await planClips(userId, clipIds)
  const clips = read.map(({ item }) => item)
  const backgrounds = (await listBackgrounds()).length > 0
  const templates = SHORT_TEMPLATES.filter((template) => backgrounds || template !== "split")
  const basic = basicPlan(clips, { backgrounds })
  const base = {
    clipCount: clips.length,
    createdAt: new Date().toISOString(),
    read: ids,
    transcribed: read.filter(({ transcribed }) => transcribed).length,
  }
  if (!clips.length) return { suggestions: [], ...base, reason: null, source: "basic" }
  try {
    const prompt = planPrompt(clips, await planExamples(userId), templates)
    const answer = await askClaude<PlanAnswer>(prompt, planSchema(templates), {
      thinking: false,
    })
    const suggestions = finishPlan(answer, clips, { backgrounds })
    if (!suggestions.length) throw new Error("claude: it suggested nothing that can be rendered")
    return { suggestions: toppedUp(suggestions, basic), ...base, reason: null, source: "ai" }
  } catch (error) {
    return { suggestions: basic, ...base, reason: whyNoAi(error), source: "basic" }
  }
}

const presentClips = async (userId: string, plan: EditPlan) => {
  const ids = [
    ...new Set(plan.suggestions.flatMap((item) => item.clips.map((entry) => entry.clipId))),
  ]
  if (!ids.length) return new Set<string>()
  const rows = await db
    .select({ id: clip.id })
    .from(clip)
    .where(and(eq(clip.userId, userId), inArray(clip.id, ids)))
  return new Set(rows.map((row) => row.id))
}

// This person's last plan, without the suggestions a deleted clip has broken. Null before the first one.
export const readPlan = async (userId: string) => {
  const file = planFile(userId)
  if (!env.CLIPS_DIR || !file || !(await Bun.file(file).exists())) return null
  const plan = restoredPlan(
    await Bun.file(file)
      .json()
      .catch(() => null),
  )
  return plan ? withClips(plan, await presentClips(userId, plan)) : null
}

// How many of this person's newest clips the plan has not read yet, such as ones cut since it was made. The Suggestions page makes a new plan when there are any.
export const newClipsFor = async (userId: string, plan: EditPlan) =>
  newClipCount(await newestClipIds(userId), plan)

// Reads the newest clips (or the ones named), asks Claude for suggestions, and keeps the plan as this person's last one. Without a signed-in Claude the plan is built from scores, streams and times, and reason says why.
export const makePlan = (userId: string, clipIds?: string[]) => {
  const running = making.get(userId)
  if (running) return running
  const made = planFrom(userId, clipIds)
    .then(async (plan) => {
      const file = planFile(userId)
      if (file) {
        await mkdir(plansDir(), { recursive: true })
        await Bun.write(file, `${JSON.stringify(plan, null, 2)}\n`)
      }
      return plan
    })
    .finally(() => making.delete(userId))
  making.set(userId, made)
  return made
}
