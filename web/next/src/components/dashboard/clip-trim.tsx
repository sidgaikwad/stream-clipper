"use client"

import { Slider } from "@base-ui/react/slider"
import { RiPauseFill, RiPlayFill, RiRestartLine } from "@remixicon/react"
import * as React from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { clipTime, MIN_PICK_MS, pickedStretch, type Stretch } from "@/lib/shorts"

const STEP_SECONDS = 0.1
const percent = (ms: number, durationMs: number) =>
  `${Math.min(100, Math.max(0, (ms / Math.max(durationMs, 1)) * 100))}%`

// A clip's timeline, like a video editor's: the clip over a track its full length, the stretch it plays shaded between two handles, the playhead, and the moment the render found. Dragging a handle shows that frame; arrow keys nudge a handle a tenth of a second, a second with Shift. Left alone it shows the stretch the render picks; Auto goes back to it.
export function ClipTrim({
  auto,
  durationMs,
  finding,
  label,
  onChange,
  peakMs,
  picked,
  src,
}: {
  // The stretch the render picks on its own; null while the moment is being found, or when it could not be.
  auto: Stretch | null
  durationMs: number
  finding: boolean
  // What the clip is called, to name the handles.
  label: string
  onChange: (next: Stretch | null) => void
  peakMs: number | null
  // The stretch picked by hand; null leaves it to the render.
  picked: Stretch | null
  src: string
}) {
  const video = React.useRef<HTMLVideoElement>(null)
  const [timeMs, setTimeMs] = React.useState(0)
  const [playing, setPlaying] = React.useState(false)
  const shown = picked ?? auto ?? { endMs: durationMs, startMs: 0 }
  // Read in the playback loop, so a handle moved while it plays moves where it stops.
  const stopAt = React.useRef(shown.endMs)
  stopAt.current = shown.endMs

  React.useEffect(() => {
    const element = video.current
    if (!element || !playing) return
    let frame = 0
    const tick = () => {
      const now = element.currentTime * 1000
      setTimeMs(now)
      if (now >= stopAt.current) {
        element.pause()
        setPlaying(false)
        return
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  const seek = (ms: number) => {
    const element = video.current
    if (!element) return
    element.currentTime = ms / 1000
    setTimeMs(ms)
  }

  const playSelection = () => {
    const element = video.current
    if (!element) return
    if (playing) {
      element.pause()
      setPlaying(false)
      return
    }
    seek(shown.startMs)
    void element.play().then(
      () => setPlaying(true),
      () => setPlaying(false),
    )
  }

  const move = (value: number | readonly number[], thumb: number) => {
    if (!Array.isArray(value)) return
    const [start, end] = value as [number, number]
    const next = pickedStretch(durationMs, Math.round(start * 1000), Math.round(end * 1000))
    onChange(next)
    if (playing) {
      video.current?.pause()
      setPlaying(false)
    }
    seek(thumb === 0 ? next.startMs : next.endMs)
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <video
        ref={video}
        aria-label={label}
        className="bg-muted aspect-video w-full max-w-xs rounded-md"
        playsInline
        preload="metadata"
        src={src}
        onClick={playSelection}
        onLoadedMetadata={() => seek(shown.startMs)}
        onPause={() => setPlaying(false)}
      />
      <Slider.Root
        className="w-full"
        largeStep={1}
        max={durationMs / 1000}
        min={0}
        minStepsBetweenValues={Math.round(MIN_PICK_MS / 1000 / STEP_SECONDS)}
        step={STEP_SECONDS}
        thumbAlignment="center"
        value={[shown.startMs / 1000, shown.endMs / 1000]}
        onValueChange={(value, details) => move(value, details.activeThumbIndex)}
      >
        <Slider.Control className="relative flex h-12 w-full touch-none items-center select-none">
          <Slider.Track className="bg-muted relative h-10 w-full rounded-md">
            <Slider.Indicator
              className={
                picked
                  ? "bg-primary/25 border-primary h-full border-y-2"
                  : "bg-primary/15 border-primary/60 h-full border-y-2 border-dashed"
              }
            />
            {peakMs !== null && (
              <div
                aria-hidden
                className="border-foreground/60 pointer-events-none absolute inset-y-0 w-0 border-l-2 border-dotted"
                style={{ left: percent(peakMs, durationMs) }}
                title="The moment"
              />
            )}
            <div
              aria-hidden
              className="bg-foreground pointer-events-none absolute -inset-y-1 w-0.5 rounded-full"
              style={{ left: percent(timeMs, durationMs) }}
            />
          </Slider.Track>
          {[0, 1].map((index) => (
            <Slider.Thumb
              key={index}
              index={index}
              className="bg-primary ring-ring/50 block h-12 w-2.5 rounded-sm shadow-sm outline-hidden focus-visible:ring-3"
              getAriaLabel={(thumb) =>
                `${thumb === 0 ? "Start" : "End"} of the stretch of ${label} that plays`
              }
              getAriaValueText={(_, value) => clipTime(value * 1000)}
            />
          ))}
        </Slider.Control>
      </Slider.Root>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <Badge variant={picked ? "default" : "secondary"}>{picked ? "Picked" : "Auto"}</Badge>
        <span>
          {clipTime(shown.startMs)} to {clipTime(shown.endMs)},{" "}
          {((shown.endMs - shown.startMs) / 1000).toFixed(1)}s of {clipTime(durationMs)}
        </span>
        {!picked && finding && (
          <span className="flex items-center gap-1">
            <Spinner />
            Finding the moment
          </span>
        )}
        {!picked && !finding && !auto && <span>The render finds the moment</span>}
        <span className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={playSelection}>
            {playing ? <RiPauseFill /> : <RiPlayFill />}
            {playing ? "Pause" : "Play selection"}
          </Button>
          {picked && (
            <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
              <RiRestartLine />
              Auto
            </Button>
          )}
        </span>
      </div>
    </div>
  )
}
