import { ShortEditor } from "@/components/dashboard/short-editor"
import { PageShell } from "@/components/shell/page-shell"

// ?suggestion=<id> opens the editor filled in from that suggestion on the Suggestions page.
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ suggestion?: string | string[] }>
}) {
  const { suggestion } = await searchParams
  return (
    <PageShell className="flex flex-1 flex-col">
      <ShortEditor suggestionId={typeof suggestion === "string" ? suggestion : undefined} />
    </PageShell>
  )
}
