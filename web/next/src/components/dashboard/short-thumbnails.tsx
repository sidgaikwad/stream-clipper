"use client"

import { RiImageLine, RiRefreshLine } from "@remixicon/react"
import { useMutation } from "@tanstack/react-query"
import { cn } from "cn"
import type { InferResponseType } from "hono/client"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import { config } from "@/lib/config"
import { thumbnailLine, thumbnailUrl } from "@/lib/shorts"

type Thumbnails = InferResponseType<
  (typeof apiClient.v1.shorts)[":id"]["thumbnails"]["$post"],
  200
>["data"]["thumbnails"]

// A finished Short's thumbnails: make them, pick the one that goes up with it (or none), and make them again.
export function ShortThumbnails({
  onChange,
  shortId,
  thumbnails,
}: {
  onChange: () => Promise<unknown>
  shortId: string
  thumbnails: Thumbnails | null
}) {
  const make = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts[":id"].thumbnails.$post({ param: { id: shortId } }),
      )
      if (error) throw new Error(error.message)
      return data.thumbnails
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: onChange,
  })

  const choose = useMutation({
    mutationFn: async (number: number | null) => {
      const { error } = await unwrap(
        apiClient.v1.shorts[":id"].thumbnails.choice.$post({
          json: { number },
          param: { id: shortId },
        }),
      )
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: onChange,
  })

  if (!thumbnails) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={make.isPending} onClick={() => make.mutate()}>
          {make.isPending ? <Spinner /> : <RiImageLine />}
          {make.isPending ? "Making thumbnails" : "Make thumbnails"}
        </Button>
        {make.isPending && (
          <span className="text-muted-foreground text-xs">Takes about half a minute.</span>
        )}
      </div>
    )
  }

  // The pick shows at once; the list catches up when the server has it.
  const chosen = choose.isPending ? choose.variables : thumbnails.chosen
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label="Thumbnail" className="flex flex-wrap items-end gap-2">
        {thumbnails.items.map((item, index) => {
          const number = index + 1
          return (
            <button
              key={number}
              type="button"
              role="radio"
              aria-checked={chosen === number}
              aria-label={`Thumbnail ${number}: ${item.text}`}
              disabled={make.isPending}
              className={cn(
                "ring-offset-background overflow-hidden rounded-md ring-offset-2 transition-opacity",
                chosen === number
                  ? "ring-primary ring-2"
                  : "ring-border opacity-70 ring-1 hover:opacity-100",
              )}
              onClick={() => choose.mutate(number)}
            >
              <img
                alt=""
                className="bg-muted aspect-9/16 w-16 object-cover"
                src={thumbnailUrl(config.api.url, shortId, number, thumbnails.madeAt)}
              />
            </button>
          )
        })}
        <Button
          role="radio"
          aria-checked={chosen === null}
          variant={chosen === null ? "secondary" : "ghost"}
          size="sm"
          disabled={make.isPending}
          onClick={() => choose.mutate(null)}
        >
          None
        </Button>
        <Button variant="ghost" size="sm" disabled={make.isPending} onClick={() => make.mutate()}>
          {make.isPending ? <Spinner /> : <RiRefreshLine />}
          {make.isPending ? "Making thumbnails" : "Make again"}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">{thumbnailLine({ ...thumbnails, chosen })}</p>
    </div>
  )
}
