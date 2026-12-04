import { ensureModel, MODELS } from "@/shorts/models"
import { run } from "@/shorts/run"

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

// The runner script sits in the package's assets folder, two folders up from source and one from the build, like the font.
const SCRIPT_FILES = ["../../assets", "../assets"].map(
  (folder) => new URL(`${folder}/kokoro.py`, import.meta.url),
)

const scriptPath = async () => {
  for (const url of SCRIPT_FILES) {
    if (await Bun.file(url).exists()) return Bun.fileURLToPath(url)
  }
  throw new Error("kokoro.py is missing from packages/clipper/assets")
}

export type SpeakOptions = {
  log?: (message: string) => void
  modelsDir: string
  output: string
  signal?: AbortSignal
  speed?: number
  text: string
  voice?: VoiceId
}

// Reads the text aloud into a WAV file with Kokoro, run locally through uv. The first call downloads the model into the models folder and uv installs its Python packages.
export const speak = async ({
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
      await scriptPath(),
      model,
      voices,
      voice,
      String(speed),
      output,
    ],
    { signal, stdin: text },
  )
  return output
}
