"use client"

import {
  RiDeleteBinLine,
  RiDownloadCloudLine,
  RiExternalLinkLine,
  RiQuillPenLine,
  RiRefreshLine,
  RiScissorsCutLine,
  RiStopCircleLine,
  RiUserLine,
} from "@remixicon/react"
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import { useRouter } from "next/navigation"
import * as React from "react"

import { ConfirmDialog } from "@/components/common/confirm-dialog"
import { SearchInput } from "@/components/dashboard/search-input"
import { loadAllPages, SelectionBar, useSelection } from "@/components/dashboard/selection"
import { PageHeader } from "@/components/shell/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { apiClient, unwrap } from "@/lib/api/client"
import { formatDuration, PLATFORM_LABELS } from "@/lib/clips"
import { config } from "@/lib/config"
import { clipEditorHref } from "@/lib/edit-plans"
import { deletedLine, deleteInBatches } from "@/lib/selection"
import {
  channelInput,
  channelLabel,
  DEFAULT_MIN_VIEWS,
  fetchLine,
  formatViews,
  isRange,
  MIN_VIEWS_LABELS,
  RANGE_LABELS,
  STORY_PARTS,
  toMinViews,
  toViralOrder,
  VIRAL_ORDERS,
  type ViralRange,
} from "@/lib/viral"

type ViralClip = InferResponseType<typeof apiClient.v1.viral.$get, 200>["data"]["clips"][number]
type Platform = ViralClip["platform"]

const PER_PAGE = 24
const PLATFORMS = Object.keys(PLATFORM_LABELS) as Platform[]
const LIST_KEY = ["viral"]
const FETCH_KEY = ["viral-fetch"]
const STREAMERS_KEY = ["channels", "viral"]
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

function ViralCard({
  clip,
  onDelete,
  onSelect,
  selected,
}: {
  clip: ViralClip
  onDelete: (clip: ViralClip) => void
  onSelect: (id: string, on: boolean) => void
  selected: boolean
}) {
  const queryClient = useQueryClient()
  const router = useRouter()
  // Copies the clip into the clips, then opens the Shorts editor with it put in, starting its text from its breakdown once there is one. A breakdown written without AI quotes the clip's own words as its setup and payoff, which are no voiceover, so only Claude's are passed on; any breakdown that heard speech turns captions on.
  const edit = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.viral[":id"].clip.$post({ param: { id: clip.id } }),
      )
      if (error) throw new Error(error.message)
      return data
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async ({ clipId }) => {
      await queryClient.invalidateQueries({ queryKey: ["clips"] })
      const story = clip.story
      const written = story?.by === "ai"
      router.push(
        clipEditorHref(clipId, {
          captions: Boolean(story?.transcript.trim()),
          hook: story?.hook,
          payoff: written ? story?.payoff : undefined,
          setup: written ? story?.setup : undefined,
          title: story?.titleIdea,
        }),
      )
    },
  })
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
        <CardAction>
          <Checkbox
            aria-label={`Select ${clip.title || clip.id}`}
            checked={selected}
            onCheckedChange={(checked) => onSelect(clip.id, checked)}
          />
        </CardAction>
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
      <CardFooter className="mt-auto flex flex-col gap-2 pb-4">
        <div className="flex w-full flex-wrap gap-2">
          <Button
            variant={clip.story ? "outline" : "default"}
            size="sm"
            className="grow"
            disabled={write.isPending}
            onClick={() => write.mutate(Boolean(clip.story))}
          >
            {write.isPending ? <Spinner /> : clip.story ? <RiRefreshLine /> : <RiQuillPenLine />}
            {write.isPending ? "Writing" : clip.story ? "Write again" : "Break it down"}
          </Button>
          <Button
            variant={clip.story ? "default" : "outline"}
            size="sm"
            className="grow"
            disabled={edit.isPending || edit.isSuccess}
            onClick={() => edit.mutate()}
          >
            {edit.isPending || edit.isSuccess ? <Spinner /> : <RiScissorsCutLine />}
            Edit in Shorts
          </Button>
        </div>
        <div className="flex w-full items-center gap-2">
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
        </div>
      </CardFooter>
    </Card>
  )
}

