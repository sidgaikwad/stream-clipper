"use client"

import Link from "next/link"

import { useInstagramAccounts } from "@/components/dashboard/instagram-post"
import { ShortList } from "@/components/dashboard/short-list"
import { useYoutubeChannels } from "@/components/dashboard/youtube-upload"
import { PageHeader } from "@/components/shell/page-header"

// The Shorts the recorder made on its own from moments where chat went crazy, to review and post.
export function HypedClips() {
  const channels = useYoutubeChannels()
  const accounts = useInstagramAccounts()
  const nowhere =
    channels.isSuccess &&
    accounts.isSuccess &&
    !channels.data.channels.length &&
    !accounts.data.accounts.length

  return (
    <>
      <PageHeader
        title="Hyped clips"
        description="When chat goes crazy for a moment, the recorder makes a Short from it on its own, with fast cuts, captions and an AI voiceover. Watch each one and post the good ones."
      />
      {nowhere && (
        <p className="text-muted-foreground mb-4 text-sm">
          To post them, connect a YouTube channel or an Instagram account on the{" "}
          <Link className="underline underline-offset-4" href="/dashboard/shorts">
            Shorts page
          </Link>
          .
        </p>
      )}
      <ShortList
        hyped
        empty={{
          description:
            "A moment makes it here when chat goes at least twice as hard as it takes to cut a clip, chat was already talking before it, and it comes 5 minutes or more into the stream. At most 3 a day per streamer.",
          title: "No hyped clips yet",
        }}
      />
    </>
  )
}
