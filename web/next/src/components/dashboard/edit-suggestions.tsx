"use client"

import { RiEdit2Line, RiRefreshLine, RiSparklingLine } from "@remixicon/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import * as React from "react"

import { PageHeader } from "@/components/shell/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import { clipTitle, PLATFORM_LABELS } from "@/lib/clips"
import {
  editorHref,
  KIND_LABELS,
  newClipsLabel,
  PLAN_KEY,
  planSummary,
  startLabel,
  type EditPlan,
  type EditSuggestion,
} from "@/lib/edit-plans"
import { templateOf, type ShortTemplateId } from "@/lib/shorts"

function Line({ label, text }: { label: string; text: string }) {
  return (
    <p>
      <span className="text-muted-foreground">{label}: </span>
      {text}
    </p>
  )
}

function SuggestionCard({ suggestion }: { suggestion: EditSuggestion }) {
  const { countdown } = templateOf(suggestion.template as ShortTemplateId)
  const { intro, outro, places } = suggestion.voiceover
  return (
    <Card>
      <CardHeader>
        <CardTitle>{suggestion.title}</CardTitle>
        <CardDescription>{suggestion.reason}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{KIND_LABELS[suggestion.kind]}</Badge>
          <Badge variant="secondary">
            Template: {templateOf(suggestion.template as ShortTemplateId).name}
          </Badge>
          {suggestion.thumbnailText && (
            <Badge variant="outline">Thumbnail: {suggestion.thumbnailText}</Badge>
          )}
        </div>
        {suggestion.hook && <Line label="Hook on screen" text={suggestion.hook} />}
        <ol className="flex flex-col gap-1">
          {suggestion.clips.map((clip, index) => (
            <li key={clip.clipId} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-muted-foreground">
                {countdown ? `#${index + 1}` : `${index + 1}.`}
              </span>
              <span className="font-medium">{clipTitle(clip)}</span>
              <span className="text-muted-foreground">
                {clip.channelName} on {PLATFORM_LABELS[clip.platform]} · starts{" "}
                {startLabel(clip.startSeconds)}
              </span>
              {places[index] && <span className="w-full">Voice: {places[index]}</span>}
            </li>
          ))}
        </ol>
        {(intro || outro) && (
          <div className="flex flex-col gap-1">
            {intro && <Line label="Voice opens" text={intro} />}
            {outro && <Line label="Voice closes" text={outro} />}
          </div>
        )}
        {suggestion.templateNote && (
          <p className="text-muted-foreground">{suggestion.templateNote}</p>
        )}
      </CardContent>
      <CardFooter>
        <Button size="sm" render={<Link href={editorHref(suggestion.id)} />}>
          <RiEdit2Line />
          Open in editor
        </Button>
      </CardFooter>
    </Card>
  )
}

// Claude's suggestions for Shorts to make from the clip library: which clips go together, on which template, with the text and voice lines to start from. Each opens in the Shorts editor filled in.
export function EditSuggestions() {
  const queryClient = useQueryClient()

  const plan = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.plans.$get())
      if (error) throw new Error(error.message)
      return data.plan
    },
    queryKey: PLAN_KEY,
  })

  const make = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.plans.$post({ json: {} }))
      if (error) throw new Error(error.message)
      return data.plan
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (made: EditPlan) => {
      queryClient.setQueryData(PLAN_KEY, made)
      if (made.reason) toast.add({ title: `Made without AI. ${made.reason}`, type: "warning" })
    },
  })

  const current = plan.data ? plan.data : null

  // A plan that has not read the newest clips is made again on its own, once per plan, so a reload shows suggestions from them.
  const remade = React.useRef<string | null>(null)
  const { isPending: making, mutate } = make
  React.useEffect(() => {
    if (!current || current.newClips === 0 || making || remade.current === current.createdAt) return
    remade.current = current.createdAt
    mutate()
  }, [current, making, mutate])
  const button = (
    <Button disabled={make.isPending} onClick={() => make.mutate()}>
      {make.isPending ? <Spinner /> : current ? <RiRefreshLine /> : <RiSparklingLine />}
      {make.isPending ? "Reading your clips" : current ? "Suggest again" : "Suggest Shorts"}
    </Button>
  )

  return (
    <>
      <PageHeader
        title="Suggestions"
        description="Shorts to make from your clips: which go together, on which template, and the hook, voice lines and thumbnail text to start from."
        actions={current ? button : undefined}
      />
      {make.isPending && (
        <p className="text-muted-foreground mb-4 text-sm">
          {current?.newClips ? `${newClipsLabel(current.newClips)} since these suggestions. ` : ""}
          Claude is reading your newest clips, their chat and what was said. This takes about 15
          seconds, longer when clips still need transcribing.
        </p>
      )}
      {plan.isPending ? (
        <Spinner />
      ) : plan.isError ? (
        <p className="text-destructive text-sm">{plan.error.message}</p>
      ) : !current ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No suggestions yet</EmptyTitle>
            <EmptyDescription>
              Claude reads your 40 newest clips and suggests 5 to 8 Shorts: stories from one stream,
              themed countdowns, the same moment from two streamers, and single clips with a cold
              open.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{button}</EmptyContent>
        </Empty>
      ) : (
        <>
          <p className="text-muted-foreground mb-4 text-sm">
            {planSummary(current, new Date())}
            {current.reason && ` ${current.reason}`}
          </p>
          {current.suggestions.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>Nothing to suggest</EmptyTitle>
                <EmptyDescription>
                  {current.clipCount === 0
                    ? "There are no clips to plan from yet. They appear under Clips once they are cut."
                    : "The clips these suggestions used were deleted. Suggest again for new ones."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid gap-4">
              {current.suggestions.map((suggestion) => (
                <SuggestionCard key={suggestion.id} suggestion={suggestion} />
              ))}
            </div>
          )}
        </>
      )}
    </>
  )
}
