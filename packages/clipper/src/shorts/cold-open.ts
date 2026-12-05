import { SHORT_FPS } from "@/shorts/layout"

export type ColdOpenOptions = {
  // The teaser starts this long before the peak, so its first frame is not mid-reaction.
  beforeMs: number
  // The build-up comes in from white over this long, the flash that marks the jump back.
  flashMs: number
  // A peak this close to the start already opens the Short, so there is nothing to tease.
  minLeadMs: number
  // How long the rewind back to the start runs.
  rewindMs: number
  // How much of the sound before the teaser's end is played backwards, sped up, under the rewind.
  rewindSoundMs: number
  // How long the teaser plays.
  teaserMs: number
}

export const defaultColdOpenOptions: ColdOpenOptions = {
  beforeMs: 300,
  flashMs: 250,
  minLeadMs: 2_500,
  rewindMs: 600,
  rewindSoundMs: 1_500,
  teaserMs: 1_800,
}

export type ColdOpenPlan = {
  flashMs: number
  // The clip from its start to the teaser's end, shown backwards: every `every`th frame, for `lengthMs`, with the last `soundMs` of its sound reversed under it.
  rewind: { every: number; lengthMs: number; soundMs: number }
  // The peak, played first.
  teaser: { endMs: number; startMs: number }
}

// How much a cold open puts in front of the clip: the teaser, then the rewind.
export const coldOpenLengthMs = (plan: ColdOpenPlan) =>
  plan.teaser.endMs - plan.teaser.startMs + plan.rewind.lengthMs

// The cold open of a clip whose moment is at `peakMs`: the peak first, a quick rewind, then the clip from the start. Null when the moment is too close to the start to tease.
export const planColdOpen = (
  durationMs: number,
  peakMs: number,
  options: ColdOpenOptions = defaultColdOpenOptions,
): ColdOpenPlan | null => {
  if (peakMs < options.minLeadMs || peakMs >= durationMs) return null
  const startMs = Math.max(0, peakMs - options.beforeMs)
  const endMs = Math.min(durationMs, startMs + options.teaserMs)
  const frames = Math.round((endMs / 1000) * SHORT_FPS)
  const shown = Math.max(1, Math.round((options.rewindMs / 1000) * SHORT_FPS))
  const every = Math.max(1, Math.ceil(frames / shown))
  return {
    flashMs: options.flashMs,
    rewind: {
      every,
      lengthMs: Math.round((Math.ceil(frames / every) / SHORT_FPS) * 1000),
      soundMs: Math.min(endMs, options.rewindSoundMs),
    },
    teaser: { endMs, startMs },
  }
}
