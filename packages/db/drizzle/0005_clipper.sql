CREATE TABLE "channel" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"platform" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "channel_userId_platform_name_unique" UNIQUE("user_id","platform","name")
);
--> statement-breakpoint
CREATE TABLE "clip" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text,
	"channel_name" text NOT NULL,
	"platform" text NOT NULL,
	"file_key" text NOT NULL,
	"duration_ms" integer NOT NULL,
	"started_at" timestamp,
	"source_url" text,
	"source_offset_ms" integer,
	"signal" text NOT NULL,
	"spike_baseline" double precision NOT NULL,
	"spike_value" double precision NOT NULL,
	"review_reason" text,
	"review_score" integer,
	"review_title" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "clip_userId_fileKey_unique" UNIQUE("user_id","file_key")
);
--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clip" ADD CONSTRAINT "clip_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clip" ADD CONSTRAINT "clip_channel_id_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channel"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clip_channelId_idx" ON "clip" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "clip_userId_createdAt_idx" ON "clip" USING btree ("user_id","created_at");