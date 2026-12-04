import { dirname, join, resolve } from "node:path"
import { parseArgs } from "node:util"

import type { ClipMeta } from "@/output"
import { stamp } from "@/output"
import { renderFull, renderSplit, renderTop } from "@/shorts/render"

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    background: { type: "string" },
    labels: { type: "string" },
    out: { type: "string" },
    seconds: { type: "string" },
    start: { type: "string" },
    subtitle: { type: "string" },
    title: { type: "string" },
  },
})

const usage = `Usage: bun run short <template> <clip...> [options]

Templates (every Short is 1080x1920):
  top     a countdown: give the clips first place first, it plays them from last place up to first,
          with the list on the right, under the clip, filling in as it goes
  float   the same countdown with the clip filling the frame and the list floating over it in white
  full    one clip played whole, with a title above it
  split   one clip on the top half over background footage (gameplay) on the bottom half

Options:
  --title <text>        the title drawn on the Short (default: built from the clips)
  --labels <a,b,c>      top and float: the name on each list row, first place first (default: each clip's streamer)
  --seconds <n>         top and float: seconds shown per clip (default: 8)
  --start <n>           top and float: seconds into each clip to start from (default: 24)
  --subtitle <text>     full only: a tag under the clip (default: the clip's streamer)
  --background <file>   split only: the footage for the bottom half; it loops and plays silent
  --out <file>          where to save (default: ./shorts/<template>-<time>.mp4)`

const fail = (message: string): never => {
  console.log(`${message}\n\n${usage}`)
  process.exit(1)
}

const cwd = process.env.INIT_CWD ?? process.cwd()
const [template, ...inputs] = positionals
const clips = inputs.map((input) => resolve(cwd, input))
if (!template || !["float", "full", "split", "top"].includes(template)) fail("pick a template")
if (!clips.length) fail("no clip given")

// The streamer a clip came from, read from the meta.json the clipper saves beside it.
const streamerOf = async (clip: string) => {
  const meta = Bun.file(join(dirname(clip), "meta.json"))
  if (!(await meta.exists())) return "clip"
  return ((await meta.json()) as ClipMeta).channel.replace(/^@/, "")
}

const output = resolve(cwd, values.out ?? join("shorts", `${template}-${stamp(Date.now())}.mp4`))
const log = (message: string) => console.log(`[short] ${message}`)

if (template === "top" || template === "float") {
  const named = values.labels ? values.labels.split(",").map((label) => label.trim()) : []
  const entries = await Promise.all(
    clips.map(async (file, index) => ({
      file,
      label: named[index] ? named[index] : await streamerOf(file),
      startMs: values.start === undefined ? undefined : Number(values.start) * 1000,
    })),
  )
  await renderTop({
    entries,
    log,
    output,
    secondsPerEntry: values.seconds === undefined ? undefined : Number(values.seconds),
    style: template === "float" ? "floating" : "below",
    title: values.title ?? `Top ${entries.length} moments`,
  })
} else if (template === "full") {
  const streamer = await streamerOf(clips[0]!)
  await renderFull({
    clip: clips[0]!,
    output,
    subtitle: values.subtitle ?? streamer,
    title: values.title ?? `${streamer} goes off`,
  })
} else {
  if (!values.background) fail("split needs --background <file>")
  await renderSplit({
    background: resolve(cwd, values.background!),
    clip: clips[0]!,
    output,
    title: values.title,
  })
}

log(`saved ${output}`)
