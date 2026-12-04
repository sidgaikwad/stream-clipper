"use client"

import { RiDownloadLine, RiExternalLinkLine, RiFolderDownloadLine } from "@remixicon/react"
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import * as React from "react"

import { PageHeader } from "@/components/shell/page-header"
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
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { apiClient, unwrap } from "@/lib/api/client"
import { clipTitle, formatDuration, PLATFORM_LABELS, sourceLink, spikeLabel } from "@/lib/clips"
import { config } from "@/lib/config"
import { relativeTime } from "@/lib/time"

type Clip = InferResponseType<typeof apiClient.v1.clips.$get, 200>["data"]["clips"][number]
type Platform = Clip["platform"]
type Sort = "createdAt" | "reviewScore"

const PER_PAGE = 24
const PLATFORMS = Object.keys(PLATFORM_LABELS) as Platform[]

const videoUrl = (id: string) => `${config.api.url}/api/v1/clips/${id}/video`

function ClipCard({ clip }: { clip: Clip }) {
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
      </CardFooter>
    </Card>
  )
}

// The signed-in user's clips as a grid of players, with the two things a library needs first: narrowing to one platform and ranking by the AI score.
export function ClipLibrary() {
  const queryClient = useQueryClient()
  const [platform, setPlatform] = React.useState<Platform | null>(null)
  const [sort, setSort] = React.useState<Sort>("createdAt")

  // queryFn sits above getNextPageParam on purpose: the page type is inferred from it, top to bottom.
  const clips = useInfiniteQuery({
    queryKey: ["clips", platform, sort],
    queryFn: async ({ pageParam }) => {
      const { data, error } = await unwrap(
        apiClient.v1.clips.$get({
          query: {
            page: `${pageParam}`,
            perPage: `${PER_PAGE}`,
            platform: platform ? platform : undefined,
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
      await queryClient.invalidateQueries({ queryKey: ["clips"] })
    },
  })

  const rows = clips.data ? clips.data.pages.flatMap((page) => page.clips) : []
  const total = clips.data ? clips.data.pages[0].total : 0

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
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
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
        <ToggleGroup
          aria-label="Sort"
          variant="outline"
          value={[sort]}
          onValueChange={(value) =>
            setSort(value[0] === "reviewScore" ? "reviewScore" : "createdAt")
          }
        >
          <ToggleGroupItem value="createdAt">Newest</ToggleGroupItem>
          <ToggleGroupItem value="reviewScore">Top rated</ToggleGroupItem>
        </ToggleGroup>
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
            <EmptyTitle>
              {platform ? `No ${PLATFORM_LABELS[platform]} clips` : "No clips yet"}
            </EmptyTitle>
            <EmptyDescription>
              Run the clipper, then use Import from disk to bring its clips in.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((clip) => (
              <ClipCard key={clip.id} clip={clip} />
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
    </>
  )
}
