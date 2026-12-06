import { DEFAULT_VOICE, VOICE_LANGUAGES, VOICES, type VoiceId } from "@packages/clipper"
import { channel, clip, db, STREAM_LANGUAGES } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq, inArray } from "drizzle-orm"
import { z } from "zod"

import { clipPath } from "@/lib/clips"
import { ApiError } from "@/lib/error"
import { facecamSchema } from "@/lib/facecam"
import { MAX_HOOK_CHARS } from "@/lib/hook-text"
import { writeHookText } from "@/lib/hook-writer"
import { shortLanguage } from "@/lib/languages"
import { copyClips, writeVoiceover } from "@/lib/short-copy"
import { enqueueShort, listBackgrounds, shortsAvailable } from "@/lib/short-runner"
import {
  editNames,
  MAX_ENTRIES,
  MAX_LENGTH_SECONDS,
  MIN_LENGTH_SECONDS,
  savedFacecam,
  SHORT_TEMPLATES,
  shortProblem,
  type ShortAuto,
  type ShortJob,
} from "@/lib/shorts"
import { MAX_LINE_WORDS } from "@/lib/voiceover"

const VOICE_IDS = VOICES.map((voice) => voice.id) as [VoiceId, ...VoiceId[]]

// A line is held to the words a voice reads in about three seconds; the characters allow for long words.
const lineSchema = z
  .string()
  .trim()
  .max(MAX_LINE_WORDS * 16)
  .default("")

export const shortRequestSchema = z.object({
  background: z.string().trim().max(200).optional(),
  edits: z
    .object({
      // What the captions and hook text are written in; left out, the Short's own language (its first clip's streamer's, or what was heard).
      captionLanguage: z.enum(STREAM_LANGUAGES).optional(),
      captions: z.boolean().default(false),
      coldOpen: z.boolean().default(false),
      cuts: z.boolean().default(false),
      // Left empty, it is written when the render starts, by Claude when it is signed in.
      hookText: z.object({ text: z.string().trim().max(MAX_HOOK_CHARS).default("") }).optional(),
      // Lines left empty are written when the render starts, by Claude when it is signed in. A countdown or a story takes a line for each clip but the one played first, in the order the clips are given; a versus takes the top side's then the bottom's.
      voiceover: z
        .object({
          intro: lineSchema,
          outro: lineSchema,
          places: z
            .array(lineSchema)
            .max(MAX_ENTRIES - 1)
            .default([]),
          // What the voice speaks: English, or a language Kokoro speaks (hi-Latn is Hinglish, read by a Hindi voice); left out, the Short's own when the voice speaks it.
          language: z.enum(VOICE_LANGUAGES).optional(),
          voice: z.enum(VOICE_IDS).default(DEFAULT_VOICE),
        })
        .optional(),
    })
    .optional(),
  entries: z
    .array(
      z.object({
        // ranked only: a few words drawn where the camera meets the gameplay while the clip plays.
        caption: z.string().trim().max(40).optional(),
        clipId: z.string().min(1).max(64),
        endSeconds: z.number().min(0).max(3600).optional(),
        label: z.string().trim().max(40).optional(),
        startSeconds: z.number().min(0).max(3600).optional(),
      }),
    )
    .min(1)
    .max(MAX_ENTRIES),
  // facecam only: where the streamer's camera is. Left out, the box saved for the clip's streamer is used; sent, it is saved for them.
  facecam: facecamSchema.optional(),
  // One-clip templates only: how long the Short runs, cold open included. Left out, the whole clip plays, or about 15 seconds of it with fast cuts.
  lengthSeconds: z.number().int().min(MIN_LENGTH_SECONDS).max(MAX_LENGTH_SECONDS).optional(),
  secondsPerEntry: z.number().int().min(3).max(20).default(8),
  subtitle: z.string().trim().max(40).optional(),
  template: z.enum(SHORT_TEMPLATES),
  title: z.string().trim().max(80).optional(),
})

export type ShortRequestBody = z.infer<typeof shortRequestSchema>

