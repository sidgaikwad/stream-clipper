"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import * as React from "react"

import { FacecamPicker } from "@/components/dashboard/facecam-picker"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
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
import { cameraNote, type CameraStreamer, type FacecamBox } from "@/lib/shorts"

// The cameras of a facecam top list: whose is marked, and a picker to mark or change a tracked streamer's on one of their clips, saved for them at once.
export function CameraMarks({
  streamers,
  videoOf,
}: {
  streamers: CameraStreamer[]
  videoOf: (clipId: string) => string
}) {
  const queryClient = useQueryClient()
  const [marking, setMarking] = React.useState<{
    box: FacecamBox | null
    streamer: CameraStreamer
  } | null>(null)
  const save = useMutation({
    mutationFn: async ({ box, channelId }: { box: FacecamBox; channelId: string }) => {
      const { error } = await unwrap(
        apiClient.v1.channels[":id"].$patch({ json: { facecam: box }, param: { id: channelId } }),
      )
      if (error) throw new Error(error.message)
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async () => {
      setMarking(null)
      await queryClient.invalidateQueries({ queryKey: ["channels"] })
    },
  })

  return (
    <Field className="mb-3">
      <FieldLabel>Cameras</FieldLabel>
      <FieldDescription>{cameraNote(streamers)}</FieldDescription>
      <ItemGroup className="gap-1">
        {streamers.map((streamer) => (
          <Item key={streamer.clipId} size="xs" variant="outline">
            <ItemContent>
              <ItemTitle>{streamer.name}</ItemTitle>
              <ItemDescription>
                {!streamer.channelId
                  ? "Not one of your streamers: their clips fill the panel."
                  : streamer.facecam
                    ? "Camera marked."
                    : "No camera marked: their clips fill the panel."}
              </ItemDescription>
            </ItemContent>
            {streamer.channelId && (
              <ItemActions>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={marking?.streamer.clipId === streamer.clipId}
                  onClick={() => setMarking({ box: streamer.facecam, streamer })}
                >
                  {streamer.facecam ? "Change camera" : "Mark camera"}
                </Button>
              </ItemActions>
            )}
          </Item>
        ))}
      </ItemGroup>
      {marking && (
        <div className="flex flex-col gap-2">
          <FieldDescription>
            {`Scrub to a frame of ${marking.streamer.name}'s clip where the camera shows, then drag a box around it, or start from a corner.`}
          </FieldDescription>
          <FacecamPicker
            box={marking.box}
            src={videoOf(marking.streamer.clipId)}
            onChange={(box) => setMarking({ ...marking, box })}
          />
          <div className="flex gap-2">
            <Button
              disabled={!marking.box || save.isPending}
              onClick={() => {
                const { box, streamer } = marking
                if (box && streamer.channelId) save.mutate({ box, channelId: streamer.channelId })
              }}
            >
              {save.isPending && <Spinner />}
              {`Save for ${marking.streamer.name}`}
            </Button>
            <Button variant="ghost" onClick={() => setMarking(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Field>
  )
}
