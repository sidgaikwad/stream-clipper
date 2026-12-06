"use client"

import { RiAddLine, RiDeleteBinLine } from "@remixicon/react"
import { useForm } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import * as React from "react"
import { z } from "zod"

import { ConfirmDialog } from "@/components/common/confirm-dialog"
import { PageHeader } from "@/components/shell/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import { PLATFORM_LABELS } from "@/lib/clips"
import {
  LANGUAGE_CHOICES,
  sortStreamers,
  STATUS_COPY,
  type StreamLanguage,
  type Suggestion,
  suggestionSource,
  untrackedSuggestions,
} from "@/lib/streamers"

type Streamer = InferResponseType<
  typeof apiClient.v1.channels.$get,
  200
>["data"]["channels"][number]

const QUERY_KEY = ["channels"]
// How often the statuses are re-read, so a stream going live shows up without a reload.
const REFRESH_MS = 10_000

const formSchema = z.object({
  source: z.string().trim().min(1, "Enter a channel name or link.").max(200),
})

function StatusBadge({ status }: { status: Streamer["status"] }) {
  if (status === "live") {
    return (
      <Badge variant="outline" className="border-success/20 bg-success/10 text-success">
        {STATUS_COPY.live.label}
      </Badge>
    )
  }
  return (
    <Badge variant={status === "paused" ? "secondary" : "outline"}>
      {STATUS_COPY[status].label}
    </Badge>
  )
}

