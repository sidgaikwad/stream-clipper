import { resolve } from "node:path"
import { parseArgs } from "node:util"

import { parseSource } from "@/sources"
import { listViralClips, saveViralClip, VIRAL_RANGES, type ViralRange } from "@/viral"

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    out: { default: "viral", type: "string" },
    range: { default: "7d", type: "string" },
    top: { default: "5", type: "string" },
  },
})

const usage = `Usage: bun run viral <channel...> [options]

Downloads each channel's most viewed clips, to study what made them take off.

Channels:
  xqc  or  twitch:xqc  or  https://twitch.tv/xqc     Twitch clips
  kick:xqc  or  https://kick.com/xqc                 Kick clips
  youtube:@Valkyrae                                  YouTube Shorts (the latest 30, ranked by views)

Options:
  --top <n>                    clips per channel (default: 5)
  --range 24h|7d|30d|all       how far back (default: 7d; YouTube ignores it)
  --out <dir>                  where they are saved (default: ./viral)`

const fail = (message: string): never => {
  console.log(`${message}\n\n${usage}`)
  process.exit(1)
}

if (!positionals.length) fail("Name at least one channel.")
const range = values.range as ViralRange
if (!VIRAL_RANGES.includes(range)) fail(`--range must be one of ${VIRAL_RANGES.join(", ")}.`)
const top = Number(values.top)
if (!Number.isInteger(top) || top < 1) fail("--top must be a whole number of at least 1.")
const out = resolve(values.out)

for (const input of positionals) {
  const source = parseSource(input)
  if (!source || source.kind !== "live") {
    console.log(`${input}: not a channel, skipped`)
    continue
  }
  const label = `${source.platform}:${source.channel}`
  try {
    const clips = await listViralClips(source, { limit: top, range })
    console.log(`${label}: ${clips.length} clips`)
    for (const clip of clips) {
      try {
        const saved = await saveViralClip(out, clip)
        console.log(`  ${saved ? "saved" : "had  "} ${clip.views} views  ${clip.title || clip.id}`)
      } catch (error) {
        console.log(`  failed ${clip.url}: ${error instanceof Error ? error.message : error}`)
      }
    }
  } catch (error) {
    console.log(`${label}: ${error instanceof Error ? error.message : error}`)
  }
}
console.log(`Saved under ${out}`)
