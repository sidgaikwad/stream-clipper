"use client"

import {
  RiAddLine,
  RiArrowDownLine,
  RiArrowUpLine,
  RiCloseLine,
  RiDownloadLine,
  RiMovie2Line,
  RiSparklingLine,
} from "@remixicon/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import type { InferResponseType } from "hono/client"
import * as React from "react"

import {
  InstagramAccounts,
  PostButton,
  ShortPosts,
  useInstagramPosts,
} from "@/components/dashboard/instagram-post"
import {
  ShortUploads,
  UploadButton,
  useYoutubeUploads,
  YoutubeChannels,
} from "@/components/dashboard/youtube-upload"
import { PageHeader } from "@/components/shell/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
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
import { clipTitle, formatDuration, PLATFORM_LABELS } from "@/lib/clips"
import { config } from "@/lib/config"
import {
  DEFAULT_VOICE,
  draftProblem,
  EDIT_LABELS,
  MAX_COUNTDOWN,
  moveEntry,
  SHORT_TEMPLATES,
  suggestedTitle,
  templateOf,
  VOICE_OPTIONS,
  type ShortTemplateId,
  type VoiceId,
} from "@/lib/shorts"
import { relativeTime } from "@/lib/time"
import { VOD_STATUS_LABELS } from "@/lib/vods"

type Clip = InferResponseType<typeof apiClient.v1.clips.$get, 200>["data"]["clips"][number]
type Short = InferResponseType<typeof apiClient.v1.shorts.$get, 200>["data"]["shorts"][number]
type Post = InferResponseType<
  typeof apiClient.v1.instagram.posts.$get,
  200
>["data"]["posts"][number]
type Upload = InferResponseType<
  typeof apiClient.v1.youtube.uploads.$get,
  200
>["data"]["uploads"][number]

type Entry = {
  clip: Clip
  label: string
  // Seconds into the clip where its part of a countdown starts.
  start: number
}

const SHORTS_KEY = ["shorts"]
const ACTIVE_REFRESH_MS = 1_500
const IDLE_REFRESH_MS = 30_000
// The clipper keeps 30 seconds before a spike, so the moment itself sits a little before that.
const DEFAULT_START = 22

const clipVideo = (id: string) => `${config.api.url}/api/v1/clips/${id}/video`
const shortVideo = (id: string) => `${config.api.url}/api/v1/shorts/${id}/video`
const isWorking = (status: Short["status"]) => status === "queued" || status === "running"

// A thumbnail of where things sit in each template: the clip, the list or title, and the second video.
function TemplateSketch({ id }: { id: ShortTemplateId }) {
  return (
    <div className="bg-muted relative aspect-9/16 w-12 shrink-0 overflow-hidden rounded-md border">
      {id === "float" && (
        <>
          <div className="bg-foreground/15 absolute inset-0" />
          <div className="bg-foreground/60 absolute bottom-4 left-1 h-6 w-5 rounded-sm" />
        </>
      )}
      {id === "top" && (
        <>
          <div className="bg-foreground/15 absolute inset-x-0 top-4 h-7" />
          <div className="bg-foreground/60 absolute top-12 right-1 h-6 w-5 rounded-sm" />
        </>
      )}
      {id === "full" && (
        <>
          <div className="bg-foreground/60 absolute inset-x-2 top-4 h-1.5 rounded-sm" />
          <div className="bg-foreground/15 absolute inset-x-0 top-8 h-7" />
        </>
      )}
      {id === "split" && (
        <>
          <div className="bg-foreground/15 absolute inset-x-0 top-0 h-1/2" />
          <div className="bg-foreground/30 absolute inset-x-0 bottom-0 h-1/2" />
        </>
      )}
    </div>
  )
}

