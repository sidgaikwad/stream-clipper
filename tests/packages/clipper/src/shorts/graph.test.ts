import { describe, expect, test } from "bun:test"

import {
  coldOpenArgs,
  concatList,
  coverArgs,
  editArgs,
  facecamArgs,
  finishArgs,
  followExpr,
  framedArgs,
  gameplayX,
  mixArgs,
  rankedArgs,
  smartArgs,
  splitArgs,
  versusArgs,
} from "../../../../../packages/clipper/src/shorts/graph"

const cut = {
  clip: "clip.mp4",
  durationMs: 8_000,
  output: "out.mp4",
  overlay: "overlay.png",
  startMs: 24_000,
}

describe("framedArgs", () => {
  test("seeks into the clip, places it at its row and lays the overlay on top", () => {
    const args = framedArgs({ ...cut, clipY: 340 })
    expect(args.slice(0, 8)).toEqual([
      "-ss",
      "24.00",
      "-t",
      "8.00",
      "-i",
      "clip.mp4",
      "-i",
      "overlay.png",
    ])
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("[bg][fg]overlay=0:340[framed]")
    expect(graph).toContain("[framed][1:v]overlay=0:0,setparams=")
    expect(args.at(-1)).toBe("out.mp4")
  })

  test("fits the clip into the box it is given, centered across the frame", () => {
    const args = framedArgs({ ...cut, clipHeight: 1920, clipWidth: 886, clipY: 0 })
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("scale=886:1920:force_original_aspect_ratio=decrease,pad=886:1920")
    expect(graph).toContain("overlay=97:0[framed]")
  })
})

describe("coverArgs", () => {
  test("fills the frame with the clip", () => {
    const graph = coverArgs(cut)[coverArgs(cut).indexOf("-filter_complex") + 1]!
    expect(graph).toContain(
      "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[cover]",
    )
  })
})

describe("segments joined into a countdown or a story", () => {
  test("are all tagged with the same color, whatever their clips were tagged with", () => {
    const tag = "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709[v]"
    const graphs = [
      framedArgs({ ...cut, clipY: 340 }),
      coverArgs(cut),
      rankedArgs({ ...cut, facecam: null }),
    ].map((args) => args[args.indexOf("-filter_complex") + 1]!)
    for (const graph of graphs) expect(graph.endsWith(tag)).toBe(true)
  })
})

describe("splitArgs", () => {
  test("loops the background, stacks the halves and takes sound from the clip only", () => {
    const args = splitArgs({ ...cut, background: "game.mp4" })
    expect(args.slice(0, 6)).toEqual(["-i", "clip.mp4", "-stream_loop", "-1", "-i", "game.mp4"])
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("[top][bottom]vstack=inputs=2")
    expect(args.filter((arg) => arg === "0:a")).toHaveLength(1)
    expect(args).not.toContain("1:a")
  })
})

describe("facecamArgs", () => {
  const facecam = { height: 0.3, width: 0.25, x: 0.72, y: 0.65 }

  test("cuts the camera out to fill the top band and stacks the gameplay under it", () => {
    const args = facecamArgs({ ...cut, facecam })
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("crop=w=iw*0.2500:h=ih*0.3000:x=iw*0.7200:y=ih*0.6500")
    expect(graph).toContain("crop=1080:720[top]")
    expect(graph).toContain("crop=w=1080:h=1200:")
    expect(graph).toContain("[top][bottom]vstack=inputs=2")
    expect(args).toContain("0:a")
  })

  test("moves the gameplay crop off a camera to one side, and leaves a middle one in", () => {
    expect(gameplayX(facecam)).toBe("max(0\\,min((iw-1080)/2\\,iw*0.7200-1080))")
    expect(gameplayX({ ...facecam, x: 0.03 })).toBe("min(iw-1080\\,max((iw-1080)/2\\,iw*0.2800))")
    expect(gameplayX({ ...facecam, x: 0.4 })).toBe("(iw-1080)/2")
    expect(gameplayX(facecam, 864)).toBe("max(0\\,min((iw-864)/2\\,iw*0.7200-864))")
  })
})

describe("rankedArgs", () => {
  const facecam = { height: 0.3, width: 0.25, x: 0.72, y: 0.65 }

  test("seeks into the clip and lays the panel over a blurred copy of it, the overlay on top", () => {
    const args = rankedArgs({ ...cut, facecam })
    expect(args.slice(0, 6)).toEqual(["-ss", "24.00", "-t", "8.00", "-i", "clip.mp4"])
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("gblur=sigma=9,scale=1080:1920")
    expect(graph).toContain("[bg][panel]overlay=108:320[framed]")
    expect(graph).toContain("[framed][1:v]overlay=0:0,setparams=")
    expect(args).toContain("0:a")
  })

  test("cuts the camera out over the gameplay, the gameplay cropped clear of the camera", () => {
    const args = rankedArgs({ ...cut, facecam })
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("crop=w=iw*0.2500:h=ih*0.3000:x=iw*0.7200:y=ih*0.6500")
    expect(graph).toContain("crop=864:640[top]")
    expect(graph).toContain(`crop=w=864:h=840:x=${gameplayX(facecam, 864)}`)
    expect(graph).toContain("[top][bottom]vstack=inputs=2[panel]")
  })

  test("fills the whole panel with the clip when no camera was marked", () => {
    const args = rankedArgs({ ...cut, facecam: null })
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("crop=864:1480[panel]")
    expect(graph).not.toContain("vstack")
  })
})

