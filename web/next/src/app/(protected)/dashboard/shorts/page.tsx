import { ShortEditor } from "@/components/dashboard/short-editor"
import { PageShell } from "@/components/shell/page-shell"

export default function Page() {
  return (
    <PageShell className="flex flex-1 flex-col">
      <ShortEditor />
    </PageShell>
  )
}
