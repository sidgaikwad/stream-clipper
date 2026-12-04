CREATE TABLE "youtube_channel" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"title" text NOT NULL,
	"refresh_token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "youtube_channel_userId_channelId_unique" UNIQUE("user_id","channel_id")
);
--> statement-breakpoint
ALTER TABLE "youtube_channel" ADD CONSTRAINT "youtube_channel_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;