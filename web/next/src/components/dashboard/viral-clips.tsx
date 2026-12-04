"use client"

import {
  RiDeleteBinLine,
  RiDownloadCloudLine,
  RiExternalLinkLine,
  RiQuillPenLine,
  RiRefreshLine,
} from "@remixicon/react"
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import * as React from "react"

import { ConfirmDialog } from "@/components/common/confirm-dialog"
import { PageHeader } from "@/components/shell/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { apiClient, unwrap } from "@/lib/api/client"
import { formatDuration, PLATFORM_LABELS } from "@/lib/clips"
import { config } from "@/lib/config"
import {
  fetchLine,
  formatViews,
  isRange,
  RANGE_LABELS,
  STORY_PARTS,
  type ViralRange,
} from "@/lib/viral"

type ViralClip = InferResponseType<typeof apiClient.v1.viral.$get, 200>["data"]["clips"][number]
type Platform = ViralClip["platform"]

const PER_PAGE = 24
const PLATFORMS = Object.keys(PLATFORM_LABELS) as Platform[]
const LIST_KEY = ["viral"]
const FETCH_KEY = ["viral-fetch"]
// How often a running fetch is re-read, so the count climbs as clips land.
const FETCH_REFRESH_MS = 2_000

const videoUrl = (id: string) => `${config.api.url}/api/v1/viral/${id}/video`

function Story({ story }: { story: NonNullable<ViralClip["story"]> }) {
  return (
    <dl className="flex flex-col gap-2 text-sm">
      {STORY_PARTS.map(([key, label]) => (
        <div key={key}>
          <dt className="font-medium">{label}</dt>
          <dd className="text-muted-foreground">{story[key]}</dd>
        </div>
      ))}
    </dl>
  )
}

