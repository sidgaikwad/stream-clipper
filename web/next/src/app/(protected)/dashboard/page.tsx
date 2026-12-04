import { ClipLibrary } from "@/components/dashboard/clip-library"
import { PageShell } from "@/components/shell/page-shell"

export default function Page() {
  return (
    <PageShell size="lg" className="flex flex-1 flex-col">
      <ClipLibrary />
    </PageShell>
  )
}
