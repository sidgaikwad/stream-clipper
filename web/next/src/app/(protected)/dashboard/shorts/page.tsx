import { ShortEditor } from "@/components/dashboard/short-editor"
import { PageShell } from "@/components/shell/page-shell"

const one = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined

// ?suggestion=<id> opens the editor filled in from that suggestion on the Suggestions page; ?clip=<id> opens it holding that clip, its hook text, voiceover and title started from a viral breakdown's ?hook=, ?setup= and ?payoff=, and ?title= when given (else the clip's own title), and captions on with ?captions=1, as Edit in Shorts on Viral clips does.
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    captions?: string | string[]
    clip?: string | string[]
    hook?: string | string[]
    payoff?: string | string[]
    setup?: string | string[]
    suggestion?: string | string[]
    title?: string | string[]
  }>
}) {
  const { captions, clip, hook, payoff, setup, suggestion, title } = await searchParams
  return (
    <PageShell className="flex flex-1 flex-col">
      <ShortEditor
        clipId={one(clip)}
        story={{
          captions: one(captions) === "1",
          hook: one(hook),
          payoff: one(payoff),
          setup: one(setup),
          title: one(title),
        }}
        suggestionId={one(suggestion)}
      />
    </PageShell>
  )
}