function ViralCard({ clip, onDelete }: { clip: ViralClip; onDelete: (clip: ViralClip) => void }) {
  const queryClient = useQueryClient()
  const write = useMutation({
    mutationFn: async (fresh: boolean) => {
      const { data, error } = await unwrap(
        apiClient.v1.viral[":id"].story.$post({ json: { fresh }, param: { id: clip.id } }),
      )
      if (error) throw new Error(error.message)
      return data
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async ({ reason }) => {
      if (reason) toast.add({ title: `Written without AI. ${reason}`, type: "warning" })
      await queryClient.invalidateQueries({ queryKey: LIST_KEY })
    },
  })

  return (
    <Card className="pt-0">
      <video
        aria-label={clip.title || `Clip from ${clip.channel}`}
        className="bg-muted aspect-video w-full object-contain"
        controls
        preload="metadata"
        src={videoUrl(clip.id)}
      />
      <CardHeader>
        <CardTitle>{clip.title || `Clip from ${clip.channel}`}</CardTitle>
        <CardDescription>
          {clip.channel} · {formatViews(clip.views)}
          {clip.durationMs !== null && ` · ${formatDuration(clip.durationMs)}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{PLATFORM_LABELS[clip.platform]}</Badge>
          {clip.story && (
            <Badge variant="outline">
              {clip.story.by === "ai" ? "Story by AI" : "Story without AI"}
            </Badge>
          )}
        </div>
        {clip.story && <Story story={clip.story} />}
      </CardContent>
      <CardFooter className="mt-auto flex flex-wrap gap-2 pb-4">
        <Button
          variant={clip.story ? "outline" : "default"}
          size="sm"
          disabled={write.isPending}
          onClick={() => write.mutate(Boolean(clip.story))}
        >
          {write.isPending ? <Spinner /> : clip.story ? <RiRefreshLine /> : <RiQuillPenLine />}
          {write.isPending ? "Writing" : clip.story ? "Write again" : "Break it down"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          render={<a href={clip.url} target="_blank" rel="noreferrer" />}
        >
          <RiExternalLinkLine />
          Original
        </Button>
        <Button
          aria-label={`Delete ${clip.title || clip.id}`}
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
          onClick={() => onDelete(clip)}
        >
          <RiDeleteBinLine />
        </Button>
      </CardFooter>
    </Card>
  )
}

// The clips that took off for the signed-in user's streamers: fetch the latest top ones, watch them, and have each one's story broken down into a template to reuse.
export function ViralClips() {
  const queryClient = useQueryClient()
  const [platform, setPlatform] = React.useState<Platform | null>(null)
  const [range, setRange] = React.useState<ViralRange>("7d")
  const [pendingDelete, setPendingDelete] = React.useState<ViralClip | null>(null)

  const clips = useInfiniteQuery({
    queryKey: [...LIST_KEY, platform],
    queryFn: async ({ pageParam }) => {
      const { data, error } = await unwrap(
        apiClient.v1.viral.$get({
          query: {
            page: `${pageParam}`,
            perPage: `${PER_PAGE}`,
            platform: platform ? platform : undefined,
          },
        }),
      )
      if (error) throw new Error(error.message)
      return data
    },
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasNextPage ? last.page + 1 : undefined),
  })

  const fetchState = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.viral.fetch.$get())
      if (error) throw new Error(error.message)
      return data.fetch
    },
    queryKey: FETCH_KEY,
    refetchInterval: (query) => (query.state.data?.status === "running" ? FETCH_REFRESH_MS : false),
  })

  // A fetch that was seen running and is now done refreshes the grid once and says how it went.
  const wasRunning = React.useRef(false)
  React.useEffect(() => {
    const state = fetchState.data
    if (!state) return
    if (state.status === "running") wasRunning.current = true
    else if (wasRunning.current && state.status === "done") {
      wasRunning.current = false
      toast.add({ title: fetchLine(state), type: state.failed ? "warning" : "success" })
      void queryClient.invalidateQueries({ queryKey: LIST_KEY })
    }
  }, [fetchState.data, queryClient])

  const startFetch = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.viral.fetch.$post({ json: { range, top: 5 } }),
      )
      if (error) throw new Error(error.message)
      return data.fetch
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (state) => queryClient.setQueryData(FETCH_KEY, state),
  })

  const remove = useMutation({
    mutationFn: async (clip: ViralClip) => {
      const { error } = await unwrap(apiClient.v1.viral[":id"].$delete({ param: { id: clip.id } }))
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: async () => {
      setPendingDelete(null)
      await queryClient.invalidateQueries({ queryKey: LIST_KEY })
    },
  })

  const rows = clips.data ? clips.data.pages.flatMap((page) => page.clips) : []
  const total = clips.data ? clips.data.pages[0].total : 0
  const running = fetchState.data?.status === "running"

  return (
    <>
      <PageHeader
        title="Viral clips"
        description={
          clips.data
            ? `${total} ${total === 1 ? "clip" : "clips"} that took off for your streamers. Break one down, then make yours the same way.`
            : "The clips that took off for your streamers, to learn from."
        }
        actions={
          <>
            <NativeSelect
              aria-label="How far back"
              value={range}
              disabled={running}
              onChange={(event) => {
                if (isRange(event.target.value)) setRange(event.target.value)
              }}
            >
              {RANGE_LABELS.map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button disabled={running || startFetch.isPending} onClick={() => startFetch.mutate()}>
              {running || startFetch.isPending ? <Spinner /> : <RiDownloadCloudLine />}
              Fetch top clips
            </Button>
          </>
        }
      />
      {running && fetchState.data && (
        <Alert className="mb-6">
          <AlertTitle>Fetching the top 5 of each streamer you track</AlertTitle>
          <AlertDescription>{fetchLine(fetchState.data)}</AlertDescription>
        </Alert>
      )}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="Platform"
          variant="outline"
          value={[platform ? platform : "all"]}
          onValueChange={(value) => {
            const next = value[0]
            setPlatform(PLATFORMS.find((entry) => entry === next) ?? null)
          }}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          {PLATFORMS.map((entry) => (
            <ToggleGroupItem key={entry} value={entry}>
              {PLATFORM_LABELS[entry]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {clips.isPending ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : clips.isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Could not load viral clips</EmptyTitle>
            <EmptyDescription>{clips.error.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {platform ? `No ${PLATFORM_LABELS[platform]} viral clips` : "No viral clips yet"}
            </EmptyTitle>
            <EmptyDescription>
              Fetch top clips downloads the most viewed clips of every streamer you track.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((clip) => (
              <ViralCard key={clip.id} clip={clip} onDelete={setPendingDelete} />
            ))}
          </div>
          {clips.hasNextPage && (
            <div className="mt-6 flex justify-center">
              <Button
                variant="outline"
                disabled={clips.isFetchingNextPage}
                onClick={() => clips.fetchNextPage()}
              >
                {clips.isFetchingNextPage && <Spinner />}
                Load more
              </Button>
            </div>
          )}
        </>
      )}
      <ConfirmDialog
        action="Delete"
        description="The video and its story are removed from disk. A later fetch downloads it again if it is still on top."
        onConfirm={() => {
          if (pendingDelete) remove.mutate(pendingDelete)
        }}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        open={pendingDelete !== null}
        pending={remove.isPending}
        title={
          pendingDelete ? `Delete "${pendingDelete.title || pendingDelete.id}"?` : "Delete clip?"
        }
        variant="destructive"
      />
    </>
  )
}
