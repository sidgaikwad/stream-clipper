import { askClaude } from "@/ai"
import { ensureModel, MODELS } from "@/shorts/models"
import { assetPath, run } from "@/shorts/run"

// Kokoro's most natural English voices, best first by its own ratings.
export const VOICES = [
  { id: "af_heart", name: "Heart (US, female)" },
  { id: "af_bella", name: "Bella (US, female)" },
  { id: "am_michael", name: "Michael (US, male)" },
  { id: "am_fenrir", name: "Fenrir (US, male)" },
  { id: "am_puck", name: "Puck (US, male)" },
  { id: "bf_emma", name: "Emma (UK, female)" },
  { id: "bm_george", name: "George (UK, male)" },
] as const

export type VoiceId = (typeof VOICES)[number]["id"]

export const DEFAULT_VOICE: VoiceId = "af_heart"

export const isVoice = (id: unknown): id is VoiceId => VOICES.some((voice) => voice.id === id)

export type SpeakOptions = {
  // Kokoro's language code; American English when left out.
  lang?: string
  log?: (message: string) => void
  modelsDir: string
  output: string
  signal?: AbortSignal
  speed?: number
  text: string
  // A voice from VOICES, or one of Kokoro's voices for another language.
  voice?: string
}

// Reads the text aloud into a WAV file with Kokoro, run locally through uv. The first call downloads the model into the models folder and uv installs its Python packages.
export const speak = async ({
  lang = "en-us",
  log,
  modelsDir,
  output,
  signal,
  speed = 1.1,
  text,
  voice = DEFAULT_VOICE,
}: SpeakOptions) => {
  const model = await ensureModel(modelsDir, MODELS.kokoro, log)
  const voices = await ensureModel(modelsDir, MODELS.kokoroVoices, log)
  await run(
    [
      "uv",
      "run",
      "--quiet",
      "--script",
      await assetPath("kokoro.py"),
      model,
      voices,
      voice,
      String(speed),
      output,
      lang,
    ],
    { signal, stdin: text },
  )
  return output
}

const devanagariSchema = {
  properties: { text: { type: "string" } },
  required: ["text"],
  type: "object",
}

// A Hinglish line in Roman letters, spelled in Devanagari for the voice to read, since Kokoro reads Roman Hindi as broken English; the captions keep the Roman line. Without Claude, or with an answer that is not Devanagari, the line is read as written.
export const devanagari = async (text: string, signal?: AbortSignal) => {
  if (!/\p{Script=Latin}/u.test(text)) return text
  try {
    const answer = await askClaude<{ text: string }>(
      [
        "Write this Hinglish line in Devanagari, the way it is spoken: Hindi words in Hindi spelling, and English words spelled the way an Indian speaker says them (squad as स्क्वाड). Keep its meaning and punctuation, and answer with the line alone.",
        "",
        text,
      ].join("\n"),
      devanagariSchema,
      { signal, thinking: false },
    )
    const spelled = String(answer.text ?? "").trim()
    return /\p{Script=Devanagari}/u.test(spelled) ? spelled : text
  } catch {
    return text
  }
}