describe("followExpr", () => {
  test("is a constant when the crop never moves", () => {
    expect(followExpr([{ at: 0, x: 0.5 }], 500)).toBe("0.5000")
  })

  test("holds, eases across each pan, then holds again", () => {
    const expression = followExpr(
      [
        { at: 0, x: 0.1 },
        { at: 2_000, x: 0.9 },
      ],
      500,
    )
    expect(expression).toBe(
      "if(lt(t\\,2.000)\\,0.1000\\,if(lt(t\\,2.500)\\,0.1000+0.8000*((t-2.000)/0.500)*((t-2.000)/0.500)*(3-2*((t-2.000)/0.500))\\,0.9000))",
    )
  })
})

describe("smartArgs", () => {
  test("crops a 9:16 window at full height that pans by the expression, then fills the frame", () => {
    const args = smartArgs({
      ...cut,
      cropWidth: 0.32,
      moves: [{ at: 0, x: 0.25 }],
      panMs: 500,
    })
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("crop=w=trunc(ih*9/16/2)*2:h=ih:x=(iw-ow)*(0.2500):y=0,scale=1080:1920")
    expect(args.slice(0, 4)).toEqual(["-i", "clip.mp4", "-i", "overlay.png"])
  })

  test("fills the frame plainly when the clip is already as narrow", () => {
    const args = smartArgs({ ...cut, cropWidth: 1.1, moves: [{ at: 0, x: 0.5 }], panMs: 500 })
    expect(args[args.indexOf("-filter_complex") + 1]).toContain(
      "crop=1080:1920[cover]".replace("[cover]", ""),
    )
  })
})

describe("versusArgs", () => {
  const args = versusArgs({
    bottom: { clip: "b.mp4", startMs: 24_000 },
    durationMs: 12_000,
    output: "out.mp4",
    overlay: "overlay.png",
    top: { clip: "a.mp4", startMs: 18_000 },
  })

  test("starts each side at its own moment, for the same length", () => {
    expect(args.slice(0, 12)).toEqual([
      "-ss",
      "18.00",
      "-t",
      "12.00",
      "-i",
      "a.mp4",
      "-ss",
      "24.00",
      "-t",
      "12.00",
      "-i",
      "b.mp4",
    ])
  })

  test("stacks the halves and mixes both sides' sound", () => {
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("[top][bottom]vstack=inputs=2")
    expect(graph).toContain("[a0][a1]amix=inputs=2")
    expect(args).toContain("[a]")
    expect(args).not.toContain("0:a")
  })
})

describe("concatList", () => {
  test("quotes each file, escaping a quote inside a name", () => {
    expect(concatList(["/tmp/a.mp4", "/tmp/it's.mp4"])).toBe(
      "file '/tmp/a.mp4'\nfile '/tmp/it'\\''s.mp4'",
    )
  })
})

const graphOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1]!

describe("editArgs", () => {
  const args = editArgs({
    clip: "clip.mp4",
    cuts: [
      { endMs: 20_000, startMs: 18_000, zoom: 1 },
      { endMs: 27_500, startMs: 25_000, zoom: 1.3 },
    ],
    height: 720,
    output: "edited.mp4",
    width: 1280,
  })
  const graph = graphOf(args)

  test("trims each cut out of the clip and joins them in order", () => {
    expect(graph).toContain("[0:v]split=2[v0][v1]")
    expect(graph).toContain("[v0]trim=start=18.00:end=20.00,setpts=PTS-STARTPTS,setsar=1[cv0]")
    expect(graph).toContain("[cv0][ca0][cv1][ca1]concat=n=2:v=1:a=1[v][a]")
    expect(args.at(-1)).toBe("edited.mp4")
  })

  test("pushes in on a zoomed cut and scales it back to the clip's size", () => {
    expect(graph).toContain("crop=iw/1.3:ih/1.3,scale=1280:720")
  })

  test("fades the sound at every cut so it does not click", () => {
    expect(graph).toContain("afade=t=in:d=0.03,afade=t=out:st=2.470:d=0.03[ca1]")
  })
})

