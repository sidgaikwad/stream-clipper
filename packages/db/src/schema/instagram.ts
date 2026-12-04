import { pgTable, text, timestamp, unique } from "drizzle-orm/pg-core"

import { user } from "@/schema/auth"

// An Instagram professional account its owner has connected for posting Reels. igUserId is Instagram's own id; the row's id is ours, so one person can connect several accounts and two people can connect the same one.
export const instagramAccount = pgTable(
  "instagram_account",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    igUserId: text("ig_user_id").notNull(),
    username: text("username").notNull(),
    // The token of the Facebook Page the account is linked to. Stored as it arrives, unencrypted: acceptable while the database sits on the owner's own machine, and to be encrypted before this is hosted for anyone else.
    accessToken: text("access_token").notNull(),
    // Null for a token Meta issues with no expiry, which a Page token taken from a long-lived user token is.
    tokenExpiresAt: timestamp("token_expires_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [unique("instagram_account_userId_igUserId_unique").on(table.userId, table.igUserId)],
)
