import { ViralClips } from "@/components/dashboard/viral-clips"
import { PageShell } from "@/components/shell/page-shell"

export default function Page() {
  return (
    <PageShell className="flex flex-1 flex-col">
      <ViralClips />
    </PageShell>
  )
}