describe("mixArgs", () => {
  test("ducks the video's sound under a single line", () => {
    const args = mixArgs({
      input: "short.mp4",
      output: "mix.wav",
      voices: [{ delayMs: 300, file: "intro.wav" }],
    })
    const graph = graphOf(args)
    expect(args.slice(0, 4)).toEqual(["-i", "short.mp4", "-i", "intro.wav"])
    expect(graph).toContain("adelay=300:all=1[line0]")
    expect(graph).toContain("[line0]apad,asplit=2[voice][key]")
    expect(graph).toContain("[own][key]sidechaincompress")
    expect(graph).toContain("[ducked][voice]amix=inputs=2:duration=first")
  })

  test("lays two lines on one voice track before ducking under it", () => {
    const graph = graphOf(
      mixArgs({
        input: "short.mp4",
        output: "mix.wav",
        voices: [
          { delayMs: 300, file: "intro.wav" },
          { delayMs: 14_000, file: "outro.wav" },
        ],
      }),
    )
    expect(graph).toContain("adelay=14000:all=1[line1]")
    expect(graph).toContain("[line0][line1]amix=inputs=2:duration=longest:normalize=0,apad")
  })
})

describe("finishArgs", () => {
  test("copies the picture when only the sound changes", () => {
    const args = finishArgs({
      audio: "mix.wav",
      captionTop: 980,
      durationMs: 17_000,
      output: "out.mp4",
      video: "short.mp4",
    })
    expect(args).not.toContain("-filter_complex")
    expect(args.join(" ")).toContain("-map 0:v -c:v copy -map 1:a -c:a aac")
  })

  test("lays the captions over the frame at their height", () => {
    const args = finishArgs({
      audio: "mix.wav",
      captions: "captions.txt",
      captionTop: 980,
      durationMs: 17_000,
      output: "out.mp4",
      video: "short.mp4",
    })
    expect(args.join(" ")).toContain("-f concat -safe 0 -i captions.txt")
    expect(graphOf(args)).toBe("[0:v][2:v]overlay=0:980:eof_action=pass[v]")
  })

  test("keeps the video's own sound when there is no voiceover", () => {
    const args = finishArgs({
      captions: "captions.txt",
      captionTop: 640,
      durationMs: 17_000,
      output: "out.mp4",
      video: "short.mp4",
    })
    expect(graphOf(args)).toBe("[0:v][1:v]overlay=0:640:eof_action=pass[v]")
    expect(args.join(" ")).toContain("-map 0:a -c:a copy")
  })
})

describe("finishArgs with a hook", () => {
  test("lays the hook over the first seconds and fades it out", () => {
    const args = finishArgs({
      captionTop: 1340,
      durationMs: 17_000,
      hook: { file: "hook.png", top: 760 },
      output: "out.mp4",
      video: "short.mp4",
    })
    expect(args.join(" ")).toContain("-loop 1 -framerate 30 -t 2.20 -i hook.png")
    expect(graphOf(args)).toBe(
      "[1:v]format=rgba,fade=t=out:st=1.90:d=0.30:alpha=1[hook];[0:v][hook]overlay=0:760:eof_action=pass[v]",
    )
    expect(args).toContain("libx264")
    expect(args.join(" ")).toContain("-map 0:a -c:a copy")
  })

  test("puts the hook over the captions, after the soundtrack and the caption list", () => {
    const args = finishArgs({
      audio: "mix.wav",
      captions: "captions.txt",
      captionTop: 1340,
      durationMs: 17_000,
      hook: { file: "hook.png", top: 760 },
      output: "out.mp4",
      video: "short.mp4",
    })
    expect(graphOf(args)).toBe(
      "[0:v][2:v]overlay=0:1340:eof_action=pass[captioned];[3:v]format=rgba,fade=t=out:st=1.90:d=0.30:alpha=1[hook];[captioned][hook]overlay=0:760:eof_action=pass[v]",
    )
  })
})

describe("coldOpenArgs", () => {
  const args = coldOpenArgs({
    clip: "edited.mp4",
    output: "opened.mp4",
    plan: {
      flashMs: 250,
      rewind: { every: 11, lengthMs: 600, soundMs: 1_500 },
      teaser: { endMs: 6_500, startMs: 4_700 },
    },
  })
  const graph = graphOf(args)

  test("reads the clip once per part: the teaser, the stretch to rewind, and the whole", () => {
    expect(args.slice(0, 12)).toEqual([
      "-ss",
      "4.70",
      "-t",
      "1.80",
      "-i",
      "edited.mp4",
      "-t",
      "6.50",
      "-i",
      "edited.mp4",
      "-i",
      "edited.mp4",
    ])
  })

  test("plays sampled frames backwards over the sound before them, reversed and sped up", () => {
    expect(graph).toContain("select='not(mod(n\\,11))',reverse")
    expect(graph).toContain("atrim=start=5.00")
    expect(graph).toContain("areverse,asetrate=120000,aresample=48000")
    expect(graph).toContain("atrim=duration=0.600[rewindA]")
  })

  test("brings the build-up in from a white flash and joins the three parts in order", () => {
    expect(graph).toContain("fade=t=in:st=0:d=0.25:color=white")
    expect(graph).toContain(
      "[teaser][teaserA][rewind][rewindA][body][bodyA]concat=n=3:v=1:a=1[v][a]",
    )
    expect(args.at(-1)).toBe("opened.mp4")
  })
})
