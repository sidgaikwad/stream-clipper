import { mkdir, rename, rm } from "node:fs/promises"
import { join } from "node:path"

export type Model = {
  bytes: number
  file: string
  sha256: string
  url: string
}

// The open models the voiceover and captions run on, fetched once into the models folder. Hugging Face serves both much faster than GitHub releases, and the hashes are the ones it publishes for these exact files.
export const MODELS = {
  kokoro: {
    bytes: 325_532_387,
    file: "kokoro-v1.0.onnx",
    sha256: "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    url: "https://huggingface.co/fastrtc/kokoro-onnx/resolve/main/kokoro-v1.0.onnx",
  },
  kokoroVoices: {
    bytes: 28_214_398,
    file: "voices-v1.0.bin",
    sha256: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
    url: "https://huggingface.co/fastrtc/kokoro-onnx/resolve/main/voices-v1.0.bin",
  },
  whisper: {
    bytes: 147_964_211,
    file: "ggml-base.en.bin",
    sha256: "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin",
  },
} satisfies Record<string, Model>

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`

const download = async (model: Model, path: string, log?: (message: string) => void) => {
  log?.(`Downloading ${model.file} (${megabytes(model.bytes)}, one time)`)
  const response = await fetch(model.url)
  if (!response.ok || !response.body) {
    throw new Error(`could not download ${model.file}: HTTP ${response.status}`)
  }
  const partial = `${path}.part`
  const hasher = new Bun.CryptoHasher("sha256")
  const writer = Bun.file(partial).writer()
  try {
    for await (const chunk of response.body) {
      hasher.update(chunk)
      writer.write(chunk)
    }
    await writer.end()
    const sha256 = hasher.digest("hex")
    if (sha256 !== model.sha256) throw new Error(`${model.file} did not match its checksum`)
    await rename(partial, path)
  } catch (error) {
    await rm(partial, { force: true })
    throw error
  }
}

const pending = new Map<string, Promise<string>>()

// The model's path in `dir`, downloaded and checked first if it is not there yet. Two renders asking at once share one download.
export const ensureModel = (dir: string, model: Model, log?: (message: string) => void) => {
  const path = join(dir, model.file)
  let ready = pending.get(path)
  if (!ready) {
    ready = (async () => {
      const file = Bun.file(path)
      if ((await file.exists()) && file.size === model.bytes) return path
      await mkdir(dir, { recursive: true })
      await download(model, path, log)
      return path
    })().finally(() => pending.delete(path))
    pending.set(path, ready)
  }
  return ready
}
