"use client"

import { RiSparklingLine } from "@remixicon/react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"

import { useInstagramAccounts } from "@/components/dashboard/instagram-post"
import { ShortList, SHORTS_KEY } from "@/components/dashboard/short-list"
import { useYoutubeChannels } from "@/components/dashboard/youtube-upload"
import { PageHeader } from "@/components/shell/page-header"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import { autoRunLine } from "@/lib/shorts"

// The Shorts the app makes on its own every few hours from the newest clips, thumbnails and post copy included, to watch and post.
export function AutoShorts() {
  const queryClient = useQueryClient()
  const channels = useYoutubeChannels()
  const accounts = useInstagramAccounts()
  const nowhere =
    channels.isSuccess &&
    accounts.isSuccess &&
    !channels.data.channels.length &&
    !accounts.data.accounts.length

  const make = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.shorts.auto.$post())
      if (error) throw new Error(error.message)
      return data
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (run) => {
      toast.add({ title: autoRunLine(run), type: run.queued ? "success" : "info" })
      void queryClient.invalidateQueries({ queryKey: SHORTS_KEY })
    },
  })

  return (
    <>
      <PageHeader
        title="Ready to post"
        description="Every 3 hours the app plans Shorts from your newest clips, renders the best few with fast cuts, captions, hook text and an AI voiceover, and writes their thumbnails, title, description and tags. Watch each one and post the good ones."
        actions={
          <Button disabled={make.isPending} onClick={() => make.mutate()}>
            {make.isPending ? <Spinner /> : <RiSparklingLine />}
            {make.isPending ? "Planning" : "Make some now"}
          </Button>
        }
      />
      {make.isPending && (
        <p className="text-muted-foreground mb-4 text-sm">
          Claude is reading your newest clips. The Shorts show up below as they render.
        </p>
      )}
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
        auto
        empty={{
          description:
            "They are made from clips none of them use yet, once there are at least 3, at most 3 a run and 9 a day. Viral clips you added are left out: post your own edits of those.",
          title: "Nothing made yet",
        }}
      />
    </>
  )
}