// The clips that took off for the signed-in user's streamers: fetch the latest top ones over a views floor, for everyone or one streamer, find and sort them, watch them, delete what is not worth keeping, and have each one's story broken down into a template to reuse.
export function ViralClips() {
  const queryClient = useQueryClient()
  const streamerList = React.useId()
  // One streamer, typed the way the Streamers page takes one; a fetch then gets just theirs, adding them paused if they are not tracked.
  const [streamer, setStreamer] = React.useState("")
  const channel = useDebouncedValue(streamer.trim())
  const [platform, setPlatform] = React.useState<Platform | null>(null)
  const [range, setRange] = React.useState<ViralRange>("7d")
  const [minViews, setMinViews] = React.useState(DEFAULT_MIN_VIEWS)
  const [order, setOrder] = React.useState(VIRAL_ORDERS[0][0])
  const [search, setSearch] = React.useState("")
  const q = useDebouncedValue(search.trim())
  const [pendingDelete, setPendingDelete] = React.useState<string[] | null>(null)
  const [selectingAll, setSelectingAll] = React.useState(false)
  const selection = useSelection()
  const { dir, sort } = toViralOrder(order)
  const listKey = [...LIST_KEY, channel, platform, minViews, q, sort, dir]

  // A change of filter clears the picks, so a card no longer on screen is never deleted by surprise.
  const filterKey = listKey.join("|")
  const { clear } = selection
  React.useEffect(() => clear(), [filterKey])

  const clips = useInfiniteQuery({
    queryKey: listKey,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await unwrap(
        apiClient.v1.viral.$get({
          query: {
            channel: channel ? channel : undefined,
            dir,
            minViews: `${minViews}`,
            page: `${pageParam}`,
            perPage: `${PER_PAGE}`,
            platform: platform ? platform : undefined,
            q: q ? q : undefined,
            sort,
          },
        }),
      )
      if (error) throw new Error(error.message)
      return data
    },
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasNextPage ? last.page + 1 : undefined),
  })

  // The streamers already tracked, paused ones too, suggested as the box is typed in.
  const streamers = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.channels.$get({ query: {} }))
      if (error) throw new Error(error.message)
      return data.channels
    },
    queryKey: STREAMERS_KEY,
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

  // A fetch that was seen running and has now finished or been stopped refreshes the grid once and says how it went.
  const wasRunning = React.useRef(false)
  React.useEffect(() => {
    const state = fetchState.data
    if (!state) return
    if (state.status === "running") wasRunning.current = true
    else if (wasRunning.current && (state.status === "done" || state.status === "stopped")) {
      wasRunning.current = false
      toast.add({
        title: fetchLine(state),
        type: state.failed ? "warning" : state.status === "stopped" ? "info" : "success",
      })
      void queryClient.invalidateQueries({ queryKey: LIST_KEY })
    }
  }, [fetchState.data, queryClient])

  const startFetch = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.viral.fetch.$post({
          json: { channel: channel ? channel : undefined, minViews, range, top: 5 },
        }),
      )
      if (error) throw new Error(error.message)
      return data.fetch
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async (state) => {
      queryClient.setQueryData(FETCH_KEY, state)
      // A streamer added paused shows on the Streamers page, and the list now counts them as tracked.
      if (state.added) {
        await queryClient.invalidateQueries({ queryKey: ["channels"] })
        await queryClient.invalidateQueries({ queryKey: LIST_KEY })
      }
    },
  })

  const stopFetch = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.viral.fetch.stop.$post())
      if (error) throw new Error(error.message)
      return data.fetch
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (state) => queryClient.setQueryData(FETCH_KEY, state),
  })

  const remove = useMutation({
    mutationFn: (ids: string[]) =>
      deleteInBatches(ids, (group) =>
        unwrap(apiClient.v1.viral.delete.$post({ json: { ids: group } })),
      ),
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (tally) =>
      toast.add({ title: deletedLine(tally, "clip"), type: tally.failed ? "warning" : "success" }),
    onSettled: async () => {
      setPendingDelete(null)
      selection.clear()
      await queryClient.invalidateQueries({ queryKey: LIST_KEY })
    },
  })

  // Every clip the filters match, not just the pages loaded so far, so delete-all reaches them all.
  const selectAll = async () => {
    setSelectingAll(true)
    try {
      const pages = await loadAllPages(clips)
      selection.replace(pages.flatMap((page) => page.clips.map((clip) => clip.id)))
    } finally {
      setSelectingAll(false)
    }
  }

  const rows = clips.data ? clips.data.pages.flatMap((page) => page.clips) : []
  const total = clips.data ? clips.data.pages[0].total : 0
  // The streamer the list was narrowed to, as the API read the box, and whether they are tracked.
  const picked = clips.data ? clips.data.pages[0].channel : null
  const running = fetchState.data?.status === "running"
  const fetching = running ? fetchState.data?.channel : null
  const floorLabel = MIN_VIEWS_LABELS.find(([floor]) => floor === minViews)?.[1] ?? ""
  const filtered = Boolean(channel || platform || q || minViews)
  const fetchName = picked ? picked.name : channel
  // Narrowed to one streamer and nothing else that could hide their clips but the views floor.
  const onlyStreamer = picked && !platform && !q ? picked : null
  const emptyTitle = onlyStreamer
    ? `No viral clips from ${channelLabel(onlyStreamer)} yet`
    : filtered
      ? "No viral clips match"
      : "No viral clips yet"
  const emptyDescription =
    picked && !picked.tracked
      ? `${picked.name} is not one of your streamers. Fetch ${picked.name}'s top clips adds them, paused so they are not recorded, and downloads their most viewed ones.`
      : onlyStreamer
        ? `Fetch ${onlyStreamer.name}'s top clips downloads their most viewed ones${minViews ? ", or lower the views floor" : ""}.`
        : filtered
          ? "Try another search, streamer, platform or views floor."
          : "Fetch top clips downloads the most viewed clips of every streamer you track."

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
            {running ? (
              <Button
                variant="outline"
                disabled={stopFetch.isPending}
                onClick={() => stopFetch.mutate()}
              >
                {stopFetch.isPending ? <Spinner /> : <RiStopCircleLine />}
                Stop
              </Button>
            ) : (
              <Button disabled={startFetch.isPending} onClick={() => startFetch.mutate()}>
                {startFetch.isPending ? <Spinner /> : <RiDownloadCloudLine />}
                <span>
                  Fetch
                  {fetchName && <span className="hidden sm:inline">{` ${fetchName}'s`}</span>}
                  {" top clips"}
                </span>
              </Button>
            )}
          </>
        }
      />
      {running && fetchState.data && (
        <Alert className="mb-6">
          <Spinner />
          <AlertTitle>
            {fetching
              ? `Fetching the top 5 of ${channelLabel(fetching)}`
              : "Fetching the top 5 of each streamer you track"}
            {minViews ? `, ${floorLabel} only` : ""}
          </AlertTitle>
          <AlertDescription>{fetchLine(fetchState.data)}</AlertDescription>
        </Alert>
      )}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <SearchInput label="Search titles and streamers" value={search} onChange={setSearch} />
        <InputGroup className="w-full sm:w-64">
          <InputGroupAddon>
            <RiUserLine />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Streamer"
            list={streamerList}
            placeholder="Streamer or channel link"
            type="search"
            value={streamer}
            onChange={(event) => setStreamer(event.target.value)}
          />
        </InputGroup>
        <datalist id={streamerList}>
          {streamers.data?.map((row) => (
            <option key={row.id} value={channelInput(row)} label={channelLabel(row)} />
          ))}
        </datalist>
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
        <NativeSelect
          aria-label="Views floor"
          value={`${minViews}`}
          onChange={(event) => setMinViews(toMinViews(event.target.value))}
        >
          {MIN_VIEWS_LABELS.map(([floor, label]) => (
            <NativeSelectOption key={floor} value={`${floor}`}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Sort"
          value={order}
          onChange={(event) => setOrder(event.target.value)}
        >
          {VIRAL_ORDERS.map(([value, label]) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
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
            <EmptyTitle>{emptyTitle}</EmptyTitle>
            <EmptyDescription>{emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((clip) => (
              <ViralCard
                key={clip.id}
                clip={clip}
                onDelete={(picked) => setPendingDelete([picked.id])}
                onSelect={selection.toggle}
                selected={selection.ids.has(clip.id)}
              />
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
          <SelectionBar
            count={selection.ids.size}
            deleting={remove.isPending}
            onCancel={selection.clear}
            onDelete={() => setPendingDelete([...selection.ids])}
            onSelectAll={() => void selectAll()}
            selectingAll={selectingAll}
            total={total}
          />
        </>
      )}
      <ConfirmDialog
        action="Delete"
        description="The videos and their stories are removed from disk. A later fetch downloads one again if it is still on top."
        onConfirm={() => {
          if (pendingDelete) remove.mutate(pendingDelete)
        }}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        open={pendingDelete !== null}
        pending={remove.isPending}
        title={
          pendingDelete?.length === 1
            ? `Delete ${rows.find((clip) => clip.id === pendingDelete[0])?.title || "this clip"}?`
            : `Delete ${pendingDelete?.length ?? 0} clips?`
        }
        variant="destructive"
      />
    </>
  )
}
