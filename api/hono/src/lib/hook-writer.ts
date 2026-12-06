import { askClaude } from "@packages/clipper"

import {
  basicHookText,
  finishHookText,
  hookExamples,
  hookTextPrompt,
  hookTextSchema,
} from "@/lib/hook-text"
import { copyClips, inLanguage, whyNoAi } from "@/lib/short-copy"
import { listViral } from "@/lib/viral-runner"

export type WrittenHookText = {
  reason: string | null
  source: "ai" | "basic"
  text: string
}

// The hook text for a Short: Claude writes it from the clips, with the hooks of viral clips it has studied as examples, when it is signed in on this machine; otherwise a plain line is built from the clips, and reason says why.
export const writeHookText = async (
  userId: string,
  clipIds: string[],
  title: string,
  template: string,
  // Written in this rather than the clips' own language, when it was picked for what is on screen.
  language?: string,
): Promise<WrittenHookText> => {
  const clips = inLanguage(await copyClips(userId, clipIds), language)
  try {
    const examples = hookExamples(await listViral(userId).catch(() => []))
    const answer = await askClaude<{ text: string }>(
      hookTextPrompt(title, template, clips, examples),
      hookTextSchema,
      { thinking: false },
    )
    const text = finishHookText(answer)
    if (!text) throw new Error("Claude gave no hook that works")
    return { reason: null, source: "ai", text }
  } catch (error) {
    return {
      reason: whyNoAi(error),
      source: "basic",
      text: basicHookText(clips, clipIds.join(",")),
    }
  }
}
