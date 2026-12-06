import { sValidator } from "@hono/standard-validator"
import type { Session } from "@packages/auth"
import { CLIP_PLATFORMS } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { Hono } from "hono"
import { describeRoute, resolver } from "hono-openapi"
import { z } from "zod"

import { MAX_PLAN_CLIPS, PLAN_KINDS, type EditPlan } from "@/lib/edit-plan"
import { makePlan, newClipsFor, readPlan } from "@/lib/edit-planner"
import {
  ApiError,
  authErrorResponses,
  notFoundErrorResponses,
  validationErrorResponses,
} from "@/lib/error"
import { SHORT_TEMPLATES } from "@/lib/shorts"

const suggestionClipSchema = z.object({
  channelName: z.string().meta({ example: "xqc" }),
  clipId: z.string().meta({ example: "9a1d6f0e-0c1b-4a53-8d0c-1f5f1c1f7a22" }),
  durationMs: z.number().meta({ example: 49000 }),
  platform: z.enum(CLIP_PLATFORMS).meta({ example: "kick" }),
  reviewScore: z.number().nullable().meta({ example: 9 }),
  reviewTitle: z.string().nullable().meta({ example: "He actually hit that" }),
  startSeconds: z.number().nullable().meta({ example: 18 }),
})

const suggestionSchema = z.object({
  clips: z.array(suggestionClipSchema),
  hook: z.string().meta({ example: "He said he would never miss" }),
  id: z.string().meta({ example: "5f1c1f7a" }),
  kind: z.enum(PLAN_KINDS).meta({ example: "story" }),
  reason: z.string().meta({
    example: "A promise, three fails and the win, in order: viewers stay for the payoff.",
  }),
  template: z.enum(SHORT_TEMPLATES).meta({ example: "float" }),
  templateNote: z
    .string()
    .nullable()
    .meta({ example: "A story template that plays the clips in order would suit this better." }),
  thumbnailText: z.string().meta({ example: "HE FINALLY DID IT" }),
  title: z.string().meta({ example: "xQc swore he would beat it" }),
  voiceover: z.object({
    intro: z.string().meta({ example: "He promised chat one more try." }),
    outro: z.string().meta({ example: "Chat never doubted him. Right?" }),
    places: z.array(z.string()).meta({ example: ["The promise.", "The fail.", "The win."] }),
  }),
})

const planSchema = z.object({
  suggestions: z.array(suggestionSchema),
  clipCount: z.number().meta({ example: 24 }),
  createdAt: z.string().meta({ format: "date-time", example: "2026-12-05T10:00:00.000Z" }),
  newClips: z.number().meta({
    description:
      "Clips among your 40 newest that this plan did not read, such as ones cut since it was made",
    example: 3,
  }),
  reason: z
    .string()
    .nullable()
    .meta({ example: "Claude is not signed in on this machine. Run claude, then /login." }),
  source: z.enum(["ai", "basic"]).meta({ example: "ai" }),
  transcribed: z.number().meta({ example: 22 }),
})

const createSchema = z.object({
  clipIds: z.array(z.string().min(1).max(64)).max(MAX_PLAN_CLIPS).optional(),
})

const invalid = (result: { success: boolean; error?: unknown }) => {
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid input", { issues: result.error })
  }
}

const clipsDir = () => {
  if (!env.CLIPS_DIR) throw new ApiError(404, "NOT_FOUND", "CLIPS_DIR is not set on this server")
}

// Key by key, subject first then A to Z, so the reply reads the same from disk or fresh.
const asPlan = (plan: EditPlan, newClips: number) => ({
  suggestions: plan.suggestions.map((suggestion) => ({
    clips: suggestion.clips.map((entry) => ({
      channelName: entry.channelName,
      clipId: entry.clipId,
      durationMs: entry.durationMs,
      platform: entry.platform,
      reviewScore: entry.reviewScore,
      reviewTitle: entry.reviewTitle,
      startSeconds: entry.startSeconds,
    })),
    hook: suggestion.hook,
    id: suggestion.id,
    kind: suggestion.kind,
    reason: suggestion.reason,
    template: suggestion.template,
    templateNote: suggestion.templateNote,
    thumbnailText: suggestion.thumbnailText,
    title: suggestion.title,
    voiceover: {
      intro: suggestion.voiceover.intro,
      outro: suggestion.voiceover.outro,
      places: suggestion.voiceover.places,
    },
  })),
  clipCount: plan.clipCount,
  createdAt: plan.createdAt,
  newClips,
  reason: plan.reason,
  source: plan.source,
  transcribed: plan.transcribed,
})

const planResponse = {
  200: {
    description: "OK",
    content: {
      "application/json": {
        schema: resolver(z.object({ data: z.object({ plan: planSchema.nullable() }) })),
      },
    },
  },
}

export const plansRouter = new Hono<{
  Variables: Session
}>()
  .get(
    "/",
    describeRoute({
      tags: ["Plans"],
      description:
        "Your last edit plan: the Shorts suggested from your clips, each with its kind, template, clips in order with where each starts, title, hook, voiceover lines, thumbnail text and why. A suggestion whose clips were deleted since is left out. newClips counts your newest clips it has not read, so a client can make a new plan when there are any. plan is null before the first one",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.plans.$get())`,
          },
        ],
      } as object),
      responses: { ...planResponse, ...authErrorResponses, ...notFoundErrorResponses },
    }),
    async (c) => {
      clipsDir()
      const userId = c.get("user").id
      const plan = await readPlan(userId)
      return c.json({
        data: { plan: plan ? asPlan(plan, await newClipsFor(userId, plan)) : null },
      })
    },
  )
  .post(
    "/",
    describeRoute({
      tags: ["Plans"],
      description:
        "Make a new edit plan from your 40 newest clips, or the clipIds given: 5 to 8 Shorts to make, from same-stream stories, themed countdowns, the same moment across streamers, and single clips with a cold open. Claude writes it from each clip's score, notes, chat, transcript, streamer, stream and time (a clip with only its transcript is enough), with your viral clips' stories as examples, when the Claude CLI is signed in on this machine; otherwise it is built from the scores, streams and times, and reason says why. Waits up to 30 seconds for clips still being transcribed. Replaces your last plan",
      ...({
        "x-codeSamples": [
          {
            lang: "typescript",
            label: "hono/client",
            source: `import { apiClient, unwrap } from "@/lib/api/client"

const { data, error } = await unwrap(apiClient.v1.plans.$post({ json: {} }))`,
          },
        ],
      } as object),
      responses: {
        ...planResponse,
        ...validationErrorResponses,
        ...authErrorResponses,
        ...notFoundErrorResponses,
      },
    }),
    sValidator("json", createSchema, invalid),
    async (c) => {
      clipsDir()
      const { clipIds } = c.req.valid("json")
      const userId = c.get("user").id
      const plan = await makePlan(userId, clipIds)
      return c.json({ data: { plan: asPlan(plan, await newClipsFor(userId, plan)) } })
    },
  )