// The streamers the signed-in user tracks: add one, see which are live, pause or remove one.
export function StreamerList() {
  const queryClient = useQueryClient()
  const [pendingRemove, setPendingRemove] = React.useState<Streamer | null>(null)

  const streamers = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.channels.$get({ query: {} }))
      if (error) throw new Error(error.message)
      return data
    },
    queryKey: QUERY_KEY,
    refetchInterval: REFRESH_MS,
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY })

  const form = useForm({
    defaultValues: { source: "" },
    validators: { onChange: formSchema, onSubmit: formSchema },
    onSubmit: async ({ value }) => {
      const { data, error } = await unwrap(
        apiClient.v1.channels.$post({ json: { source: value.source } }),
      )
      if (error) {
        toast.add({ title: error.message, type: "error" })
        return
      }
      form.reset()
      toast.add({
        title: `Now tracking ${data.channel.name} on ${PLATFORM_LABELS[data.channel.platform]}`,
        type: "success",
      })
      await refresh()
    },
  })

  const setEnabled = useMutation({
    mutationFn: async ({ enabled, id }: { enabled: boolean; id: string }) => {
      const { error } = await unwrap(
        apiClient.v1.channels[":id"].$patch({ json: { enabled }, param: { id } }),
      )
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: refresh,
  })

  const setLanguage = useMutation({
    mutationFn: async ({ id, language }: { id: string; language: StreamLanguage | null }) => {
      const { error } = await unwrap(
        apiClient.v1.channels[":id"].$patch({ json: { language }, param: { id } }),
      )
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: refresh,
  })

  const remove = useMutation({
    mutationFn: async (streamer: Streamer) => {
      const { error } = await unwrap(
        apiClient.v1.channels[":id"].$delete({ param: { id: streamer.id } }),
      )
      if (error) throw new Error(error.message)
      return streamer
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: async () => {
      setPendingRemove(null)
      await refresh()
    },
    onSuccess: (streamer) =>
      toast.add({ title: `Stopped tracking ${streamer.name}`, type: "success" }),
  })

  // One at a time, so the toast can say how many landed; a channel someone else added meanwhile is a 409 and simply skipped.
  const addSuggested = useMutation({
    mutationFn: async (picked: Suggestion[]) => {
      let added = 0
      for (const suggestion of picked) {
        const { error } = await unwrap(
          apiClient.v1.channels.$post({ json: { source: suggestionSource(suggestion) } }),
        )
        if (!error) added += 1
      }
      return { added, picked }
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: refresh,
    onSuccess: ({ added, picked }) =>
      toast.add({
        title:
          picked.length === 1
            ? `Now tracking ${picked[0]!.name}`
            : `Now tracking ${added} more streamers`,
        type: "success",
      }),
  })

  const rows = streamers.data ? sortStreamers(streamers.data.channels) : []
  const suggestions = streamers.data ? untrackedSuggestions(streamers.data.channels) : []
  const live = rows.filter((row) => row.status === "live").length
  const recorderOff = rows.some((row) => row.status === "unavailable")

  return (
    <>
      <PageHeader
        title="Streamers"
        description={
          streamers.data
            ? `${rows.length} tracked, ${live} live now.`
            : "The channels the clipper records for you."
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
          <form.Field name="source">
            {(field) => {
              const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={field.name}>Add a streamer</FieldLabel>
                  <div className="flex gap-2">
                    <Input
                      id={field.name}
                      name={field.name}
                      autoComplete="off"
                      placeholder="xqc, kick:xqc, youtube:@handle, or a channel link"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={isInvalid}
                    />
                    {/* Subscribed, because form.state read in render does not re-render when a submit settles, which would leave the button stuck. */}
                    <form.Subscribe selector={(state) => state.isSubmitting}>
                      {(isSubmitting) => (
                        <Button type="submit" disabled={isSubmitting}>
                          {isSubmitting ? <Spinner /> : <RiAddLine />}
                          Add
                        </Button>
                      )}
                    </form.Subscribe>
                  </div>
                  <FieldDescription>
                    A bare name is a Twitch channel. Prefix Kick and YouTube, or paste the link.
                  </FieldDescription>
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
        </FieldGroup>
      </form>
      {suggestions.length > 0 && (
        <section aria-labelledby="suggested-heading" className="mb-6 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 id="suggested-heading" className="font-medium">
              Suggested: female gaming streamers
            </h2>
            <Button
              variant="outline"
              size="sm"
              disabled={addSuggested.isPending}
              onClick={() => addSuggested.mutate(suggestions)}
            >
              {addSuggested.isPending ? <Spinner /> : <RiAddLine />}
              Add all {suggestions.length}
            </Button>
          </div>
          <p className="text-muted-foreground text-sm">
            Popular on Twitch and YouTube. Each starts recording the next time she goes live.
          </p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((suggestion) => (
              <Button
                key={`${suggestion.platform}:${suggestion.name}`}
                aria-label={`Track ${suggestion.name} on ${PLATFORM_LABELS[suggestion.platform]}`}
                variant="secondary"
                size="sm"
                disabled={addSuggested.isPending}
                onClick={() => addSuggested.mutate([suggestion])}
              >
                <RiAddLine />
                {suggestion.name}
                <span className="text-muted-foreground">
                  {PLATFORM_LABELS[suggestion.platform]}
                </span>
              </Button>
            ))}
          </div>
        </section>
      )}
      {recorderOff && (
        <Alert className="mb-6">
          <AlertTitle>The recorder is off on this server</AlertTitle>
          <AlertDescription>
            Your streamers are saved, but nothing is being recorded. Set RECORDER_ENABLED=true and
            CLIPS_DIR in .env, then restart.
          </AlertDescription>
        </Alert>
      )}
      {streamers.isPending ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : streamers.isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Could not load streamers</EmptyTitle>
            <EmptyDescription>{streamers.error.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No streamers yet</EmptyTitle>
            <EmptyDescription>
              Add a channel above and the clipper starts recording it the next time it goes live.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {rows.map((streamer) => (
            <Item key={streamer.id} variant="outline">
              <ItemContent>
                <ItemTitle>
                  {streamer.name}
                  <Badge variant="secondary">{PLATFORM_LABELS[streamer.platform]}</Badge>
                </ItemTitle>
                <ItemDescription>{STATUS_COPY[streamer.status].detail}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <NativeSelect
                  aria-label={`Language of ${streamer.name}'s Shorts`}
                  disabled={setLanguage.isPending}
                  size="sm"
                  value={streamer.language ?? ""}
                  onChange={(event) =>
                    setLanguage.mutate({
                      id: streamer.id,
                      language: (event.target.value || null) as StreamLanguage | null,
                    })
                  }
                >
                  {LANGUAGE_CHOICES.map(([code, label]) => (
                    <NativeSelectOption key={code || "auto"} value={code}>
                      {label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <StatusBadge status={streamer.status} />
                <Switch
                  aria-label={`Record ${streamer.name}`}
                  checked={streamer.enabled}
                  disabled={setEnabled.isPending}
                  onCheckedChange={(enabled) => setEnabled.mutate({ enabled, id: streamer.id })}
                />
                <Button
                  aria-label={`Remove ${streamer.name}`}
                  variant="ghost"
                  size="icon"
                  onClick={() => setPendingRemove(streamer)}
                >
                  <RiDeleteBinLine />
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
      <ConfirmDialog
        action="Remove"
        description="Recording stops and the streamer leaves this list. Clips already cut stay in your library."
        onConfirm={() => {
          if (pendingRemove) remove.mutate(pendingRemove)
        }}
        onOpenChange={(open) => {
          if (!open) setPendingRemove(null)
        }}
        open={pendingRemove !== null}
        pending={remove.isPending}
        title={pendingRemove ? `Remove ${pendingRemove.name}?` : "Remove streamer?"}
        variant="destructive"
      />
    </>
  )
}
