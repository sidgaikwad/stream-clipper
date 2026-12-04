import { StreamerList } from "@/components/dashboard/streamer-list"
import { PageShell } from "@/components/shell/page-shell"

export default function Page() {
  return (
    <PageShell className="flex flex-1 flex-col">
      <StreamerList />
    </PageShell>
  )
}
