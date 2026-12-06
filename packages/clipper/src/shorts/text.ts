import { create, type Font } from "fontkit"

// The clipper's own copy of the app's font, then one per script it cannot draw, from fontsource and Google's Noto Sans (Japanese and Korean cut down to the characters in everyday use). ffmpeg here has no text filter and the image library has no fonts, so text is drawn as outlines read straight from these files. Two places to look, because this module sits two folders under the package from source and one under it once built.
const FONT_NAMES = [
  "dm-sans-latin-wght-normal.woff2",
  "dm-sans-latin-ext-wght-normal.woff2",
  "noto-sans-cyrillic-wght-normal.woff2",
  "noto-sans-arabic-arabic-wght-normal.woff2",
  "noto-sans-devanagari-devanagari-wght-normal.woff2",
  "noto-sans-jp-subset-wght-normal.woff2",
  "noto-sans-kr-subset-wght-normal.woff2",
]

const readFont = async (name: string) => {
  for (const folder of ["../../assets", "../assets"]) {
    const file = Bun.file(new URL(`${folder}/${name}`, import.meta.url))
    if (await file.exists()) return file.bytes()
  }
  throw new Error(`the Shorts font ${name} is missing from packages/clipper/assets`)
}

// wawoff2 ships no types, and loading it by name keeps a bundler from following it, like sharp in render.ts.
const unpack = async (woff2: Uint8Array) => {
  const name = "wawoff2"
  const module = (await import(name)) as {
    default: { decompress(input: Uint8Array): Promise<Uint8Array> }
  }
  return module.default.decompress(woff2)
}

// The Shorts font, carrying the fonts for other scripts that text falls back to letter by letter.
export type ShortsFont = Font & { fallbacks?: Font[] }

const fonts = new Map<number, Promise<ShortsFont>>()

// One font at the weight asked for, held to the weights it has. fontkit cannot vary a WOFF2 font in place, so the file is unpacked to TrueType first.
const fontAt = async (name: string, weight: number) => {
  const font = create(Buffer.from(await unpack(await readFont(name)))) as Font
  const axis = (font.variationAxes as Record<string, { max: number; min: number }> | undefined)
    ?.wght
  return axis ? font.getVariation({ wght: Math.min(axis.max, Math.max(axis.min, weight)) }) : font
}

export const loadFont = (weight = 900): Promise<ShortsFont> => {
  let font = fonts.get(weight)
  if (!font) {
    font = (async () => {
      // One after another: wawoff2 answers with a view into its own memory, which unpacking the next font can move out from under it.
      const loaded: Font[] = []
      for (const name of FONT_NAMES) loaded.push(await fontAt(name, weight))
      const [primary, ...fallbacks] = loaded
      return Object.assign(primary!, { fallbacks })
    })()
    fonts.set(weight, font)
  }
  return font
}

type Run = { font: Font; text: string }

// Spaces, punctuation, digits and marks stay in the run around them when its font has them, so a word is never split across two fonts.
const NEUTRAL = /[\s\p{P}\p{S}\p{N}\p{M}]/u

// The text cut into runs, each in the first font that has its letters: the Shorts font, then the others by script.
export const runsOf = (font: Font, text: string): Run[] => {
  const stack = [font, ...((font as ShortsFont).fallbacks ?? [])]
  const runs: Run[] = []
  for (const char of text) {
    const code = char.codePointAt(0)!
    const last = runs.at(-1)
    const chosen =
      last && NEUTRAL.test(char) && last.font.hasGlyphForCodePoint(code)
        ? last.font
        : (stack.find((candidate) => candidate.hasGlyphForCodePoint(code)) ?? font)
    if (last && last.font === chosen) last.text += char
    else runs.push({ font: chosen, text: char })
  }
  return runs
}

// Whether text reads right to left: its first letter is Arabic or Hebrew.
export const isRtl = (text: string) => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text)

// The runs in the order they sit on the line: reversed for text that reads right to left, each run keeping its own order, which fontkit lays out.
const placedRuns = (font: Font, text: string) => {
  const runs = runsOf(font, text)
  return isRtl(text) ? runs.toReversed() : runs
}

export const textWidth = (font: Font, text: string, size: number) =>
  runsOf(font, text).reduce(
    (width, run) => width + (run.font.layout(run.text).advanceWidth * size) / run.font.unitsPerEm,
    0,
  )

// One line of text as SVG paths, its left edge at x and its baseline at y, each run drawn in its own font.
export const textPath = (font: Font, text: string, size: number, x: number, y: number) => {
  let cursor = 0
  let svg = ""
  for (const run of placedRuns(font, text)) {
    const scale = size / run.font.unitsPerEm
    const laid = run.font.layout(run.text)
    let advance = 0
    for (const [index, glyph] of laid.glyphs.entries()) {
      const d = glyph.path.toSVG()
      const position = laid.positions[index]!
      if (d) {
        const left = (x + cursor + (advance + position.xOffset) * scale).toFixed(1)
        const top = (y - position.yOffset * scale).toFixed(1)
        svg += `<path transform="translate(${left} ${top}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})" d="${d}"/>`
      }
      advance += position.xAdvance
    }
    cursor += advance * scale
  }
  return { svg, width: cursor }
}

// The largest size, from `size` down to `minSize`, at which the text fits the width; past that the text is cut with an ellipsis.
export const fitText = (
  font: Font,
  text: string,
  size: number,
  maxWidth: number,
  minSize = size * 0.6,
) => {
  const width = textWidth(font, text, size)
  if (width <= maxWidth) return { size, text }
  // A hair under the exact ratio, so rounding cannot leave the shrunk text a fraction too wide and cut it for nothing.
  const fitted = Math.max(minSize, ((size * maxWidth) / width) * 0.995)
  if (textWidth(font, text, fitted) <= maxWidth) return { size: fitted, text }
  let cut = text
  while (cut.length > 1 && textWidth(font, `${cut.trimEnd()}…`, fitted) > maxWidth) {
    cut = cut.slice(0, -1)
  }
  return { size: fitted, text: `${cut.trimEnd()}…` }
}

// Breaks text into at most `maxLines` lines by words; the last line takes whatever is left and is cut to fit when drawn.
export const wrapText = (
  font: Font,
  text: string,
  size: number,
  maxWidth: number,
  maxLines: number,
) => {
  const lines: string[] = []
  let line = ""
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (!line || textWidth(font, next, size) <= maxWidth || lines.length === maxLines - 1) {
      line = next
    } else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines
}
