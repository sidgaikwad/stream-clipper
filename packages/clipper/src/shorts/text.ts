import { create, type Font } from "fontkit"

// The clipper's own copy of the app's font. ffmpeg here has no text filter and the image library has no fonts, so text is drawn as outlines read straight from this file. Two places to look, because this module sits two folders under the package from source and one under it once built.
const FONT_NAME = "dm-sans-latin-wght-normal.woff2"
const FONT_FILES = ["../../assets", "../assets"].map(
  (folder) => new URL(`${folder}/${FONT_NAME}`, import.meta.url),
)

const readFont = async () => {
  for (const url of FONT_FILES) {
    const file = Bun.file(url)
    if (await file.exists()) return file.bytes()
  }
  throw new Error(`the Shorts font ${FONT_NAME} is missing from packages/clipper/assets`)
}

// wawoff2 ships no types, and loading it by name keeps a bundler from following it, like sharp in render.ts.
const unpack = async (woff2: Uint8Array) => {
  const name = "wawoff2"
  const module = (await import(name)) as {
    default: { decompress(input: Uint8Array): Promise<Uint8Array> }
  }
  return module.default.decompress(woff2)
}

const fonts = new Map<number, Promise<Font>>()

// fontkit cannot vary a WOFF2 font in place, so the file is unpacked to TrueType first.
export const loadFont = (weight = 900) => {
  let font = fonts.get(weight)
  if (!font) {
    font = (async () => {
      const ttf = Buffer.from(await unpack(await readFont()))
      return (create(ttf) as Font).getVariation({ wght: weight })
    })()
    fonts.set(weight, font)
  }
  return font
}

export const textWidth = (font: Font, text: string, size: number) =>
  (font.layout(text).advanceWidth * size) / font.unitsPerEm

// One line of text as SVG paths, its left edge at x and its baseline at y.
export const textPath = (font: Font, text: string, size: number, x: number, y: number) => {
  const scale = size / font.unitsPerEm
  const run = font.layout(text)
  let cursor = 0
  let svg = ""
  for (const [index, glyph] of run.glyphs.entries()) {
    const d = glyph.path.toSVG()
    if (d) {
      const left = (x + cursor * scale).toFixed(1)
      svg += `<path transform="translate(${left} ${y}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})" d="${d}"/>`
    }
    cursor += run.positions[index]!.xAdvance
  }
  return { svg, width: cursor * scale }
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
