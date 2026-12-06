import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core"

import { user } from "@/schema/auth"

// Typed in TypeScript only: the columns stay plain text, so a new platform or signal needs no migration.
export const CLIP_PLATFORMS = ["kick", "twitch", "youtube"] as const
export const CLIP_SIGNALS = ["audio", "chat", "viral"] as const
// What a streamer's Shorts are written in, as BCP 47 codes; hi-Latn is Hinglish, Hindi and English mixed in Roman letters.
export const STREAM_LANGUAGES = [
  "ar",
  "de",
  "en",
  "es",
  "fr",
  "hi",
  "hi-Latn",
  "id",
  "it",
  "ja",
  "ko",
  "pt",
  "ru",
  "tr",
] as const
export type StreamLanguage = (typeof STREAM_LANGUAGES)[number]

// jsonb handed to Bun's SQL client as it is. Drizzle's own jsonb stringifies the value first and Bun encodes that string again, so the column would hold a JSON string instead of the object.
const json = <T>(name: string) =>
  customType<{ data: T; driverData: T }>({
    dataType: () => "jsonb",
    toDriver: (value) => value,
  })(name)

// Where a streamer's camera sits in their stream, as fractions of the frame from its top left corner, so one box fits every resolution they stream at.
export type FacecamBox = {
  height: number
  width: number
  x: number
  y: number
}

// A streamer the owner tracks. The name is the handle the clipper takes: lowercase for Twitch and Kick, "@Handle" for YouTube.
export const channel = pgTable(
  "channel",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: CLIP_PLATFORMS }).notNull(),
    name: text("name").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    // Marked once in the Shorts editor for the facecam stack; null until then.
    facecam: json<FacecamBox>("facecam"),
    // What their Shorts are written in, set on the Streamers page; null lets it be found from what they say.
    language: text("language", { enum: STREAM_LANGUAGES }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("channel_userId_platform_name_unique").on(table.userId, table.platform, table.name),
  ],
)

// One cut clip. The video stays in storage: fileKey is its path under the clips root, never a URL, so storage can move without rewriting rows.
export const clip = pgTable(
  "clip",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Null for a clip from a channel that is not tracked, or whose channel was removed since; channelName keeps the row readable.
    channelId: text("channel_id").references(() => channel.id, { onDelete: "set null" }),
    channelName: text("channel_name").notNull(),
    platform: text("platform", { enum: CLIP_PLATFORMS }).notNull(),
    fileKey: text("file_key").notNull(),
    durationMs: integer("duration_ms").notNull(),
    // Null for a VOD clip, which has no wall-clock moment of its own.
    startedAt: timestamp("started_at"),
    // Both null for a live clip: the past stream the clip came from, and where in it the clip starts.
    sourceUrl: text("source_url"),
    sourceOffsetMs: integer("source_offset_ms"),
    // A viral clip added from the Viral clips page has no spike: its views stand in as the value, over a baseline of 0.
    signal: text("signal", { enum: CLIP_SIGNALS }).notNull(),
    spikeBaseline: doublePrecision("spike_baseline").notNull(),
    spikeValue: doublePrecision("spike_value").notNull(),
    // All three null until the AI has rated the clip; a viral clip keeps its platform title, unrated.
    reviewReason: text("review_reason"),
    reviewScore: integer("review_score"),
    reviewTitle: text("review_title"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("clip_channelId_idx").on(table.channelId),
    index("clip_userId_createdAt_idx").on(table.userId, table.createdAt),
    unique("clip_userId_fileKey_unique").on(table.userId, table.fileKey),
  ],
)
