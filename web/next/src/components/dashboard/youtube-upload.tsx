"use client"

import {
  RiAddLine,
  RiExternalLinkLine,
  RiSparkling2Line,
  RiUploadCloud2Line,
  RiYoutubeLine,
} from "@remixicon/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import * as React from "react"

import { ConfirmDialog } from "@/components/common/confirm-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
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
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import { copyNote, type PostCopy } from "@/lib/shorts"
import { relativeTime } from "@/lib/time"
import {
  connectResult,
  MAX_TAGS_LENGTH,
  MAX_TITLE,
  PRIVACY_LABELS,
  suggestedUploadTitle,
  thumbnailNote,
  uploadLine,
  parseTags,
  tagsLength,
  uploadTextProblem,
  type YoutubePrivacy,
} from "@/lib/youtube"

type Channel = InferResponseType<
  typeof apiClient.v1.youtube.channels.$get,
  200
>["data"]["channels"][number]
type Upload = InferResponseType<
  typeof apiClient.v1.youtube.uploads.$get,
  200
>["data"]["uploads"][number]

const CHANNELS_KEY = ["youtube", "channels"]
const UPLOADS_KEY = ["youtube", "uploads"]
const ACTIVE_REFRESH_MS = 2_000

export const useYoutubeChannels = () =>
  useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.youtube.channels.$get())
      if (error) throw new Error(error.message)
      return data
    },
    queryKey: CHANNELS_KEY,
  })

// YouTube takes a few minutes to process a video before its thumbnail goes up, so that wait is checked on less often.
const THUMBNAIL_REFRESH_MS = 20_000

export const useYoutubeUploads = () =>
  useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.youtube.uploads.$get())
      if (error) throw new Error(error.message)
      return data.uploads
    },
    queryKey: UPLOADS_KEY,
    refetchInterval: (query) =>
      query.state.data?.some((upload) => upload.status === "queued" || upload.status === "running")
        ? ACTIVE_REFRESH_MS
        : query.state.data?.some((upload) => upload.thumbnail?.status === "waiting")
          ? THUMBNAIL_REFRESH_MS
          : false,
  })