// Checks a request against the person's clips and the template, and queues its render. Throws an ApiError, in words for the person, when it cannot be rendered. auto marks a Short the app made on its own; onDone runs once its video is saved.
export const queueShort = async (
  userId: string,
  request: ShortRequestBody,
  {
    auto,
    onDone,
  }: { auto?: ShortAuto; onDone?: (job: ShortJob, signal: AbortSignal) => Promise<void> } = {},
) => {
  if (!shortsAvailable() || !env.CLIPS_DIR) {
    throw new ApiError(404, "NOT_FOUND", "This server does not render Shorts.")
  }
  const root = env.CLIPS_DIR
  const rows = await db
    .select({
      channelName: clip.channelName,
      fileKey: clip.fileKey,
      id: clip.id,
      platform: clip.platform,
    })
    .from(clip)
    .where(
      and(
        eq(clip.userId, userId),
        inArray(
          clip.id,
          request.entries.map((entry) => entry.clipId),
        ),
      ),
    )
  const byId = new Map(rows.map((row) => [row.id, row]))
  // A facecam stack's streamer, found by platform and handle like an imported clip, so a clip saved before they were tracked finds them too. Their saved box stands in for one not sent, and they keep the one that is.
  const camClip = request.template === "facecam" ? byId.get(request.entries[0]?.clipId ?? "") : null
  const [streamer] = camClip
    ? await db
        .select({ facecam: channel.facecam, id: channel.id })
        .from(channel)
        .where(
          and(
            eq(channel.userId, userId),
            eq(channel.platform, camClip.platform),
            eq(channel.name, camClip.channelName),
          ),
        )
    : []
  const facecam = request.facecam ?? streamer?.facecam ?? undefined
  // A ranked stack cuts each clip's camera out with the box saved for its streamer.
  const camBoxes =
    request.template === "ranked" && rows.length
      ? await db
          .select({ facecam: channel.facecam, name: channel.name, platform: channel.platform })
          .from(channel)
          .where(
            and(
              eq(channel.userId, userId),
              inArray(
                channel.name,
                rows.map((row) => row.channelName),
              ),
            ),
          )
      : []
  const problem = shortProblem({ ...request, facecam }, await listBackgrounds())
  if (problem) throw new ApiError(400, "VALIDATION_ERROR", problem)

  const entries = []
  for (const entry of request.entries) {
    const row = byId.get(entry.clipId)
    const file = row ? clipPath(root, row.fileKey) : null
    if (!row || !file || !(await Bun.file(file).exists())) {
      throw new ApiError(400, "VALIDATION_ERROR", "One of the clips is not in your library.")
    }
    entries.push({
      caption: entry.caption ? entry.caption : undefined,
      endMs: entry.endSeconds === undefined ? undefined : entry.endSeconds * 1000,
      facecam: savedFacecam(camBoxes, row) ?? undefined,
      file,
      label: entry.label ? entry.label : row.channelName.replace(/^@/, ""),
      startMs: entry.startSeconds === undefined ? undefined : entry.startSeconds * 1000,
    })
  }

  if (streamer && request.facecam) {
    await db
      .update(channel)
      .set({ facecam: request.facecam })
      .where(and(eq(channel.id, streamer.id), eq(channel.userId, userId)))
  }

  const clipIds = request.entries.map((entry) => entry.clipId)
  const title = request.title ?? ""
  const job: ShortJob = {
    auto: auto ?? null,
    clipIds,
    copy: null,
    createdAt: new Date(),
    edits: request.edits ? editNames(request.edits) : [],
    entryCount: entries.length,
    error: null,
    finishedAt: null,
    id: crypto.randomUUID(),
    progress: null,
    status: "queued",
    template: request.template,
    thumbnails: null,
    title,
    userId,
  }
  const hookText = request.edits?.hookText
  const voiceover = request.edits?.voiceover
  // The streamer's pick, or on auto what their clips were heard in, so a Hindi creator's voice and captions come out as Hinglish.
  const language = shortLanguage(await copyClips(userId, clipIds)) ?? undefined
  const captionLanguage = request.edits?.captionLanguage ?? language
  const voiceLanguage = voiceover?.language ?? language
  enqueueShort(job, {
    background: request.background,
    edits: request.edits && {
      captionLanguage,
      captions: request.edits.captions,
      coldOpen: request.edits.coldOpen,
      cuts: request.edits.cuts,
      hookText: hookText
        ? {
            text: async () =>
              hookText.text
                ? hookText.text
                : (await writeHookText(userId, clipIds, title, request.template, captionLanguage))
                    .text,
          }
        : null,
      language,
      voiceover: voiceover
        ? {
            language: voiceLanguage,
            lines: async () =>
              voiceover.intro || voiceover.outro || voiceover.places.some(Boolean)
                ? voiceover
                : writeVoiceover(userId, clipIds, title, request.template, voiceLanguage),
            voice: voiceover.voice,
          }
        : null,
    },
    entries,
    facecam,
    lengthMs: request.lengthSeconds === undefined ? undefined : request.lengthSeconds * 1000,
    onDone,
    secondsPerEntry: request.secondsPerEntry,
    subtitle: request.subtitle ? request.subtitle : entries[0]?.label,
  })
  return job
}
