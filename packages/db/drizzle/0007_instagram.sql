CREATE TABLE "instagram_account" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"ig_user_id" text NOT NULL,
	"username" text NOT NULL,
	"access_token" text NOT NULL,
	"token_expires_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "instagram_account_userId_igUserId_unique" UNIQUE("user_id","ig_user_id")
);
--> statement-breakpoint
ALTER TABLE "instagram_account" ADD CONSTRAINT "instagram_account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;