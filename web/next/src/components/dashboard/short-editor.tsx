"use client"

import {
  RiAddLine,
  RiArrowDownLine,
  RiArrowUpLine,
  RiCloseLine,
  RiMovie2Line,
  RiSparklingLine,
} from "@remixicon/react"
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import type { InferResponseType } from "hono/client"
import Link from "next/link"
import * as React from "react"

import { CameraMarks } from "@/components/dashboard/camera-marks"
import { ClipTrim } from "@/components/dashboard/clip-trim"
import { FacecamPicker } from "@/components/dashboard/facecam-picker"
import { InstagramAccounts } from "@/components/dashboard/instagram-post"
import { SHORTS_KEY, ShortList } from "@/components/dashboard/short-list"
import { YoutubeChannels } from "@/components/dashboard/youtube-upload"
import { PageHeader } from "@/components/shell/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
  clipDraft,
  draftFrom,
  PLAN_KEY,
  type ClipStart,
  type DraftClip,
  type EditSuggestion,
  type ShortDraft,
} from "@/lib/edit-plans"
import {
  autoClipStretch,
  autoEntryStretch,
  cameraStreamers,
  CAPTION_LANGUAGES,
  type CaptionLanguage,
  clipLimit,
  DEFAULT_VOICE,
  defaultSeconds,
  draftProblem,
  type DrawnBox,
  facecamFor,
  facecamNote,
  languageChoices,
  lengthNote,
  linesByClip,
  MAX_HOOK_CHARS,
  MAX_LENGTH_SECONDS,
  MAX_SEAM_CAPTION,
  MAX_TITLE,
  MIN_LENGTH_SECONDS,
  moveEntry,
  openingLabel,
  pickedStretch,
  placeLines,
  SHORT_TEMPLATES,
  type ShortTemplateId,
  type Stretch,
  suggestedTitle,
  templateOf,
  VOICE_LANGUAGES,
  VOICE_OPTIONS,
  voicedPlaces,
  voiceFields,
  type VoiceId,
  type VoiceLanguage,
} from "@/lib/shorts"
import { relativeTime } from "@/lib/time"

type Clip = InferResponseType<typeof apiClient.v1.clips.$get, 200>["data"]["clips"][number]
type Entry = {
  // The facecam top list only: a few words drawn where the camera meets the gameplay.
  caption?: string
  clip: DraftClip
  // Seconds into the clip where its stretch ends; null with a start plays the template's seconds from it.
  end: number | null
  label: string
  // Seconds into the clip where its stretch starts; null leaves the stretch to the render, which finds it from the clip's moment.
  start: number | null
}

// What a clip's timeline needs from the editor: the stretch the render would pick, and the moment it found.
type EntryMoment = {
  auto: Stretch | null
  durationMs: number
  finding: boolean
  peakMs: number | null
}

const clipVideo = (id: string) => `${config.api.url}/api/v1/clips/${id}/video`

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
      {id === "story" && (
        <>
          <div className="bg-foreground/15 absolute inset-0" />
          <div className="bg-foreground/60 absolute inset-x-2 top-4 h-1.5 rounded-sm" />
          <div className="absolute inset-x-1.5 top-7 flex gap-0.5">
            <div className="bg-foreground/60 h-0.5 flex-1 rounded-full" />
            <div className="bg-foreground/30 h-0.5 flex-1 rounded-full" />
            <div className="bg-foreground/30 h-0.5 flex-1 rounded-full" />
          </div>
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
      {id === "versus" && (
        <>
          <div className="bg-foreground/15 absolute inset-x-0 top-0 h-1/2" />
          <div className="bg-foreground/30 absolute inset-x-0 bottom-0 h-1/2" />
          <div className="bg-foreground/60 absolute top-1/2 left-1/2 size-3 -translate-1/2 rounded-full" />
        </>
      )}
      {id === "smart" && (
        <>
          <div className="bg-foreground/15 absolute inset-0" />
          <div className="bg-foreground/60 absolute inset-x-2 top-4 h-1.5 rounded-sm" />
          <div className="bg-foreground/45 absolute top-9 left-3 size-4 rounded-full" />
        </>
      )}
      {id === "facecam" && (
        <>
          <div className="bg-foreground/45 absolute inset-x-0 top-0 h-3/8" />
          <div className="bg-foreground/15 absolute inset-x-0 bottom-0 h-5/8" />
        </>
      )}
      {id === "ranked" && (
        <>
          <div className="bg-foreground/10 absolute inset-0" />
          <div className="bg-foreground/60 absolute inset-x-2 top-1.5 h-1.5 rounded-sm" />
          <div className="bg-foreground/45 absolute inset-x-1.5 top-4.5 h-1/3" />
          <div className="bg-foreground/25 absolute inset-x-1.5 top-1/2 bottom-2" />
          <div className="bg-foreground/70 absolute top-7 left-0.5 h-6 w-1 rounded-sm" />
        </>
      )}
    </div>
  )
}

