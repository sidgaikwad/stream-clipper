"use client"

import { RiCloseLine, RiDownloadLine } from "@remixicon/react"
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import * as React from "react"

import { ConfirmDialog } from "@/components/common/confirm-dialog"
import { PostButton, ShortPosts, useInstagramPosts } from "@/components/dashboard/instagram-post"
import { SearchInput } from "@/components/dashboard/search-input"
import { loadAllPages, SelectionBar, useSelection } from "@/components/dashboard/selection"
import { ShortThumbnails } from "@/components/dashboard/short-thumbnails"
import {
  ShortUploads,
  UploadButton,
  useYoutubeUploads,
} from "@/components/dashboard/youtube-upload"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { apiClient, unwrap } from "@/lib/api/client"
import { config } from "@/lib/config"
import { KIND_LABELS } from "@/lib/edit-plans"
import { deletedLine, deleteInBatches } from "@/lib/selection"
import {
  deleteShortsWarning,
  EDIT_LABELS,
  SHORT_ORDERS,
  templateOf,
  toShortOrder,
} from "@/lib/shorts"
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
const PER_PAGE = 50

const shortVideo = (id: string) => `${config.api.url}/api/v1/shorts/${id}/video`
const isWorking = (status: Short["status"]) => status === "queued" || status === "running"

function ShortRow({
  onRemove,
  onSelect,
  posts,
  selected,
  short,
  uploads,
}: {
  onRemove: () => void
  onSelect: (id: string, on: boolean) => void
  posts: Post[]
  selected: boolean
  short: Short
  uploads: Upload[]
}) {
  const queryClient = useQueryClient()
  const template = templateOf(short.template)
  return (
    <Item variant="outline" className="items-start">
      <Checkbox
        aria-label={`Select ${short.title ? short.title : template.name}`}
        checked={selected}
        onCheckedChange={(checked) => onSelect(short.id, checked)}
      />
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
          {short.auto && short.auto.kind !== "coldOpen" && (
            <Badge>{KIND_LABELS[short.auto.kind]}</Badge>
          )}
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
        {short.auto?.reason && (
          <ItemDescription className="line-clamp-none">Why: {short.auto.reason}</ItemDescription>
        )}
        <ShortUploads uploads={uploads} />
        <ShortPosts posts={posts} />
        {short.status === "done" && (
          <ShortThumbnails
            onChange={() => queryClient.invalidateQueries({ queryKey: SHORTS_KEY })}
            shortId={short.id}
            thumbnails={short.thumbnails}
          />
        )}
      </ItemContent>
      <ItemActions>
        {short.status === "done" && (
          <>
            <UploadButton
              copy={short.copy}
              shortId={short.id}
              shortTitle={short.title ? short.title : template.name}
            />
            <PostButton copy={short.copy} shortId={short.id} />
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

const deleteShorts = (ids: string[]) =>
  deleteInBatches(ids, (group) =>
    unwrap(apiClient.v1.shorts.delete.$post({ json: { ids: group } })),
  )

// One list of Shorts with a player, where each was posted, the buttons to post it, and delete: the ones made in the editor, or the ones the app made on its own. Search, order and select them, and delete one or every one that matches.
export function ShortList({
  auto,
  empty,
}: {
  auto: boolean
  empty: { description: string; title: string }
}) {
  const queryClient = useQueryClient()
  const orders = SHORT_ORDERS
  const [order, setOrder] = React.useState(orders[0][0])
  const [search, setSearch] = React.useState("")
  const q = useDebouncedValue(search.trim())
  const [pendingDelete, setPendingDelete] = React.useState<string[] | null>(null)
  const [selectingAll, setSelectingAll] = React.useState(false)
  const selection = useSelection()
  const { dir, sort } = toShortOrder(order)
  const listKey = [...SHORTS_KEY, "list", auto ? "auto" : "made", q, sort, dir]

  // A change of filter clears the picks, so a Short no longer on screen is never deleted by surprise.
  const filterKey = listKey.join("|")
  const { clear } = selection
  React.useEffect(() => clear(), [filterKey])

  const shorts = useInfiniteQuery({
    queryKey: listKey,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts.$get({
          query: {
            auto: auto ? "true" : "false",
            dir,
            page: `${pageParam}`,
            perPage: `${PER_PAGE}`,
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
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.shorts.some((short) => isWorking(short.status)))
        ? ACTIVE_REFRESH_MS
        : IDLE_REFRESH_MS,
  })

  const remove = useMutation({
    mutationFn: deleteShorts,
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (tally) => {
      if (tally.failed) toast.add({ title: deletedLine(tally, "Short"), type: "warning" })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: SHORTS_KEY }),
  })

  const removeSelected = useMutation({
    mutationFn: deleteShorts,
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (tally) =>
      toast.add({ title: deletedLine(tally, "Short"), type: tally.failed ? "warning" : "success" }),
    onSettled: async () => {
      setPendingDelete(null)
      selection.clear()
      await queryClient.invalidateQueries({ queryKey: SHORTS_KEY })
    },
  })

  const selectAll = async () => {
    setSelectingAll(true)
    try {
      const pages = await loadAllPages(shorts)
      selection.replace(pages.flatMap((page) => page.shorts.map((short) => short.id)))
    } finally {
      setSelectingAll(false)
    }
  }

  const instagramPosts = useInstagramPosts()
  const postsOf = (shortId: string) =>
    instagramPosts.data ? instagramPosts.data.filter((post) => post.shortId === shortId) : []
  const youtubeUploads = useYoutubeUploads()
  const uploadsOf = (shortId: string) =>
    youtubeUploads.data ? youtubeUploads.data.filter((upload) => upload.shortId === shortId) : []

  const rows = shorts.data ? shorts.data.pages.flatMap((page) => page.shorts) : []
  const total = shorts.data ? shorts.data.pages[0].total : 0
  const pendingCount = pendingDelete?.length ?? 0

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput label="Search titles" value={search} onChange={setSearch} />
        <NativeSelect
          aria-label="Sort"
          value={order}
          onChange={(event) => setOrder(event.target.value)}
        >
          {orders.map(([value, label]) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {shorts.isPending ? (
        <Spinner />
      ) : shorts.isError ? (
        <p className="text-destructive text-sm">{shorts.error.message}</p>
      ) : rows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{q ? "No Shorts match" : empty.title}</EmptyTitle>
            <EmptyDescription>{q ? "Try another search." : empty.description}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ItemGroup className="gap-2">
            {rows.map((short) => (
              <ShortRow
                key={short.id}
                short={short}
                posts={postsOf(short.id)}
                uploads={uploadsOf(short.id)}
                onRemove={() => remove.mutate([short.id])}
                onSelect={selection.toggle}
                selected={selection.ids.has(short.id)}
              />
            ))}
          </ItemGroup>
          {shorts.hasNextPage && (
            <div className="mt-6 flex justify-center">
              <Button
                variant="outline"
                disabled={shorts.isFetchingNextPage}
                onClick={() => shorts.fetchNextPage()}
              >
                {shorts.isFetchingNextPage && <Spinner />}
                Load more
              </Button>
            </div>
          )}
          <SelectionBar
            count={selection.ids.size}
            deleting={removeSelected.isPending}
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
        description={deleteShortsWarning(pendingCount)}
        onConfirm={() => {
          if (pendingDelete) removeSelected.mutate(pendingDelete)
        }}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        open={pendingDelete !== null}
        pending={removeSelected.isPending}
        title={pendingCount === 1 ? "Delete this Short?" : `Delete ${pendingCount} Shorts?`}
        variant="destructive"
      />
    </>
  )
}
