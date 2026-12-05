import { EditSuggestions } from "@/components/dashboard/edit-suggestions"
import { PageShell } from "@/components/shell/page-shell"

export default function Page() {
  return (
    <PageShell className="flex flex-1 flex-col">
      <EditSuggestions />
    </PageShell>
  )
}
