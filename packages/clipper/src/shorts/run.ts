// What to tell someone whose machine is missing a tool a render needs.
const INSTALL: Record<string, string> = {
  ffmpeg: "brew install ffmpeg",
  uv: "brew install uv",
  "whisper-cli": "brew install whisper-cpp",
}

// Runs a command to the end and answers its output (or, with read stderr, what it wrote there), stopping it if the render is canceled. Throws with the tail of its errors when it fails.
export const run = async (
  command: string[],
  {
    read = "stdout",
    signal,
    stdin,
  }: { read?: "stderr" | "stdout"; signal?: AbortSignal; stdin?: string } = {},
) => {
  signal?.throwIfAborted()
  const name = command[0]!
  const spawn = () =>
    Bun.spawn(command, {
      stderr: "pipe",
      stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
      stdout: "pipe",
    })
  let proc: ReturnType<typeof spawn>
  try {
    proc = spawn()
  } catch (error) {
    const hint = INSTALL[name]
    throw new Error(hint ? `${name} is not installed. Run: ${hint}` : String(error))
  }
  const kill = () => proc.kill()
  signal?.addEventListener("abort", kill, { once: true })
  const [output, errors] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  const code = await proc.exited
  signal?.removeEventListener("abort", kill)
  signal?.throwIfAborted()
  if (code !== 0) throw new Error(`${name} failed: ${errors.trim().slice(-600)}`)
  return read === "stderr" ? errors : output
}

// A file in the package's assets folder, two folders up from source and one from the build, like the font.
export const assetPath = async (name: string) => {
  for (const folder of ["../../assets", "../assets"]) {
    const url = new URL(`${folder}/${name}`, import.meta.url)
    if (await Bun.file(url).exists()) return Bun.fileURLToPath(url)
  }
  throw new Error(`${name} is missing from packages/clipper/assets`)
}
