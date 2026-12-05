"use client"

import {
  RiDeleteBinLine,
  RiDownloadLine,
  RiExternalLinkLine,
  RiFolderDownloadLine,
} from "@remixicon/react"
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import * as React from "react"

import { ConfirmDialog } from "@/components/common/confirm-dialog"
import { SearchInput } from "@/components/dashboard/search-input"
import { loadAllPages, SelectionBar, useSelection } from "@/components/dashboard/selection"
import { PageHeader } from "@/components/shell/page-header"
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
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { apiClient, unwrap } from "@/lib/api/client"
import {
  CLIP_ORDERS,
  clipTitle,
  deleteClipsWarning,
  formatDuration,
  PLATFORM_LABELS,
  sourceLink,
  spikeLabel,
  toClipOrder,
} from "@/lib/clips"
import { config } from "@/lib/config"
import { deletedLine, deleteInBatches } from "@/lib/selection"
import { relativeTime } from "@/lib/time"

type Clip = InferResponseType<typeof apiClient.v1.clips.$get, 200>["data"]["clips"][number]
type Platform = Clip["platform"]

const PER_PAGE = 24
const PLATFORMS = Object.keys(PLATFORM_LABELS) as Platform[]

const videoUrl = (id: string) => `${config.api.url}/api/v1/clips/${id}/video`

function ClipCard({
  clip,
  onDelete,
  onSelect,
  selected,
}: {
  clip: Clip
  onDelete: (clip: Clip) => void
  onSelect: (id: string, on: boolean) => void
  selected: boolean
}) {
  const source = sourceLink(clip)
  return (
    <Card className="pt-0">
      <video
        aria-label={clipTitle(clip)}
        className="bg-muted aspect-video w-full"
        controls
        preload="metadata"
        src={videoUrl(clip.id)}
      />
      <CardHeader>
        <CardTitle>{clipTitle(clip)}</CardTitle>
        <CardDescription>
          {clip.channelName} · {relativeTime(clip.createdAt, new Date())} ·{" "}
          {formatDuration(clip.durationMs)}
        </CardDescription>
        <CardAction>
          <Checkbox
            aria-label={`Select ${clipTitle(clip)}`}
            checked={selected}
            onCheckedChange={(checked) => onSelect(clip.id, checked)}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{PLATFORM_LABELS[clip.platform]}</Badge>
          {clip.reviewScore === null ? (
            <Badge variant="outline">Not rated</Badge>
          ) : (
            <Badge>{clip.reviewScore}/10</Badge>
          )}
        </div>
        <p className="text-muted-foreground">
          {clip.reviewReason ? clip.reviewReason : spikeLabel(clip)}
        </p>
      </CardContent>
      <CardFooter className="mt-auto flex flex-wrap gap-2 pb-4">
        <Button
          variant="outline"
          size="sm"
          render={<a href={videoUrl(clip.id)} download={`${clipTitle(clip)}.mp4`} />}
        >
          <RiDownloadLine />
          Download
        </Button>
        {source && (
          <Button
            variant="ghost"
            size="sm"
            render={<a href={source.href} target="_blank" rel="noreferrer" />}
          >
            <RiExternalLinkLine />
            {source.label}
          </Button>
        )}
        <Button
          aria-label={`Delete ${clipTitle(clip)}`}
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

const LIST_KEY = ["clips"]

// The signed-in user's clips as a grid of players: search them, narrow to one platform, order them, and delete the ones not worth keeping, one at a time or all that match.
export function ClipLibrary() {
  const queryClient = useQueryClient()
  const [platform, setPlatform] = React.useState<Platform | null>(null)
  const [order, setOrder] = React.useState(CLIP_ORDERS[0][0])
  const [search, setSearch] = React.useState("")
  const q = useDebouncedValue(search.trim())
  const [pendingDelete, setPendingDelete] = React.useState<string[] | null>(null)
  const [selectingAll, setSelectingAll] = React.useState(false)
  const selection = useSelection()
  const { dir, sort } = toClipOrder(order)
  const listKey = [...LIST_KEY, platform, q, sort, dir]

  // A change of filter clears the picks, so a card no longer on screen is never deleted by surprise.
  const filterKey = listKey.join("|")
  const { clear } = selection
  React.useEffect(() => clear(), [filterKey])

  // queryFn sits above getNextPageParam on purpose: the page type is inferred from it, top to bottom.
  const clips = useInfiniteQuery({
    queryKey: listKey,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await unwrap(
        apiClient.v1.clips.$get({
          query: {
            dir,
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

  const remove = useMutation({
    mutationFn: (ids: string[]) =>
      deleteInBatches(ids, (group) =>
        unwrap(apiClient.v1.clips.delete.$post({ json: { ids: group } })),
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

  const selectAll = async () => {
    setSelectingAll(true)
    try {
      const pages = await loadAllPages(clips)
      selection.replace(pages.flatMap((page) => page.clips.map((clip) => clip.id)))
    } finally {
      setSelectingAll(false)
    }
  }

  const importClips = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.clips.import.$post())
      if (error) throw new Error(error.message)
      return data
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async ({ found, imported }) => {
      toast.add({
        title: imported
          ? `Added ${imported} new ${imported === 1 ? "clip" : "clips"}`
          : `Nothing new: all ${found} clips on disk are already here`,
        type: "success",
      })
      await queryClient.invalidateQueries({ queryKey: LIST_KEY })
    },
  })

  const rows = clips.data ? clips.data.pages.flatMap((page) => page.clips) : []
  const total = clips.data ? clips.data.pages[0].total : 0
  const pendingRows = pendingDelete ? rows.filter((clip) => pendingDelete.includes(clip.id)) : []
  const filtered = Boolean(platform || q)

  return (
    <>
      <PageHeader
        title="Clips"
        description={
          clips.data
            ? `${total} ${total === 1 ? "clip" : "clips"} from your streamers.`
            : "Every moment the clipper has cut from your streamers."
        }
        actions={
          <Button disabled={importClips.isPending} onClick={() => importClips.mutate()}>
            {importClips.isPending ? <Spinner /> : <RiFolderDownloadLine />}
            Import from disk
          </Button>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <SearchInput label="Search titles and streamers" value={search} onChange={setSearch} />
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
          aria-label="Sort"
          value={order}
          onChange={(event) => setOrder(event.target.value)}
        >
          {CLIP_ORDERS.map(([value, label]) => (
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
            <EmptyTitle>Could not load clips</EmptyTitle>
            <EmptyDescription>{clips.error.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{filtered ? "No clips match" : "No clips yet"}</EmptyTitle>
            <EmptyDescription>
              {filtered
                ? "Try another search or platform."
                : "Run the clipper, then use Import from disk to bring its clips in."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((clip) => (
              <ClipCard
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
        description={deleteClipsWarning(
          pendingRows.length,
          pendingRows.filter((clip) => clip.inShort).length,
        )}
        onConfirm={() => {
          if (pendingDelete) remove.mutate(pendingDelete)
        }}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        open={pendingDelete !== null}
        pending={remove.isPending}
        title={
          pendingRows.length === 1
            ? `Delete ${clipTitle(pendingRows[0])}?`
            : `Delete ${pendingRows.length} clips?`
        }
        variant="destructive"
      />
    </>
  )
}
