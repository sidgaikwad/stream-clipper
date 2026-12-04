// What to tell someone whose machine is missing a tool a render needs.
const INSTALL: Record<string, string> = {
  ffmpeg: "brew install ffmpeg",
  uv: "brew install uv",
  "whisper-cli": "brew install whisper-cpp",
}

// Runs a command to the end and answers its output, stopping it if the render is canceled. Throws with the tail of its errors when it fails.
export const run = async (
  command: string[],
  { signal, stdin }: { signal?: AbortSignal; stdin?: string } = {},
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
  return output
}
