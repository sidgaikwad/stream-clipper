"use client"

import { RiCloseLine, RiDownloadLine } from "@remixicon/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"

import { PostButton, ShortPosts, useInstagramPosts } from "@/components/dashboard/instagram-post"
import {
  ShortUploads,
  UploadButton,
  useYoutubeUploads,
} from "@/components/dashboard/youtube-upload"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import { config } from "@/lib/config"
import { EDIT_LABELS, hypeLabel, templateOf } from "@/lib/shorts"
import { relativeTime } from "@/lib/time"
import { VOD_STATUS_LABELS } from "@/lib/vods"

type Short = InferResponseType<typeof apiClient.v1.shorts.$get, 200>["data"]["shorts"][number]
type Post = InferResponseType<
  typeof apiClient.v1.instagram.posts.$get,
  200
>["data"]["posts"][number]
type Upload = InferResponseType<
  typeof apiClient.v1.youtube.uploads.$get,
  200
>["data"]["uploads"][number]

// Every list of Shorts sits under this key, so a render or a delete refreshes them all.
export const SHORTS_KEY = ["shorts"]
const ACTIVE_REFRESH_MS = 1_500
const IDLE_REFRESH_MS = 30_000

const shortVideo = (id: string) => `${config.api.url}/api/v1/shorts/${id}/video`
const isWorking = (status: Short["status"]) => status === "queued" || status === "running"

function ShortRow({
  onRemove,
  posts,
  short,
  uploads,
}: {
  onRemove: () => void
  posts: Post[]
  short: Short
  uploads: Upload[]
}) {
  const template = templateOf(short.template)
  return (
    <Item variant="outline" className="items-start">
      {short.status === "done" && (
        <video
          aria-label={short.title ? short.title : template.name}
          className="bg-muted aspect-9/16 w-32 rounded-md"
          controls
          preload="metadata"
          src={shortVideo(short.id)}
        />
      )}
      <ItemContent>
        <ItemTitle className="flex-wrap">
          <span className="line-clamp-2">{short.title ? short.title : template.name}</span>
          <Badge variant="secondary">{template.name}</Badge>
          {short.hype && <Badge>{hypeLabel(short.hype)}</Badge>}
          {short.edits.map((edit) => (
            <Badge key={edit} variant="outline">
              {EDIT_LABELS[edit]}
            </Badge>
          ))}
        </ItemTitle>
        <ItemDescription>
          {short.status === "failed" && short.error
            ? short.error
            : isWorking(short.status)
              ? `${short.progress ? short.progress : "Waiting for the render ahead of it"}.`
              : `${short.entryCount} ${short.entryCount === 1 ? "clip" : "clips"} · ${relativeTime(short.createdAt, new Date())}`}
        </ItemDescription>
        <ShortUploads uploads={uploads} />
        <ShortPosts posts={posts} />
      </ItemContent>
      <ItemActions>
        {short.status === "done" && (
          <>
            <UploadButton
              shortId={short.id}
              shortTitle={short.title ? short.title : template.name}
            />
            <PostButton shortId={short.id} />
          </>
        )}
        {short.status === "done" ? (
          <Button
            variant="outline"
            size="sm"
            render={
              <a
                href={shortVideo(short.id)}
                download={`${short.title ? short.title : template.name}.mp4`}
              />
            }
          >
            <RiDownloadLine />
            Download
          </Button>
        ) : (
          <Badge variant={short.status === "failed" ? "destructive" : "secondary"}>
            {short.status === "running" && <Spinner />}
            {VOD_STATUS_LABELS[short.status]}
          </Badge>
        )}
        <Button
          aria-label={isWorking(short.status) ? "Cancel this render" : "Delete this Short"}
          variant="ghost"
          size="icon"
          onClick={onRemove}
        >
          <RiCloseLine />
        </Button>
      </ItemActions>
    </Item>
  )
}

// One list of Shorts with a player, where each was posted, the buttons to post it, and delete: the ones made in the editor, or the ones the recorder made from hyped clips.
export function ShortList({
  empty,
  hyped,
}: {
  empty: { description: string; title: string }
  hyped: boolean
}) {
  const queryClient = useQueryClient()

  const shorts = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts.$get({ query: { hyped: hyped ? "true" : "false" } }),
      )
      if (error) throw new Error(error.message)
      return data.shorts
    },
    queryKey: [...SHORTS_KEY, "list", hyped ? "hyped" : "made"],
    refetchInterval: (query) =>
      query.state.data?.some((short) => isWorking(short.status))
        ? ACTIVE_REFRESH_MS
        : IDLE_REFRESH_MS,
  })

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await unwrap(apiClient.v1.shorts[":id"].$delete({ param: { id } }))
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: SHORTS_KEY }),
  })

  const instagramPosts = useInstagramPosts()
  const postsOf = (shortId: string) =>
    instagramPosts.data ? instagramPosts.data.filter((post) => post.shortId === shortId) : []
  const youtubeUploads = useYoutubeUploads()
  const uploadsOf = (shortId: string) =>
    youtubeUploads.data ? youtubeUploads.data.filter((upload) => upload.shortId === shortId) : []

  if (shorts.isPending) return <Spinner />
  if (shorts.isError) return <p className="text-destructive text-sm">{shorts.error.message}</p>
  if (!shorts.data.length) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{empty.title}</EmptyTitle>
          <EmptyDescription>{empty.description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <ItemGroup className="gap-2">
      {shorts.data.map((short) => (
        <ShortRow
          key={short.id}
          short={short}
          posts={postsOf(short.id)}
          uploads={uploadsOf(short.id)}
          onRemove={() => remove.mutate(short.id)}
        />
      ))}
    </ItemGroup>
  )
}