// The connected channels, Connect and Disconnect, and the setup note when the server has no Google client yet.
export function YoutubeChannels() {
  const queryClient = useQueryClient()
  const channels = useYoutubeChannels()
  const [pendingDisconnect, setPendingDisconnect] = React.useState<Channel | null>(null)

  // Google's round trip ends back here with the outcome in the address; it is shown once and taken out.
  React.useEffect(() => {
    const result = connectResult(window.location.search)
    if (!result) return
    // Deferred a tick, and never cancelled: this effect runs before the app's Toaster, higher up the tree, has subscribed to the manager, so a toast added now would be dropped; and a development re-run finds the address already cleared, so cancelling would lose it.
    setTimeout(() => toast.add({ title: result.message, type: result.ok ? "success" : "error" }))
    const url = new URL(window.location.href)
    for (const key of ["channel", "message", "youtube"]) url.searchParams.delete(key)
    window.history.replaceState(null, "", url)
    void queryClient.invalidateQueries({ queryKey: CHANNELS_KEY })
  }, [queryClient])

  const connect = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.youtube.connect.$post())
      if (error) throw new Error(error.message)
      return data.url
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (url) => window.location.assign(url),
  })

  const disconnect = useMutation({
    mutationFn: async (channel: Channel) => {
      const { error } = await unwrap(
        apiClient.v1.youtube.channels[":id"].$delete({ param: { id: channel.id } }),
      )
      if (error) throw new Error(error.message)
      return channel
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: async () => {
      setPendingDisconnect(null)
      await queryClient.invalidateQueries({ queryKey: CHANNELS_KEY })
    },
    onSuccess: (channel) => toast.add({ title: `Disconnected ${channel.title}`, type: "success" }),
  })

  if (channels.isPending) return <Spinner />
  if (channels.isError) {
    return <p className="text-destructive text-sm">{channels.error.message}</p>
  }
  if (!channels.data.configured) {
    return (
      <Alert>
        <RiYoutubeLine />
        <AlertTitle>YouTube upload is not set up</AlertTitle>
        <AlertDescription>
          Create a Google OAuth client with the YouTube Data API v3 enabled, put its ID and secret
          in .env as YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET, and restart. The README walks
          through it in four steps.
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <>
      {channels.data.channels.length > 0 && (
        <ItemGroup className="mb-3 gap-2">
          {channels.data.channels.map((channel) => (
            <Item key={channel.id} variant="outline" size="sm">
              <ItemContent>
                <ItemTitle>
                  <RiYoutubeLine />
                  {channel.title}
                </ItemTitle>
                <ItemDescription>
                  Connected {relativeTime(channel.createdAt, new Date())}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button variant="ghost" size="sm" onClick={() => setPendingDisconnect(channel)}>
                  Disconnect
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
      <Button variant="outline" disabled={connect.isPending} onClick={() => connect.mutate()}>
        {connect.isPending ? <Spinner /> : <RiAddLine />}
        {channels.data.channels.length ? "Connect another channel" : "Connect a YouTube channel"}
      </Button>
      <ConfirmDialog
        action="Disconnect"
        description="Uploads to it stop working until you connect it again. Videos already on YouTube stay there."
        onConfirm={() => {
          if (pendingDisconnect) disconnect.mutate(pendingDisconnect)
        }}
        onOpenChange={(open) => {
          if (!open) setPendingDisconnect(null)
        }}
        open={pendingDisconnect !== null}
        pending={disconnect.isPending}
        title={pendingDisconnect ? `Disconnect ${pendingDisconnect.title}?` : "Disconnect?"}
      />
    </>
  )
}

// The Upload button on a finished Short and the dialog behind it.
// copy, when the Short already has it written, fills the fields before anything is typed.
export function UploadButton({
  copy,
  shortId,
  shortTitle,
}: {
  copy?: PostCopy | null
  shortId: string
  shortTitle: string
}) {
  const queryClient = useQueryClient()
  const channels = useYoutubeChannels()
  const [open, setOpen] = React.useState(false)
  const [channelId, setChannelId] = React.useState("")
  const [title, setTitle] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [privacy, setPrivacy] = React.useState<YoutubePrivacy>("private")
  const [tagsText, setTagsText] = React.useState("")
  const [writtenBy, setWrittenBy] = React.useState<string | null>(null)

  const connected = channels.data ? channels.data.channels : []
  const tags = parseTags(tagsText)
  const problem = channelId ? uploadTextProblem(title, description, tags) : "Pick a channel."

  const write = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts[":id"].suggestion.$post({ param: { id: shortId } }),
      )
      if (error) throw new Error(error.message)
      return data.suggestion
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (suggestion) => {
      setTitle(suggestion.title)
      setDescription(suggestion.description)
      setTagsText(suggestion.tags.join(", "))
      setWrittenBy(copyNote(suggestion, "uploading"))
    },
  })

  const upload = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.youtube.uploads.$post({
          json: { channelId, description, privacy, shortId, tags, title },
        }),
      )
      if (error) throw new Error(error.message)
      return data.upload
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async (queued) => {
      setOpen(false)
      toast.add({ title: `Uploading to ${queued.channelTitle}`, type: "success" })
      await queryClient.invalidateQueries({ queryKey: UPLOADS_KEY })
    },
  })

  if (!channels.data?.configured || !connected.length) return null

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setChannelId(connected.length === 1 ? connected[0]!.id : "")
          setTitle(copy ? copy.title : suggestedUploadTitle(shortTitle))
          setDescription(copy ? copy.description : "")
          setPrivacy("private")
          setTagsText(copy ? copy.tags.join(", ") : "")
          setWrittenBy(copy ? copyNote(copy, "uploading") : null)
          setOpen(true)
        }}
      >
        <RiYoutubeLine />
        YouTube
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-svh overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Upload to YouTube</DialogTitle>
            <DialogDescription>
              Until your Google project passes YouTube&apos;s audit, YouTube keeps every upload
              private, whatever you pick below.
            </DialogDescription>
          </DialogHeader>
          <form
            id={`upload-${shortId}`}
            onSubmit={(event) => {
              event.preventDefault()
              if (!problem) upload.mutate()
            }}
          >
            <FieldGroup>
              <Field>
                <Button
                  type="button"
                  variant="outline"
                  className="sm:w-fit"
                  disabled={write.isPending}
                  onClick={() => write.mutate()}
                >
                  {write.isPending ? <Spinner /> : <RiSparkling2Line />}
                  {write.isPending ? "Writing" : "Write title, description and tags"}
                </Button>
                {writtenBy && <FieldDescription>{writtenBy}</FieldDescription>}
              </Field>
              <Field>
                <FieldLabel htmlFor={`upload-channel-${shortId}`}>Channel</FieldLabel>
                <NativeSelect
                  id={`upload-channel-${shortId}`}
                  value={channelId}
                  onChange={(event) => setChannelId(event.target.value)}
                >
                  <NativeSelectOption value="">Pick a channel</NativeSelectOption>
                  {connected.map((channel) => (
                    <NativeSelectOption key={channel.id} value={channel.id}>
                      {channel.title}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor={`upload-title-${shortId}`}>Title</FieldLabel>
                <Input
                  id={`upload-title-${shortId}`}
                  maxLength={MAX_TITLE}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`upload-description-${shortId}`}>Description</FieldLabel>
                <Textarea
                  id={`upload-description-${shortId}`}
                  rows={5}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
                <FieldDescription>
                  Keep a link to each streamer's channel; Write adds them.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`upload-tags-${shortId}`}>Tags</FieldLabel>
                <Input
                  id={`upload-tags-${shortId}`}
                  placeholder="xqc, xqc clips, stream highlights"
                  value={tagsText}
                  onChange={(event) => setTagsText(event.target.value)}
                />
                <FieldDescription>
                  Comma separated. {tagsLength(tags)} of {MAX_TAGS_LENGTH} characters.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`upload-privacy-${shortId}`}>Visibility</FieldLabel>
                <NativeSelect
                  id={`upload-privacy-${shortId}`}
                  value={privacy}
                  onChange={(event) => {
                    const value = event.target.value
                    if (value === "private" || value === "public" || value === "unlisted") {
                      setPrivacy(value)
                    }
                  }}
                >
                  {(Object.keys(PRIVACY_LABELS) as YoutubePrivacy[]).map((value) => (
                    <NativeSelectOption key={value} value={value}>
                      {PRIVACY_LABELS[value]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            </FieldGroup>
          </form>
          <DialogFooter>
            {problem && <p className="text-muted-foreground mr-auto text-sm">{problem}</p>}
            <Button
              type="submit"
              form={`upload-${shortId}`}
              disabled={problem !== null || upload.isPending}
            >
              {upload.isPending ? <Spinner /> : <RiUploadCloud2Line />}
              Upload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// Where a Short has gone: one line per upload, newest first, with the link once it is on YouTube.
export function ShortUploads({ uploads }: { uploads: Upload[] }) {
  if (!uploads.length) return null
  return (
    <ul className="text-muted-foreground mt-1 flex flex-col gap-1 text-sm">
      {uploads.map((upload) => (
        <li key={upload.id} className="flex flex-col gap-0.5">
          <span
            className={
              upload.status === "failed"
                ? "text-destructive flex items-center gap-2"
                : "flex items-center gap-2"
            }
          >
            {upload.status === "running" && <Spinner />}
            <span>{uploadLine(upload)}</span>
            {upload.videoUrl && (
              <a
                className="text-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline"
                href={upload.videoUrl}
                rel="noreferrer"
                target="_blank"
              >
                Open
                <RiExternalLinkLine className="size-3.5" />
              </a>
            )}
          </span>
          {upload.thumbnail && (
            <span
              className={
                upload.thumbnail.status === "failed" ? "text-destructive text-xs" : "text-xs"
              }
            >
              {thumbnailNote(upload.thumbnail)}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
