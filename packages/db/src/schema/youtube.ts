import { pgTable, text, timestamp, unique } from "drizzle-orm/pg-core"

import { user } from "@/schema/auth"

// A YouTube channel its owner has connected for uploads. channelId is YouTube's own id; the row's id is ours, so one person can connect several channels and two people can connect the same one.
export const youtubeChannel = pgTable(
  "youtube_channel",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    channelId: text("channel_id").notNull(),
    title: text("title").notNull(),
    // Stored as it arrives, unencrypted: acceptable while the database sits on the owner's own machine, and to be encrypted before this is hosted for anyone else.
    refreshToken: text("refresh_token").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [unique("youtube_channel_userId_channelId_unique").on(table.userId, table.channelId)],
)
