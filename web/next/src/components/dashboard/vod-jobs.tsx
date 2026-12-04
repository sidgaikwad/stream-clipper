"use client"

import { RiCloseLine, RiScissorsCutLine } from "@remixicon/react"
import { useForm } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import Link from "next/link"
import * as React from "react"
import { z } from "zod"

import { PageHeader } from "@/components/shell/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import { PLATFORM_LABELS } from "@/lib/clips"
import {
  isActiveStatus,
  jobDetail,
  parseSection,
  sectionLabel,
  VOD_STATUS_LABELS,
} from "@/lib/vods"

type Job = InferResponseType<typeof apiClient.v1.vods.$get, 200>["data"]["jobs"][number]

const QUERY_KEY = ["vods"]
// Fast while something is working so the progress line moves, slow otherwise.
const ACTIVE_REFRESH_MS = 2_000
const IDLE_REFRESH_MS = 30_000

const formSchema = z.object({
  from: z.string().max(12),
  maxClips: z.number().int().min(1, "At least 1.").max(20, "At most 20."),
  to: z.string().max(12),
  url: z.string().trim().min(1, "Paste a link to a past stream.").max(500),
})

function StatusBadge({ status }: { status: Job["status"] }) {
  if (status === "done") {
    return (
      <Badge variant="outline" className="border-success/20 bg-success/10 text-success">
        {VOD_STATUS_LABELS.done}
      </Badge>
    )
  }
  if (status === "failed") return <Badge variant="destructive">{VOD_STATUS_LABELS.failed}</Badge>
  return (
    <Badge variant={status === "running" ? "default" : "secondary"}>
      {status === "running" && <Spinner />}
      {VOD_STATUS_LABELS[status]}
    </Badge>
  )
}

// Clip a stream that already ended: queue a VOD link, watch the job work, and find its clips in the library.
export function VodJobs() {
  const queryClient = useQueryClient()

  const jobs = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.vods.$get({ query: {} }))
      if (error) throw new Error(error.message)
      return data
    },
    queryKey: QUERY_KEY,
    refetchInterval: (query) =>
      query.state.data?.jobs.some((job) => isActiveStatus(job.status))
        ? ACTIVE_REFRESH_MS
        : IDLE_REFRESH_MS,
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY })

  // A job that cut clips changes the library, so the Clips page must not serve its cached list.
  const clipTotal = jobs.data ? jobs.data.jobs.reduce((sum, job) => sum + job.clipCount, 0) : 0
  React.useEffect(() => {
    if (clipTotal > 0) void queryClient.invalidateQueries({ queryKey: ["clips"] })
  }, [clipTotal, queryClient])

  const form = useForm({
    defaultValues: { from: "", maxClips: 5, to: "", url: "" },
    validators: { onSubmit: formSchema },
    onSubmit: async ({ value }) => {
      const section = parseSection(value.from, value.to)
      if ("error" in section) {
        toast.add({ title: section.error, type: "error" })
        return
      }
      const { error } = await unwrap(
        apiClient.v1.vods.$post({
          json: { ...section, maxClips: value.maxClips, url: value.url },
        }),
      )
      if (error) {
        toast.add({ title: error.message, type: "error" })
        return
      }
      form.reset()
      toast.add({ title: "Queued. Clips appear in your library as they are cut.", type: "success" })
      await refresh()
    },
  })

  const remove = useMutation({
    mutationFn: async (job: Job) => {
      const { error } = await unwrap(apiClient.v1.vods[":id"].$delete({ param: { id: job.id } }))
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: refresh,
  })

  const rows = jobs.data ? jobs.data.jobs : []
  const active = rows.filter((job) => isActiveStatus(job.status)).length

  return (
    <>
      <PageHeader
        title="Past streams"
        description={
          active
            ? `${active} ${active === 1 ? "job" : "jobs"} in progress.`
            : "Clip a stream that already ended, from its YouTube, Twitch or Kick link."
        }
      />
      <form
        className="mb-6"
        onSubmit={(event) => {
          event.preventDefault()
          void form.handleSubmit()
        }}
      >
        <FieldGroup>
          <form.Field name="url">
            {(field) => {
              const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={field.name}>Stream link</FieldLabel>
                  <Input
                    id={field.name}
                    name={field.name}
                    autoComplete="off"
                    placeholder="https://www.youtube.com/watch?v=... or https://www.twitch.tv/videos/..."
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    aria-invalid={isInvalid}
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <form.Field name="from">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor={field.name}>From</FieldLabel>
                  <Input
                    id={field.name}
                    name={field.name}
                    autoComplete="off"
                    placeholder="1:00:00"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                </Field>
              )}
            </form.Field>
            <form.Field name="to">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor={field.name}>To</FieldLabel>
                  <Input
                    id={field.name}
                    name={field.name}
                    autoComplete="off"
                    placeholder="1:30:00"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                </Field>
              )}
            </form.Field>
            <form.Field name="maxClips">
              {(field) => {
                const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>Clips to keep</FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      type="number"
                      min={1}
                      max={20}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.valueAsNumber)}
                      aria-invalid={isInvalid}
                    />
                    {isInvalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )
              }}
            </form.Field>
          </div>
          <Field>
            <FieldDescription>
              Leave From and To empty for the whole stream. A long stream takes a while to download
              and needs disk space while it works, so a section is quicker.
            </FieldDescription>
            {/* Subscribed, because form.state read in render does not re-render when a submit settles, which would leave the button stuck. */}
            <form.Subscribe selector={(state) => state.isSubmitting}>
              {(isSubmitting) => (
                <Button type="submit" className="sm:w-fit" disabled={isSubmitting}>
                  {isSubmitting ? <Spinner /> : <RiScissorsCutLine />}
                  Find clips
                </Button>
              )}
            </form.Subscribe>
          </Field>
        </FieldGroup>
      </form>
      {jobs.isPending ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : jobs.isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Could not load past streams</EmptyTitle>
            <EmptyDescription>{jobs.error.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing queued</EmptyTitle>
            <EmptyDescription>
              Paste a link above. Jobs run one at a time, and this list starts over when the
              dashboard restarts; the clips stay in your library.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {rows.map((job) => (
            <Item key={job.id} variant="outline">
              <ItemContent>
                <ItemTitle>
                  <span className="line-clamp-2">{job.title ? job.title : job.sourceUrl}</span>
                  <Badge variant="secondary">{PLATFORM_LABELS[job.platform]}</Badge>
                </ItemTitle>
                <ItemDescription>
                  {sectionLabel(job)} · {jobDetail(job)}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <StatusBadge status={job.status} />
                {job.status === "done" && job.clipCount > 0 && (
                  <Button variant="outline" size="sm" render={<Link href="/dashboard" />}>
                    View clips
                  </Button>
                )}
                <Button
                  aria-label={
                    isActiveStatus(job.status) ? "Cancel this job" : "Remove this job from the list"
                  }
                  variant="ghost"
                  size="icon"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(job)}
                >
                  <RiCloseLine />
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
    </>
  )
}
