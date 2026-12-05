"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { boxBetween, FACECAM_CORNERS, isFacecamBox, type FacecamBox } from "@/lib/shorts"

type Point = { x: number; y: number }

// A frame of the clip to mark the streamer's camera on: scrub to a frame where it shows, then drag a box around it, or start from a corner.
export function FacecamPicker({
  box,
  onChange,
  src,
}: {
  box: FacecamBox | null
  onChange: (box: FacecamBox) => void
  src: string
}) {
  const frameLabel = React.useId()
  const frame = React.useRef<HTMLDivElement>(null)
  const video = React.useRef<HTMLVideoElement>(null)
  const [aspect, setAspect] = React.useState(16 / 9)
  const [duration, setDuration] = React.useState(0)
  const [time, setTime] = React.useState(0)
  const [drag, setDrag] = React.useState<{ from: Point; to: Point } | null>(null)

  const pointOf = (event: React.PointerEvent) => {
    const rect = frame.current!.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    }
  }
  const shown = drag ? boxBetween(drag.from, drag.to) : box

  return (
    <div className="flex max-w-xl flex-col gap-2">
      <div
        ref={frame}
        aria-label="Frame of the clip: drag a box around the streamer's camera"
        role="img"
        className="bg-muted relative w-full cursor-crosshair touch-none overflow-hidden rounded-md border select-none"
        style={{ aspectRatio: aspect }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const point = pointOf(event)
          setDrag({ from: point, to: point })
        }}
        onPointerMove={(event) => {
          if (drag) setDrag({ ...drag, to: pointOf(event) })
        }}
        onPointerUp={() => {
          if (!drag) return
          const next = boxBetween(drag.from, drag.to)
          setDrag(null)
          if (isFacecamBox(next)) onChange(next)
        }}
        onPointerCancel={() => setDrag(null)}
      >
        <video
          ref={video}
          className="pointer-events-none size-full"
          muted
          playsInline
          preload="auto"
          src={src}
          onLoadedMetadata={(event) => {
            const clip = event.currentTarget
            if (clip.videoWidth && clip.videoHeight) setAspect(clip.videoWidth / clip.videoHeight)
            setDuration(clip.duration)
            clip.currentTime = clip.duration / 3
            setTime(clip.duration / 3)
          }}
        />
        {shown && (
          <div
            className="border-primary outline-background/60 pointer-events-none absolute border-2 outline-[100vmax] outline-solid"
            style={{
              height: `${shown.height * 100}%`,
              left: `${shown.x * 100}%`,
              top: `${shown.y * 100}%`,
              width: `${shown.width * 100}%`,
            }}
          />
        )}
      </div>
      <div className="flex items-center gap-3">
        <span id={frameLabel} className="text-muted-foreground text-sm">
          Frame
        </span>
        <Slider
          aria-labelledby={frameLabel}
          max={duration || 1}
          step={0.1}
          value={[time]}
          onValueChange={(value) => {
            const next = Array.isArray(value) ? value[0] : value
            if (next === undefined || !video.current) return
            video.current.currentTime = next
            setTime(next)
          }}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {FACECAM_CORNERS.map((corner) => (
          <Button
            key={corner.name}
            variant="outline"
            size="sm"
            onClick={() => onChange(corner.box)}
          >
            {corner.name}
          </Button>
        ))}
      </div>
    </div>
  )
}
