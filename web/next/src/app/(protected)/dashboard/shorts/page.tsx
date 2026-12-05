import { ShortEditor } from "@/components/dashboard/short-editor"
import { PageShell } from "@/components/shell/page-shell"

const one = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined

// ?suggestion=<id> opens the editor filled in from that suggestion on the Suggestions page; ?clip=<id> opens it holding that clip, its hook text and title started from ?hook= and ?title= when given, as Edit in Shorts on Viral clips does.
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    clip?: string | string[]
    hook?: string | string[]
    suggestion?: string | string[]
    title?: string | string[]
  }>
}) {
  const { clip, hook, suggestion, title } = await searchParams
  return (
    <PageShell className="flex flex-1 flex-col">
      <ShortEditor
        clipId={one(clip)}
        hook={one(hook)}
        suggestionId={one(suggestion)}
        title={one(title)}
      />
    </PageShell>
  )
}
