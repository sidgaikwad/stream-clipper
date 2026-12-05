"use client"

import { RiCheckboxMultipleLine, RiDeleteBinLine } from "@remixicon/react"
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

// Which cards are picked, by id. It lives with the page, which clears it when the filters change so a hidden card is never deleted by surprise.
export function useSelection() {
  const [ids, setIds] = React.useState<ReadonlySet<string>>(() => new Set())
  return {
    clear: () => setIds(new Set()),
    ids,
    replace: (next: string[]) => setIds(new Set(next)),
    toggle: (id: string, on: boolean) =>
      setIds((current) => {
        const next = new Set(current)
        if (on) next.add(id)
        else next.delete(id)
        return next
      }),
  }
}

type Paged<T> = { data: { pages: T[] } | undefined; hasNextPage: boolean }

// Loads every page the filters match, so Select all reaches the cards not on screen yet too.
export async function loadAllPages<T>(
  query: Paged<T> & { fetchNextPage: () => Promise<Paged<T>> },
) {
  let { data, hasNextPage } = query
  while (hasNextPage) ({ data, hasNextPage } = await query.fetchNextPage())
  return data?.pages ?? []
}

// The actions for the picked cards, floating over the bottom of the grid while any are picked, the way a table's selection bar does.
export function SelectionBar({
  count,
  deleting,
  onCancel,
  onDelete,
  onSelectAll,
  selectingAll,
  total,
}: {
  count: number
  deleting: boolean
  onCancel: () => void
  onDelete: () => void
  onSelectAll: () => void
  selectingAll: boolean
  total: number
}) {
  if (count === 0) return null
  return (
    <div className="pointer-events-none sticky bottom-6 z-20 mt-6 flex justify-center">
      <div
        role="group"
        aria-label={`Actions for ${count} selected`}
        className="bg-popover animate-in fade-in slide-in-from-bottom-2 pointer-events-auto flex items-center gap-1 rounded-md border p-1 shadow-md"
      >
        <span className="px-2 text-sm">
          {count} of {total} selected
        </span>
        {count < total && (
          <Button variant="ghost" disabled={selectingAll || deleting} onClick={onSelectAll}>
            {selectingAll ? <Spinner /> : <RiCheckboxMultipleLine />}
            Select all {total}
          </Button>
        )}
        <Button variant="destructive" disabled={selectingAll || deleting} onClick={onDelete}>
          {deleting ? <Spinner /> : <RiDeleteBinLine />}
          Delete
        </Button>
        <Button variant="ghost" disabled={deleting} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