function EntryRow({
  countdown,
  entry,
  index,
  onChange,
  onMove,
  onRemove,
  total,
}: {
  countdown: boolean
  entry: Entry
  index: number
  onChange: (next: Entry) => void
  onMove: (to: number) => void
  onRemove: () => void
  total: number
}) {
  const video = React.useRef<HTMLVideoElement>(null)
  return (
    <Item variant="outline" className="items-start">
      <video
        ref={video}
        aria-label={clipTitle(entry.clip)}
        className="bg-muted aspect-video w-44 rounded-md"
        controls
        preload="metadata"
        src={clipVideo(entry.clip.id)}
      />
      <ItemContent>
        <ItemTitle>
          {countdown && <Badge>#{index + 1}</Badge>}
          <span className="line-clamp-1">{clipTitle(entry.clip)}</span>
        </ItemTitle>
        <ItemDescription>
          {entry.clip.channelName} · {formatDuration(entry.clip.durationMs)}
        </ItemDescription>
        {countdown && (
          <div className="flex flex-wrap items-end gap-2">
            <Field className="w-44">
              <FieldLabel htmlFor={`label-${entry.clip.id}`}>Name on the list</FieldLabel>
              <Input
                id={`label-${entry.clip.id}`}
                maxLength={40}
                value={entry.label}
                onChange={(event) => onChange({ ...entry, label: event.target.value })}
              />
            </Field>
            <Field className="w-28">
              <FieldLabel htmlFor={`start-${entry.clip.id}`}>Starts at</FieldLabel>
              <Input
                id={`start-${entry.clip.id}`}
                readOnly
                className="cursor-default"
                value={formatDuration(entry.start * 1000)}
              />
            </Field>
            <Button
              variant="outline"
              onClick={() => {
                if (video.current) {
                  onChange({ ...entry, start: Math.floor(video.current.currentTime) })
                }
              }}
            >
              Start here
            </Button>
          </div>
        )}
      </ItemContent>
      <ItemActions>
        {countdown && (
          <>
            <Button
              aria-label="Move up the ranking"
              variant="ghost"
              size="icon"
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
            >
              <RiArrowUpLine />
            </Button>
            <Button
              aria-label="Move down the ranking"
              variant="ghost"
              size="icon"
              disabled={index === total - 1}
              onClick={() => onMove(index + 1)}
            >
              <RiArrowDownLine />
            </Button>
          </>
        )}
        <Button aria-label="Remove this clip" variant="ghost" size="icon" onClick={onRemove}>
          <RiCloseLine />
        </Button>
      </ItemActions>
    </Item>
  )
}

function ShortRow({
  onRemove,
  posts,
  short,
  uploads,
}: {
  onRemove: () => void
  posts: Post[]
  short: Short
  uploads: Upload[]
}) {
  const template = templateOf(short.template)
  return (
    <Item variant="outline" className="items-start">
      {short.status === "done" && (
        <video
          aria-label={short.title ? short.title : template.name}
          className="bg-muted aspect-9/16 w-32 rounded-md"
          controls
          preload="metadata"
          src={shortVideo(short.id)}
        />
      )}
      <ItemContent>
        <ItemTitle>
          <span className="line-clamp-2">{short.title ? short.title : template.name}</span>
          <Badge variant="secondary">{template.name}</Badge>
          {short.edits.map((edit) => (
            <Badge key={edit} variant="outline">
              {EDIT_LABELS[edit]}
            </Badge>
          ))}
        </ItemTitle>
        <ItemDescription>
          {short.status === "failed" && short.error
            ? short.error
            : isWorking(short.status)
              ? `${short.progress ? short.progress : "Waiting for the render ahead of it"}.`
              : `${short.entryCount} ${short.entryCount === 1 ? "clip" : "clips"} · ${relativeTime(short.createdAt, new Date())}`}
        </ItemDescription>
        <ShortUploads uploads={uploads} />
        <ShortPosts posts={posts} />
      </ItemContent>
      <ItemActions>
        {short.status === "done" && (
          <>
            <UploadButton
              shortId={short.id}
              shortTitle={short.title ? short.title : template.name}
            />
            <PostButton shortId={short.id} />
          </>
        )}
        {short.status === "done" ? (
          <Button
            variant="outline"
            size="sm"
            render={
              <a
                href={shortVideo(short.id)}
                download={`${short.title ? short.title : template.name}.mp4`}
              />
            }
          >
            <RiDownloadLine />
            Download
          </Button>
        ) : (
          <Badge variant={short.status === "failed" ? "destructive" : "secondary"}>
            {short.status === "running" && <Spinner />}
            {VOD_STATUS_LABELS[short.status]}
          </Badge>
        )}
        <Button
          aria-label={isWorking(short.status) ? "Cancel this render" : "Delete this Short"}
          variant="ghost"
          size="icon"
          onClick={onRemove}
        >
          <RiCloseLine />
        </Button>
      </ItemActions>
    </Item>
  )
}

// The Shorts editor: pick a template, put clips into it, set the text and where each clip starts, render, and get the finished vertical video back.
export function ShortEditor() {
  const queryClient = useQueryClient()
  const [template, setTemplate] = React.useState<ShortTemplateId>("float")
  const [entries, setEntries] = React.useState<Entry[]>([])
  const [title, setTitle] = React.useState(suggestedTitle("float", 0))
  const [titleEdited, setTitleEdited] = React.useState(false)
  const [seconds, setSeconds] = React.useState(8)
  const [background, setBackground] = React.useState("")
  const [cuts, setCuts] = React.useState(false)
  const [captions, setCaptions] = React.useState(false)
  const [voiceover, setVoiceover] = React.useState(false)
  const [voice, setVoice] = React.useState<VoiceId>(DEFAULT_VOICE)
  const [intro, setIntro] = React.useState("")
  const [outro, setOutro] = React.useState("")
  const [writtenBy, setWrittenBy] = React.useState<string | null>(null)
  const countdown = templateOf(template).countdown

  const clips = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.clips.$get({ query: { page: "1", perPage: "50" } }),
      )
      if (error) throw new Error(error.message)
      return data
    },
    queryKey: ["clips", "short-editor"],
  })

  const backgrounds = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.shorts.backgrounds.$get())
      if (error) throw new Error(error.message)
      return data.backgrounds
    },
    queryKey: ["shorts", "backgrounds"],
  })

  const shorts = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.shorts.$get({ query: {} }))
      if (error) throw new Error(error.message)
      return data
    },
    queryKey: SHORTS_KEY,
    refetchInterval: (query) =>
      query.state.data?.shorts.some((short) => isWorking(short.status))
        ? ACTIVE_REFRESH_MS
        : IDLE_REFRESH_MS,
  })

  const footage = backgrounds.data ? backgrounds.data : []
  const limit = countdown ? MAX_COUNTDOWN : 1
  // A countdown keeps every clip; a single-clip template shows only the first, so switching back loses nothing.
  const used = entries.slice(0, limit)
  const problem = draftProblem({ background, entryCount: used.length, template, title }, footage)

  // Until the title is typed by hand it follows the template and the number of clips.
  const follow = (nextTemplate: ShortTemplateId, count: number) => {
    if (!titleEdited) setTitle(suggestedTitle(nextTemplate, count))
  }

  const add = (clip: Clip) => {
    const next = [
      ...entries,
      { clip, label: clip.channelName.replace(/^@/, ""), start: DEFAULT_START },
    ]
    setEntries(next)
    follow(template, next.length)
  }

  const render = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts.$post({
          json: {
            background: template === "split" ? background : undefined,
            entries: used.map((entry) => ({
              clipId: entry.clip.id,
              label: entry.label.trim() ? entry.label.trim() : undefined,
              startSeconds: countdown ? entry.start : undefined,
            })),
            edits: {
              captions,
              cuts: cuts && !countdown,
              voiceover: voiceover
                ? { intro: intro.trim(), outro: outro.trim(), voice }
                : undefined,
            },
            secondsPerEntry: seconds,
            template,
            title: title.trim() ? title.trim() : undefined,
          },
        }),
      )
      if (error) throw new Error(error.message)
      return data
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async () => {
      toast.add({ title: "Rendering. It shows up under Your Shorts.", type: "success" })
      await queryClient.invalidateQueries({ queryKey: SHORTS_KEY })
    },
  })

  const writeVoiceover = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts.voiceover.$post({
          json: { clipIds: used.map((entry) => entry.clip.id), template, title: title.trim() },
        }),
      )
      if (error) throw new Error(error.message)
      return data.voiceover
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (written) => {
      setIntro(written.intro)
      setOutro(written.outro)
      setWrittenBy(
        written.source === "ai"
          ? "Written by Claude from the clips and their chat. Edit it as you like."
          : `Plain lines from who is in the Short, since Claude could not write them. ${written.reason ? written.reason : ""}`.trim(),
      )
    },
  })

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await unwrap(apiClient.v1.shorts[":id"].$delete({ param: { id } }))
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: SHORTS_KEY }),
  })

  const instagramPosts = useInstagramPosts()
  const postsOf = (shortId: string) =>
    instagramPosts.data ? instagramPosts.data.filter((post) => post.shortId === shortId) : []
  const youtubeUploads = useYoutubeUploads()
  const uploadsOf = (shortId: string) =>
    youtubeUploads.data ? youtubeUploads.data.filter((upload) => upload.shortId === shortId) : []
  const chosen = new Set(entries.map((entry) => entry.clip.id))
  const library = clips.data ? clips.data.clips.filter((clip) => !chosen.has(clip.id)) : []
  const made = shorts.data ? shorts.data.shorts : []

  return (
    <>
      <PageHeader
        title="Shorts"
        description="Turn your clips into a vertical video from a template, ready for Shorts, TikTok or Reels."
      />
      <section aria-labelledby="template-heading" className="mb-8">
        <h2 id="template-heading" className="mb-3 font-medium">
          1. Pick a template
        </h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {SHORT_TEMPLATES.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={template === option.id}
              className={cn(
                "flex items-center gap-3 rounded-lg border p-3 text-left text-sm transition-colors outline-none",
                "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3",
                template === option.id ? "border-primary bg-muted" : "hover:bg-muted/50",
              )}
              onClick={() => {
                setTemplate(option.id)
                follow(option.id, entries.length)
              }}
            >
              <TemplateSketch id={option.id} />
              <span className="flex flex-col gap-1">
                <span className="font-medium">{option.name}</span>
                <span className="text-muted-foreground">{option.description}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="clips-heading" className="mb-8">
        <h2 id="clips-heading" className="mb-3 font-medium">
          2. {countdown ? "Add clips, best first" : "Add the clip"}
        </h2>
        {used.length > 0 && (
          <ItemGroup className="mb-3 gap-2">
            {used.map((entry, index) => (
              <EntryRow
                key={entry.clip.id}
                countdown={countdown}
                entry={entry}
                index={index}
                total={used.length}
                onChange={(next) =>
                  setEntries(entries.map((item) => (item.clip.id === next.clip.id ? next : item)))
                }
                onMove={(to) => setEntries(moveEntry(entries, index, to))}
                onRemove={() => {
                  const next = entries.filter((item) => item.clip.id !== entry.clip.id)
                  setEntries(next)
                  follow(template, next.length)
                }}
              />
            ))}
          </ItemGroup>
        )}
        {clips.isPending ? (
          <Spinner />
        ) : clips.isError ? (
          <p className="text-destructive text-sm">{clips.error.message}</p>
        ) : clips.data.clips.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No clips to use yet</EmptyTitle>
              <EmptyDescription>
                Clips from your streamers and past streams appear here once they are cut.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : used.length >= limit ? (
          <p className="text-muted-foreground text-sm">
            {countdown
              ? `A countdown takes at most ${MAX_COUNTDOWN} clips.`
              : "This template takes one clip. Remove it to pick another."}
          </p>
        ) : (
          <ItemGroup
            className="max-h-80 gap-1 overflow-y-auto"
            tabIndex={0}
            aria-label="Your clips"
          >
            {library.map((clip) => (
              <Item key={clip.id} size="xs">
                <ItemContent>
                  <ItemTitle>
                    <span className="line-clamp-1">{clipTitle(clip)}</span>
                    <Badge variant="secondary">{PLATFORM_LABELS[clip.platform]}</Badge>
                    {clip.reviewScore !== null && <Badge>{clip.reviewScore}/10</Badge>}
                  </ItemTitle>
                  <ItemDescription>
                    {clip.channelName} · {relativeTime(clip.createdAt, new Date())} ·{" "}
                    {formatDuration(clip.durationMs)}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button variant="outline" size="sm" onClick={() => add(clip)}>
                    <RiAddLine />
                    Add
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </section>

      <section aria-labelledby="text-heading" className="mb-8">
        <h2 id="text-heading" className="mb-3 font-medium">
          3. Set the text
        </h2>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="short-title">
              {template === "split" ? "Title (optional)" : "Title"}
            </FieldLabel>
            <Input
              id="short-title"
              maxLength={80}
              placeholder={template === "split" ? "He did not see that coming" : "Top 6 moments"}
              value={title}
              onChange={(event) => {
                setTitle(event.target.value)
                setTitleEdited(true)
              }}
            />
          </Field>
          {countdown && (
            <Field className="sm:w-48">
              <FieldLabel htmlFor="short-seconds">Seconds per clip</FieldLabel>
              <Input
                id="short-seconds"
                type="number"
                min={3}
                max={20}
                value={seconds}
                onChange={(event) =>
                  setSeconds(Math.min(20, Math.max(3, event.target.valueAsNumber || 8)))
                }
              />
            </Field>
          )}
          {template === "split" && (
            <Field>
              <FieldLabel htmlFor="short-background">Background footage</FieldLabel>
              <NativeSelect
                id="short-background"
                value={background}
                onChange={(event) => setBackground(event.target.value)}
              >
                <NativeSelectOption value="">Pick a video</NativeSelectOption>
                {footage.map((name) => (
                  <NativeSelectOption key={name} value={name}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>
                Videos you put in the backgrounds folder next to your clips folder. It loops and
                plays silent under the clip. Use gameplay you recorded or have the right to use.
              </FieldDescription>
            </Field>
          )}
        </FieldGroup>
      </section>

      <section aria-labelledby="edits-heading" className="mb-8">
        <h2 id="edits-heading" className="mb-3 font-medium">
          4. Make it engaging
        </h2>
        <FieldGroup>
          <Field orientation="horizontal" data-disabled={countdown}>
            <FieldContent>
              <FieldLabel htmlFor="edit-cuts">Fast cuts</FieldLabel>
              <FieldDescription>
                {countdown
                  ? "Works on one-clip templates."
                  : "Cuts the clip down to its moment, drops the dead air with jump cuts, and punches in on the peak."}
              </FieldDescription>
            </FieldContent>
            <Switch
              id="edit-cuts"
              checked={cuts && !countdown}
              disabled={countdown}
              onCheckedChange={setCuts}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="edit-captions">Captions</FieldLabel>
              <FieldDescription>
                Word-by-word captions of what is heard, the word being said in yellow. Whisper
                writes them on this machine.
              </FieldDescription>
            </FieldContent>
            <Switch id="edit-captions" checked={captions} onCheckedChange={setCaptions} />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="edit-voiceover">AI voiceover</FieldLabel>
              <FieldDescription>
                A voice reads a hook over the start and a line to close on, with the clip&apos;s own
                sound turned down under it. Kokoro speaks it on this machine.
              </FieldDescription>
            </FieldContent>
            <Switch id="edit-voiceover" checked={voiceover} onCheckedChange={setVoiceover} />
          </Field>
          {voiceover && (
            <>
              <Field className="sm:w-64">
                <FieldLabel htmlFor="voiceover-voice">Voice</FieldLabel>
                <NativeSelect
                  id="voiceover-voice"
                  value={voice}
                  onChange={(event) => setVoice(event.target.value as VoiceId)}
                >
                  {VOICE_OPTIONS.map((option) => (
                    <NativeSelectOption key={option.id} value={option.id}>
                      {option.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="voiceover-intro">Opening line</FieldLabel>
                <Input
                  id="voiceover-intro"
                  maxLength={160}
                  placeholder="Nobody in chat saw this coming."
                  value={intro}
                  onChange={(event) => setIntro(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="voiceover-outro">Closing line (optional)</FieldLabel>
                <Input
                  id="voiceover-outro"
                  maxLength={160}
                  placeholder="Chat is still recovering."
                  value={outro}
                  onChange={(event) => setOutro(event.target.value)}
                />
                <FieldDescription>
                  {writtenBy
                    ? writtenBy
                    : "Keep each line to about 10 words. Leave both empty and they are written when the Short renders."}
                </FieldDescription>
              </Field>
              <div>
                <Button
                  variant="outline"
                  disabled={used.length === 0 || writeVoiceover.isPending}
                  onClick={() => writeVoiceover.mutate()}
                >
                  {writeVoiceover.isPending ? <Spinner /> : <RiSparklingLine />}
                  Write with Claude
                </Button>
              </div>
            </>
          )}
          {(voiceover || captions) && (
            <p className="text-muted-foreground text-sm">
              The first Short with a voiceover or captions downloads the voice and caption models
              once, about 500 MB, so it takes longer.
            </p>
          )}
        </FieldGroup>
      </section>

      <div className="mb-10 flex flex-wrap items-center gap-3">
        <Button disabled={problem !== null || render.isPending} onClick={() => render.mutate()}>
          {render.isPending ? <Spinner /> : <RiMovie2Line />}
          Render Short
        </Button>
        {problem && <p className="text-muted-foreground text-sm">{problem}</p>}
      </div>

      <section aria-labelledby="youtube-heading" className="mb-10">
        <h2 id="youtube-heading" className="mb-3 font-medium">
          YouTube channels
        </h2>
        <YoutubeChannels />
      </section>

      <section aria-labelledby="instagram-heading" className="mb-10">
        <h2 id="instagram-heading" className="mb-3 font-medium">
          Instagram accounts
        </h2>
        <InstagramAccounts />
      </section>

      <section aria-labelledby="made-heading">
        <h2 id="made-heading" className="mb-3 font-medium">
          Your Shorts
        </h2>
        {shorts.isPending ? (
          <Spinner />
        ) : shorts.isError ? (
          <p className="text-destructive text-sm">{shorts.error.message}</p>
        ) : made.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Nothing rendered yet</EmptyTitle>
              <EmptyDescription>A Short takes a few seconds to render.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-2">
            {made.map((short) => (
              <ShortRow
                key={short.id}
                short={short}
                posts={postsOf(short.id)}
                uploads={uploadsOf(short.id)}
                onRemove={() => remove.mutate(short.id)}
              />
            ))}
          </ItemGroup>
        )}
      </section>
    </>
  )
}
