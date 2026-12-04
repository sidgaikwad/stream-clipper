import { HypedClips } from "@/components/dashboard/hyped-clips"
import { PageShell } from "@/components/shell/page-shell"

export default function Page() {
  return (
    <PageShell className="flex flex-1 flex-col">
      <HypedClips />
    </PageShell>
  )
}