function EntryRow({
  captioned,
  countdown,
  entry,
  index,
  moment,
  named,
  onChange,
  onMove,
  onRemove,
  ordered,
  seconds,
  stacked,
  total,
}: {
  // Its caption is drawn where the camera meets the gameplay, so it can be written here.
  captioned: boolean
  countdown: boolean
  entry: Entry
  index: number
  moment: EntryMoment
  onChange: (next: Entry) => void
  onMove: (to: number) => void
  // Its name is drawn on the Short, so it can be changed here.
  named: boolean
  onRemove: () => void
  // Part of a Short of several clips, which can be moved.
  ordered: boolean
  // How long a part plays from a start with no end, on a countdown, story or versus.
  seconds: number
  // One of two clips shown at once, one over the other.
  stacked: boolean
  total: number
}) {
  const place = countdown
    ? `#${index + 1}`
    : stacked
      ? index === 0
        ? "Top"
        : "Bottom"
      : `Part ${index + 1}`
  const { durationMs } = moment
  const picked =
    entry.start === null
      ? null
      : pickedStretch(
          durationMs,
          entry.start * 1000,
          entry.end !== null
            ? entry.end * 1000
            : ordered
              ? entry.start * 1000 + seconds * 1000
              : durationMs,
        )
  return (
    <Item variant="outline" className="items-start">
      <ItemContent className="min-w-0">
        <ItemTitle>
          {ordered && <Badge>{place}</Badge>}
          <span className="line-clamp-1">{clipTitle(entry.clip)}</span>
        </ItemTitle>
        <ItemDescription>
          {entry.clip.channelName} · {formatDuration(entry.clip.durationMs)}
        </ItemDescription>
        {ordered && named && (
          <Field className="w-44">
            <FieldLabel htmlFor={`label-${entry.clip.id}`}>
              {countdown ? "Name on the list" : "Name on screen"}
            </FieldLabel>
            <Input
              id={`label-${entry.clip.id}`}
              maxLength={40}
              value={entry.label}
              onChange={(event) => onChange({ ...entry, label: event.target.value })}
            />
          </Field>
        )}
        {captioned && (
          <Field className="w-64">
            <FieldLabel htmlFor={`caption-${entry.clip.id}`}>Caption (optional)</FieldLabel>
            <Input
              id={`caption-${entry.clip.id}`}
              maxLength={MAX_SEAM_CAPTION}
              placeholder="Normal day in CS"
              value={entry.caption ?? ""}
              onChange={(event) => onChange({ ...entry, caption: event.target.value })}
            />
          </Field>
        )}
        <ClipTrim
          auto={moment.auto}
          durationMs={durationMs}
          finding={moment.finding}
          label={clipTitle(entry.clip)}
          peakMs={moment.peakMs}
          picked={picked}
          src={clipVideo(entry.clip.id)}
          onChange={(next) =>
            onChange({
              ...entry,
              end: next ? next.endMs / 1000 : null,
              start: next ? next.startMs / 1000 : null,
            })
          }
        />
      </ItemContent>
      <ItemActions>
        {ordered && (
          <>
            <Button
              aria-label={
                countdown ? "Move up the ranking" : stacked ? "Move to the top" : "Play earlier"
              }
              variant="ghost"
              size="icon"
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
            >
              <RiArrowUpLine />
            </Button>
            <Button
              aria-label={
                countdown ? "Move down the ranking" : stacked ? "Move to the bottom" : "Play later"
              }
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

// Where the editor starts: blank, filled in from a suggestion, holding one clip, or blank because what was asked for is gone.
type Start =
  | { draft: ShortDraft; from: "clip"; signal: string; story: ClipStart }
  | { draft: ShortDraft; from: "suggestion"; suggestion: EditSuggestion }
  | { missing: "clip" | "suggestion" }
  | null

// What the editor was started from. For a suggestion, what it says that the editor has no field for yet: the hook on screen, the thumbnail text and, outside a countdown, a voice line per clip.
function StartNote({ start }: { start: Start }) {
  if (!start) return null
  if ("missing" in start) {
    return start.missing === "clip" ? (
      <Alert className="mb-8">
        <AlertTitle>That clip is gone</AlertTitle>
        <AlertDescription>
          It was deleted, or is not one of yours. Add it again from{" "}
          <Link href="/dashboard/viral">Viral clips</Link>, or pick one below.
        </AlertDescription>
      </Alert>
    ) : (
      <Alert className="mb-8">
        <AlertTitle>That suggestion is gone</AlertTitle>
        <AlertDescription>
          A newer plan replaced it, or one of its clips was deleted. Pick another on{" "}
          <Link href="/dashboard/suggestions">Suggestions</Link>.
        </AlertDescription>
      </Alert>
    )
  }
  if (start.from === "clip") {
    if (start.signal !== "viral") return null
    const { draft, story } = start
    // A breakdown's title idea is a pattern, with [brackets] around the parts to swap.
    const pattern = /\[[^\]]+\]/.test(draft.title)
    const voiced = [
      draft.intro ? "its setup over the start" : "",
      draft.outro ? "its payoff to close on" : "",
    ].filter(Boolean)
    const parts = [
      story.title
        ? `Title: its title idea${pattern ? ", with the parts in [brackets] to swap for your own words" : ""}.`
        : "",
      story.hook
        ? draft.hook
          ? "Hook text: the line it says grabs viewers in the first two seconds."
          : `Its hook, to write your hook text from: ${story.hook}`
        : "",
      voiced.length ? `Voiceover: ${voiced.join(" and ")}, cut to what a voice reads in time.` : "",
      story.setup && !draft.intro
        ? `Its setup, to write your opening line from: ${story.setup}`
        : "",
      story.payoff && !draft.outro
        ? `Its payoff, to write your closing line from: ${story.payoff}`
        : "",
      draft.captions
        ? "Captions: on, since it heard speech in the clip. Whisper writes them from the finished Short."
        : "",
    ].filter(Boolean)
    return (
      <Alert className="mb-8">
        <AlertTitle>Added from Viral clips</AlertTitle>
        <AlertDescription>
          <p>
            It is in your clips now. Make it yours: pick a template, pick the stretch it plays, add
            hook text, captions and a voiceover, then render. The finished Short shows up under Your
            Shorts, ready to download or post.
          </p>
          {parts.length ? (
            <>
              <p>Started from its breakdown:</p>
              <ul className="list-disc pl-5">
                {parts.map((part) => (
                  <li key={part}>{part}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>
              It starts with the clip&apos;s own title, so it renders as it is. Break it down on
              Viral clips first, and Edit in Shorts starts the title, hook text, voiceover and
              captions from its breakdown.
            </p>
          )}
        </AlertDescription>
      </Alert>
    )
  }
  const { suggestion } = start
  // A countdown's or a story's lines fill the editor's own fields; other templates do not read a line per clip yet.
  const template = suggestion.template as ShortTemplateId
  const voiced = voicedPlaces(template, suggestion.clips.length).length > 0
  const places = voiced ? [] : suggestion.voiceover.places.filter(Boolean)
  return (
    <Alert className="mb-8">
      <AlertTitle>Filled in from a suggestion</AlertTitle>
      <AlertDescription>
        <p>{suggestion.reason}</p>
        {suggestion.thumbnailText && <p>Thumbnail text: {suggestion.thumbnailText}</p>}
        {places.length > 0 && <p>Voice per clip: {places.join(" / ")}</p>}
        {suggestion.templateNote && <p>{suggestion.templateNote}</p>}
      </AlertDescription>
    </Alert>
  )
}

// The Shorts editor: pick a template, put clips into it, set the text and where each clip starts, render, and get the finished vertical video back. With a suggestion id it starts filled in from that suggestion of the last edit plan; with a clip id, holding that clip, its text started from the viral breakdown given.
export function ShortEditor({
  clipId,
  story = {},
  suggestionId,
}: {
  clipId?: string
  story?: ClipStart
  suggestionId?: string
}) {
  const plan = useQuery({
    enabled: Boolean(suggestionId),
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.plans.$get())
      if (error) throw new Error(error.message)
      return data.plan
    },
    queryKey: PLAN_KEY,
  })
  const opened = useQuery({
    enabled: Boolean(clipId && !suggestionId),
    queryFn: async () => {
      if (!clipId) return null
      const { data, error } = await unwrap(
        apiClient.v1.clips[":id"].$get({ param: { id: clipId } }),
      )
      return error ? null : data.clip
    },
    queryKey: ["clips", "short-editor", clipId],
  })
  if (suggestionId) {
    if (plan.isPending) return <Spinner />
    const suggestion = plan.data?.suggestions.find((item) => item.id === suggestionId)
    const start: Start = suggestion
      ? { draft: draftFrom(suggestion), from: "suggestion", suggestion }
      : { missing: "suggestion" }
    return <Editor key={`suggestion:${suggestionId}`} start={start} />
  }
  if (clipId) {
    if (opened.isPending) return <Spinner />
    const start: Start = opened.data
      ? {
          draft: clipDraft(opened.data, story),
          from: "clip",
          signal: opened.data.signal,
          story: {
            captions: story.captions,
            hook: story.hook?.trim(),
            payoff: story.payoff?.trim(),
            setup: story.setup?.trim(),
            title: story.title?.trim(),
          },
        }
      : { missing: "clip" }
    return <Editor key={`clip:${clipId}`} start={start} />
  }
  return <Editor key="blank" start={null} />
}

function Editor({ start }: { start: Start }) {
  const draft = start && "draft" in start ? start.draft : null
  const queryClient = useQueryClient()
  const [template, setTemplate] = React.useState<ShortTemplateId>(draft ? draft.template : "float")
  const [entries, setEntries] = React.useState<Entry[]>(draft ? draft.entries : [])
  const [title, setTitle] = React.useState(draft ? draft.title : suggestedTitle("float", 0))
  // A draft whose title is the one the template would suggest keeps following it.
  const [titleEdited, setTitleEdited] = React.useState(
    draft ? draft.title !== suggestedTitle(draft.template, draft.entries.length) : false,
  )
  // Null until typed, so it follows the template's own length.
  const [secondsSet, setSeconds] = React.useState<number | null>(null)
  // A one-clip Short's length; null until typed, which leaves it to the clip and the edits.
  const [lengthSet, setLength] = React.useState<number | null>(null)
  const [background, setBackground] = React.useState("")
  const [drawn, setDrawn] = React.useState<DrawnBox | null>(null)
  const [cuts, setCuts] = React.useState(draft ? draft.cuts : false)
  const [coldOpen, setColdOpen] = React.useState(false)
  const [hook, setHook] = React.useState(draft ? Boolean(draft.hook) : false)
  const [hookText, setHookText] = React.useState(draft ? draft.hook : "")
  const [hookWrittenBy, setHookWrittenBy] = React.useState<string | null>(null)
  const [captions, setCaptions] = React.useState(draft ? draft.captions : false)
  const [voiceover, setVoiceover] = React.useState(draft ? draft.voiceover : false)
  const [voice, setVoice] = React.useState<VoiceId>(DEFAULT_VOICE)
  // Empty for the streamer's own language, found from what they say unless picked on the Streamers page.
  const [captionLanguage, setCaptionLanguage] = React.useState<CaptionLanguage | "">("")
  const [voiceLanguage, setVoiceLanguage] = React.useState<VoiceLanguage | "">("")
  const [intro, setIntro] = React.useState(draft ? draft.intro : "")
  const [outro, setOutro] = React.useState(draft ? draft.outro : "")
  // A line for each clip position of a countdown or a story, in the order the clips are given; kept by position, so reordering the clips keeps "number two" on second place.
  const [places, setPlaces] = React.useState<string[]>(draft ? draft.places : [])
  const [writtenBy, setWrittenBy] = React.useState<string | null>(
    !draft?.voiceover
      ? null
      : start && "from" in start && start.from === "clip"
        ? "From its breakdown's setup and payoff. Edit it as you like."
        : "From the suggestion. Edit it as you like.",
  )
  const format = templateOf(template)
  const { countdown, maxClips } = format
  // A countdown, a story or a versus: several clips, each with its own start, in an order that matters.
  const ordered = maxClips > 1
  const stacked = template === "versus"
  const seconds = secondsSet ?? defaultSeconds(template)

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

  // Only the facecam stack and the facecam top list read them, for the box saved for each streamer.
  const streamers = useQuery({
    enabled: template === "facecam" || template === "ranked",
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.channels.$get({ query: {} }))
      if (error) throw new Error(error.message)
      return data.channels
    },
    queryKey: ["channels", "short-editor"],
  })

  const backgrounds = useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.shorts.backgrounds.$get())
      if (error) throw new Error(error.message)
      return data.backgrounds
    },
    queryKey: ["shorts", "backgrounds"],
  })

  const footage = backgrounds.data ? backgrounds.data : []
  // Clips over the template's limit are kept but left out, so switching back to a template that takes more loses nothing.
  const used = entries.slice(0, maxClips)
  const camClip = template === "facecam" ? used[0]?.clip : undefined
  // Matched by platform and handle, the way an imported clip is linked to its streamer.
  const camChannel = camClip
    ? streamers.data?.find(
        (row) => row.platform === camClip.platform && row.name === camClip.channelName,
      )
    : undefined
  const facecam = camClip ? facecamFor(camClip.id, drawn, camChannel?.facecam ?? null) : null
  const camNote = camClip
    ? facecamNote({
        drawn: drawn?.clipId === camClip.id,
        saved: Boolean(camChannel?.facecam),
        streamer: camClip.channelName.replace(/^@/, ""),
        tracked: Boolean(camChannel),
      })
    : null
  // The facecam top list cuts each clip with its streamer's saved box, so it shows whose is marked.
  const cameras =
    template === "ranked" && streamers.data
      ? cameraStreamers(
          used.map((entry) => entry.clip),
          streamers.data,
        )
      : []
  // A one-clip Short whose stretch was picked by hand: the stretch sets its length.
  const pickedOne = !ordered && used[0] !== undefined && used[0].start !== null
  const momentOf = useQueries({
    queries: used.map((entry) => ({
      queryFn: async () => {
        const { data, error } = await unwrap(
          apiClient.v1.clips[":id"].moment.$get({ param: { id: entry.clip.id } }),
        )
        if (error) throw new Error(error.message)
        return data.moment
      },
      queryKey: ["clips", entry.clip.id, "moment"],
      retry: false,
      staleTime: Infinity,
    })),
  })
  // What each clip's timeline shows before it is touched: the stretch the render would pick on its own.
  const moments: EntryMoment[] = used.map((entry, index) => {
    const query = momentOf[index]
    const found = query?.data
    if (!found) {
      return {
        auto: null,
        durationMs: entry.clip.durationMs,
        finding: Boolean(query?.isPending),
        peakMs: null,
      }
    }
    return {
      auto: ordered
        ? autoEntryStretch(found.peakMs, found.durationMs, seconds)
        : autoClipStretch({
            cuts: cuts && format.cuts,
            durationMs: found.durationMs,
            lengthSeconds: lengthSet,
            peakMs: found.peakMs,
          }),
      durationMs: found.durationMs,
      finding: false,
      peakMs: found.peakMs,
    }
  })
  const problem = draftProblem(
    {
      background,
      entryCount: used.length,
      facecam: facecam !== null,
      lengthSeconds: ordered || pickedOne ? null : lengthSet,
      template,
      title,
    },
    footage,
  )
  const voiced = voicedPlaces(template, used.length)

  // Until the title is typed by hand it follows the template and the number of clips.
  const follow = (nextTemplate: ShortTemplateId, count: number) => {
    if (!titleEdited) setTitle(suggestedTitle(nextTemplate, count))
  }

  const add = (clip: Clip) => {
    const next = [
      ...entries,
      { clip, end: null, label: clip.channelName.replace(/^@/, ""), start: null },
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
            facecam: template === "facecam" && facecam ? facecam : undefined,
            entries: used.map((entry) => ({
              caption:
                template === "ranked" && entry.caption?.trim() ? entry.caption.trim() : undefined,
              clipId: entry.clip.id,
              label: entry.label.trim() ? entry.label.trim() : undefined,
              endSeconds: entry.start !== null && entry.end !== null ? entry.end : undefined,
              startSeconds: entry.start !== null ? entry.start : undefined,
            })),
            edits: {
              captionLanguage: (captions || hook) && captionLanguage ? captionLanguage : undefined,
              captions,
              coldOpen: coldOpen && !ordered,
              cuts: cuts && format.cuts,
              hookText: hook ? { text: hookText.trim() } : undefined,
              voiceover: voiceover
                ? {
                    intro: intro.trim(),
                    language: voiceLanguage ? voiceLanguage : undefined,
                    outro: outro.trim(),
                    places: placeLines(places, voiced),
                    voice,
                  }
                : undefined,
            },
            lengthSeconds: !ordered && !pickedOne && lengthSet !== null ? lengthSet : undefined,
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

  const writeHook = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts["hook-text"].$post({
          json: {
            clipIds: used.map((entry) => entry.clip.id),
            language: captionLanguage ? captionLanguage : undefined,
            template,
            title: title.trim(),
          },
        }),
      )
      if (error) throw new Error(error.message)
      return data.hookText
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (written) => {
      setHookText(written.text)
      setHookWrittenBy(
        written.source === "ai"
          ? "Written by Claude from the clips and their chat. Edit it as you like."
          : `A plain line from the clips, since Claude could not write one. ${written.reason ? written.reason : ""}`.trim(),
      )
    },
  })

  const writeVoiceover = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts.voiceover.$post({
          json: {
            clipIds: used.map((entry) => entry.clip.id),
            language: voiceLanguage ? voiceLanguage : undefined,
            template,
            title: title.trim(),
          },
        }),
      )
      if (error) throw new Error(error.message)
      return data.voiceover
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (written) => {
      setIntro(written.intro)
      setOutro(written.outro)
      setPlaces(linesByClip(written.places, voicedPlaces(template, used.length)))
      setWrittenBy(
        written.source === "ai"
          ? "Written by Claude from the clips and their chat. Edit it as you like."
          : `Plain lines from who is in the Short, since Claude could not write them. ${written.reason ? written.reason : ""}`.trim(),
      )
    },
  })

  const chosen = new Set(entries.map((entry) => entry.clip.id))
  const library = clips.data ? clips.data.clips.filter((clip) => !chosen.has(clip.id)) : []

  return (
    <>
      <PageHeader
        title="Shorts"
        description="Turn your clips into a vertical video from a template, ready for Shorts, TikTok or Reels."
      />
      <StartNote start={start} />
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
          {`2. ${countdown ? "Add clips, best first" : stacked ? "Add the two clips, top first" : ordered ? "Add clips in story order" : "Add the clip"}`}
        </h2>
        {used.length > 0 && (
          <p className="text-muted-foreground mb-3 text-sm">
            {ordered
              ? "Each clip plays the shaded stretch of its timeline, found from its moment (the dotted line)."
              : "The clip plays the shaded stretch of its timeline, found from its moment (the dotted line)."}{" "}
            Drag the handles to pick your own, and Play selection to watch it.
          </p>
        )}
        {used.length > 0 && (
          <ItemGroup className="mb-3 gap-2">
            {used.map((entry, index) => (
              <EntryRow
                key={entry.clip.id}
                captioned={template === "ranked"}
                countdown={countdown}
                entry={entry}
                index={index}
                moment={moments[index]!}
                named={format.named}
                ordered={ordered}
                seconds={seconds}
                stacked={stacked}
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
        {template === "smart" && used[0] && (
          <p className="text-muted-foreground mb-3 text-sm">
            The crop finds the streamer&apos;s face a few times a second and pans to keep it in
            frame. A face as small as a facecam in a corner is left alone, so use this for just
            chatting and IRL, and the facecam stack for gameplay. The first smart crop installs
            OpenCV and its face model on this machine once, about a 40 MB download.
          </p>
        )}
        {cameras.length > 0 && <CameraMarks streamers={cameras} videoOf={clipVideo} />}
        {template === "facecam" && used[0] && (
          <Field className="mb-3">
            <FieldLabel>Where is the streamer&apos;s camera?</FieldLabel>
            <FieldDescription>
              Scrub to a frame where it shows, then drag a box around it, or start from a corner.
              The box fills the top of the Short and the gameplay fills the rest.
            </FieldDescription>
            <FacecamPicker
              box={facecam}
              src={clipVideo(used[0].clip.id)}
              onChange={(box) => setDrawn({ box, clipId: used[0]!.clip.id })}
            />
            {camNote && <FieldDescription>{camNote}</FieldDescription>}
          </Field>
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
        ) : used.length >= maxClips ? (
          <p className="text-muted-foreground text-sm">
            {ordered
              ? clipLimit(format)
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
              {format.titled ? "Title" : "Title (optional)"}
            </FieldLabel>
            <Input
              id="short-title"
              maxLength={MAX_TITLE}
              placeholder={
                stacked
                  ? "Who took it worse?"
                  : !format.titled
                    ? "He did not see that coming"
                    : template === "story"
                      ? "Wait for the ending"
                      : "Top 6 moments"
              }
              value={title}
              onChange={(event) => {
                setTitle(event.target.value)
                setTitleEdited(true)
              }}
            />
          </Field>
          {ordered && (
            <Field className="sm:w-48">
              <FieldLabel htmlFor="short-seconds">
                {stacked ? "Seconds long" : "Seconds per clip"}
              </FieldLabel>
              <Input
                id="short-seconds"
                type="number"
                min={3}
                max={20}
                value={seconds}
                onChange={(event) =>
                  setSeconds(
                    Math.min(
                      20,
                      Math.max(3, event.target.valueAsNumber || defaultSeconds(template)),
                    ),
                  )
                }
              />
            </Field>
          )}
          {!ordered && (
            <Field>
              <FieldLabel htmlFor="short-length">Seconds long</FieldLabel>
              <Input
                id="short-length"
                className="sm:w-48"
                type="number"
                inputMode="numeric"
                min={MIN_LENGTH_SECONDS}
                max={MAX_LENGTH_SECONDS}
                step={1}
                disabled={pickedOne}
                placeholder={cuts && format.cuts ? "About 15" : "Whole clip"}
                value={pickedOne ? "" : (lengthSet ?? "")}
                onChange={(event) =>
                  setLength(
                    Number.isNaN(event.target.valueAsNumber) ? null : event.target.valueAsNumber,
                  )
                }
              />
              <FieldDescription>
                {pickedOne
                  ? "The stretch you picked on the clip's timeline sets the length. Press Auto there to set it here instead."
                  : lengthNote({
                      clipMs: used[0] ? used[0].clip.durationMs : null,
                      coldOpen,
                      cuts: cuts && format.cuts,
                      seconds: lengthSet,
                    })}
              </FieldDescription>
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
          <Field orientation="horizontal" data-disabled={!format.cuts}>
            <FieldContent>
              <FieldLabel htmlFor="edit-cuts">Fast cuts</FieldLabel>
              <FieldDescription>
                {countdown
                  ? "Does not work on a countdown."
                  : stacked
                    ? "Does not work on a versus: the two clips have to stay in step."
                    : ordered
                      ? "Drops the dead air from each part with jump cuts and punches in on the payoff."
                      : template === "facecam" || template === "smart"
                        ? "Cuts the clip down to its moment and drops the dead air with jump cuts, keeping the whole frame on every cut."
                        : "Cuts the clip down to its moment, drops the dead air with jump cuts, and punches in on the peak."}
              </FieldDescription>
            </FieldContent>
            <Switch
              id="edit-cuts"
              checked={cuts && format.cuts}
              disabled={!format.cuts}
              onCheckedChange={setCuts}
            />
          </Field>
          <Field orientation="horizontal" data-disabled={ordered}>
            <FieldContent>
              <FieldLabel htmlFor="edit-cold-open">Cold open</FieldLabel>
              <FieldDescription>
                {ordered
                  ? "Works on one-clip templates."
                  : "Opens on the moment itself, rewinds, then plays the build-up, so the first two seconds already show why to stay."}
              </FieldDescription>
            </FieldContent>
            <Switch
              id="edit-cold-open"
              checked={coldOpen && !ordered}
              disabled={ordered}
              onCheckedChange={setColdOpen}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="edit-hook">Hook text</FieldLabel>
              <FieldDescription>
                A few big words over the first two seconds that give a scroller a reason to stay.
                Claude learns from the hooks of your viral clip breakdowns.
              </FieldDescription>
            </FieldContent>
            <Switch id="edit-hook" checked={hook} onCheckedChange={setHook} />
          </Field>
          {hook && (
            <>
              <Field>
                <FieldLabel htmlFor="hook-text">Hook</FieldLabel>
                <Input
                  id="hook-text"
                  maxLength={MAX_HOOK_CHARS}
                  placeholder="Nobody saw this shot coming"
                  value={hookText}
                  onChange={(event) => setHookText(event.target.value)}
                />
                <FieldDescription>
                  {hookWrittenBy
                    ? hookWrittenBy
                    : "3 to 6 words. Leave it empty and it is written when the Short renders."}
                </FieldDescription>
              </Field>
              <div>
                <Button
                  variant="outline"
                  disabled={used.length === 0 || writeHook.isPending}
                  onClick={() => writeHook.mutate()}
                >
                  {writeHook.isPending ? <Spinner /> : <RiSparklingLine />}
                  Write with Claude
                </Button>
              </div>
            </>
          )}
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
          {(captions || hook) && (
            <Field className="sm:w-72">
              <FieldLabel htmlFor="caption-language">Caption and hook language</FieldLabel>
              <NativeSelect
                id="caption-language"
                value={captionLanguage}
                onChange={(event) => setCaptionLanguage(event.target.value as CaptionLanguage | "")}
              >
                {languageChoices(CAPTION_LANGUAGES).map(([code, name]) => (
                  <NativeSelectOption key={code || "auto"} value={code}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>
                Hinglish spells Hindi speech in Roman letters. Auto uses the language set for the
                streamer, or the one heard in their clips.
              </FieldDescription>
            </Field>
          )}
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="edit-voiceover">AI voiceover</FieldLabel>
              <FieldDescription>
                A voice reads a hook over the start, a line as each clip of a countdown or a story
                starts or for each side of a versus, and a line to close on, with the clip&apos;s
                own sound turned down under it. Kokoro speaks it on this machine.
              </FieldDescription>
            </FieldContent>
            <Switch id="edit-voiceover" checked={voiceover} onCheckedChange={setVoiceover} />
          </Field>
          {voiceover && (
            <>
              <Field className="sm:w-72">
                <FieldLabel htmlFor="voiceover-language">Voiceover language</FieldLabel>
                <NativeSelect
                  id="voiceover-language"
                  value={voiceLanguage}
                  onChange={(event) => setVoiceLanguage(event.target.value as VoiceLanguage | "")}
                >
                  {languageChoices(VOICE_LANGUAGES).map(([code, name]) => (
                    <NativeSelectOption key={code || "auto"} value={code}>
                      {name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription>
                  Hindi and Hinglish are read by a Hindi voice, female or male like the voice below.
                  Lines you leave empty, or Write with Claude, come in this language.
                </FieldDescription>
              </Field>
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
                <FieldLabel htmlFor="voiceover-intro">
                  {openingLabel(template, used.length)}
                </FieldLabel>
                <Input
                  id="voiceover-intro"
                  maxLength={160}
                  placeholder="Nobody in chat saw this coming."
                  value={intro}
                  onChange={(event) => setIntro(event.target.value)}
                />
              </Field>
              {voiceFields(template, used.length).map((field) => (
                <Field key={field.number}>
                  <FieldLabel htmlFor={`voiceover-place-${field.number}`}>{field.label}</FieldLabel>
                  <Input
                    id={`voiceover-place-${field.number}`}
                    maxLength={128}
                    placeholder={field.placeholder}
                    value={places[field.number - 1] ?? ""}
                    onChange={(event) => {
                      const next = [...places]
                      next[field.number - 1] = event.target.value
                      setPlaces(Array.from(next, (line) => line ?? ""))
                    }}
                  />
                </Field>
              ))}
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
                    : voiced.length
                      ? "Keep each line to about 10 words, 8 for a clip. Leave them all empty and they are written when the Short renders."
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
        <ShortList
          auto={false}
          empty={{
            description: "A Short takes a few seconds to render.",
            title: "Nothing rendered yet",
          }}
        />
      </section>
    </>
  )
}
