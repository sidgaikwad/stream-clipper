import { MAX_BATCH } from "@packages/config/console"

type DeleteAnswer = {
  data: { results: { id: string; ok: boolean }[] } | null
  error: { message: string } | null
}

export type DeleteTally = { deleted: number; error: string | null; failed: number }

// Sends the ids in groups the API takes in one request, one after another, and counts how each went. A group refused outright counts all its ids as failed.
export async function deleteInBatches(
  ids: string[],
  send: (group: string[]) => Promise<DeleteAnswer>,
): Promise<DeleteTally> {
  const tally: DeleteTally = { deleted: 0, error: null, failed: 0 }
  for (let start = 0; start < ids.length; start += MAX_BATCH) {
    const group = ids.slice(start, start + MAX_BATCH)
    const { data, error } = await send(group)
    if (!data) {
      tally.failed += group.length
      tally.error = error?.message ?? tally.error
      continue
    }
    for (const result of data.results) {
      if (result.ok) tally.deleted += 1
      else tally.failed += 1
    }
  }
  return tally
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`

// One line on how a delete went, for its toast.
export function deletedLine({ deleted, error, failed }: DeleteTally, noun: string): string {
  const done = `Deleted ${plural(deleted, noun)}`
  if (!failed) return `${done}.`
  return `${done}. ${failed} could not be deleted${error ? `: ${error}` : ""}.`
}
