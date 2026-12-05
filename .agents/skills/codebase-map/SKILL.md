---
name: codebase-map
description: "Orient in this repo: which file to edit for a change, how a change ripples across the stack, and how to search the code. Use at the start of a task in an unfamiliar area, or before a cross-cutting change."
source: https://github.com/nrjdalal/zerostarter
---

> [!CAUTION]
> Synced from https://github.com/nrjdalal/zerostarter. Customize this skill or remove this note to stop syncing.

# Codebase Map

One Bun + Turborepo monorepo: two deployable apps over shared packages. Imports use `@api/hono`, `@packages/*`, and the `@/` alias, never deep relative paths.

```
.generated/       # repo-root home for build-time generated assets (gitignored)
api/hono/         # backend (Hono): routers, middlewares, the AppType export
web/next/         # frontend (Next.js App Router): app/, components/, lib/, content/
packages/auth/    # Better Auth instance
packages/clipper/ # stream clipper engine: Twitch/Kick/YouTube live + VOD, chat and audio spike detection, cutter, AI review, Shorts templates, viral clip downloads; `bun run clip <source...>`, `bun run short <template> <clip...>`, `bun run viral <channel...>`
packages/db/      # Drizzle schema + client
packages/env/     # type-safe env, one validated entry per consumer
packages/config/  # TS base, tsdown factory, and site.ts (brand identity)
packages/scripts/ # every build, CI and repo script, in bun TypeScript (codegen, sync-config, deps-manager, skills-manager, clean); never bundled
packages/cli/     # the zerostarter scaffolding CLI (canonical repo only; init strips it)
tests/            # the whole suite, mirroring each subject's path; *.e2e.test.ts drive a running stack
```

Read `AGENTS.md` first for the rules; `curl "$(bunx portless get stream-clipper)/llms-full.txt"` dumps the whole codebase as one context file.

## Where to edit for X

| Goal | Edit here | Then |
| --- | --- | --- |
| Add/change an API route | `api/hono/src/routers/<name>.ts` → export from `routers/index.ts` → mount in `src/index.ts` `.route()` chain | `api-endpoint` skill |
| Change the database schema | `packages/db/src/schema/<name>.ts` → export from `schema/index.ts`; `auth.ts` is generated, see the row below | `db-migration` skill |
| Add/change a page | `web/next/src/app/`, route groups: `(marketing)` public, `(protected)` dashboard, `(console)` member and above, `(content)` docs+blog, `(llms.txt)` the plain-text mirrors | - |
| Add/customize a UI component | `web/next/src/components/`: `ui/` is generated shadcn, don't hand-edit | `design`, `shadcn-sync` skills |
| Call the API from the web app | `web/next/src/lib/api/client.ts` (`apiClient`, `unwrap`) | - |
| Rebrand (name, description, socials) | `packages/config/src/site.ts`, one file | - |
| Add or read an env var | `packages/env/src/{api-hono,auth,db,web-next}.ts`; read via `@packages/env/*`, never `process.env`. The root `.env` is loaded by `src/load-dotenv.ts`, which the server targets import and neither `web-next` nor the package index does; a new server target imports `@/load-dotenv` first. The exception is a variable the hosting platform injects rather than you configuring (`PORT`, `VERCEL`, `VERCEL_ENV`, `VERCEL_GIT_COMMIT_*`): those are read from `process.env` at the point of use and belong in neither the schema nor `.env.example` | - |
| Configure auth (providers, cookies, hooks) | `packages/auth/src/index.ts` | - |
| Add or change an auth plugin, or a column on `user`/`session` | `packages/auth/src/schema.ts` (`additionalFields` for a column) → `bun run auth:schema` regenerates `packages/db/src/schema/auth.ts` | `db-migration` skill |
| Add a data table | colocate `data-columns.tsx` + `data-table.tsx` in the page's `components/` folder, composing `web/next/src/components/data-table.tsx` (reference: `(console)/console/(access)/users/`) | `design` skill |
| Add a test | `tests/<path of the file under test>.test.ts`; run the suite with `bun run test`. An end-to-end test is `tests/<path of the router or page it drives>.e2e.test.ts` on the `tests/stack.ts` helper, run against a stack with `bun run test:e2e` | `docker-test` skill |
| Change how clips are detected, cut, or rated | `packages/clipper/src/{detector,loudness,cutter,ai}.ts` (chat spikes, audio spikes, cutting, rating); `chatDeviation` in `detector.ts` is the one measure the live detector and the VOD scan both judge chat by, `isChatSpike` holds the floors under it (`MIN_BASELINE` among them), and `defaultDetectorOptions` and `vodDetectorOptions` hold its thresholds; `SpikeDetector` learns a chat from its first message and `watch.ts` restarts it when a recording starts; `pickSegments` in `cutter.ts` cuts only from the unbroken stretch of recording that holds the moment, and `cutClip` writes nothing when there is none; live streams run through `watch.ts`, VODs through `vod.ts`, both save via `output.ts`; flags live in `cli.ts` | - |
| List, import, delete, or stream saved clips | `api/hono/src/routers/clips.ts` (mounted at `/v1/clips`), pure helpers in `api/hono/src/lib/clips.ts` (`clipFolder` guards what a delete may remove), the delete itself in `deleteClips` in `api/hono/src/lib/clip-cleanup.ts`; the disk scan is `packages/clipper/src/library.ts`, the tables are `packages/db/src/schema/clipper.ts`, and `CLIPS_DIR` says where the files are | `api-endpoint` skill |
| Add, pause, or remove a tracked streamer | `api/hono/src/routers/channels.ts` (mounted at `/v1/channels`); input parsing is `api/hono/src/lib/channels.ts` over the clipper's `parseSource`, the table is `channel` in `packages/db/src/schema/clipper.ts` | `api-endpoint` skill |
| Change what the server records, or when | `api/hono/src/lib/recorder.ts` (starts and stops one `watch()` per enabled stream, stores each clip), pure planning and status in `api/hono/src/lib/recording.ts`; on only with `RECORDER_ENABLED` and `CLIPS_DIR` | - |
| Change the AI edit planner (which clips to combine into Shorts and how to edit them) | `api/hono/src/lib/edit-plan.ts` (the kinds, `TEMPLATE_GUIDE` describing every template to Claude, the prompt and schema, `finishPlan` holding the answer to what renders, and `basicPlan` without AI), the reading, Claude call and saved plan in `api/hono/src/lib/edit-planner.ts`, served by `api/hono/src/routers/plans.ts` (mounted at `/v1/plans`); a new Shorts template needs its line in `TEMPLATE_GUIDE` | `api-endpoint` skill |
| Change how a clip is transcribed | `api/hono/src/lib/transcript-runner.ts` (the background queue: one clip at a time through Whisper in `@packages/clipper/shorts`, `transcriptsFor` reads what is done and queues the rest; fed by `onClip` in `recorder.ts` and `vod-runner.ts`), the pure file shape and queue rules in `api/hono/src/lib/transcripts.ts`; the words land in `transcript.json` beside the clip's `meta.json` | - |
| Change how long clips are kept, or how much live stream stays on disk | the hourly sweep in `api/hono/src/lib/clip-cleanup.ts` (`CLIPS_RETENTION_DAYS`, keeps a clip behind a Short until that Short has been posted that long, from the upload records in `youtube-runner.ts` and `instagram-runner.ts`), pure `retentionCutoff`, `heldClipIds` and `expiredClips` in `api/hono/src/lib/clips.ts`; the live buffer is `BUFFER_MS` in `packages/clipper/src/watch.ts` | - |
| Change how a past stream is queued or processed | `api/hono/src/routers/vods.ts` (mounted at `/v1/vods`), the in-memory queue in `api/hono/src/lib/vod-runner.ts`, pure helpers in `api/hono/src/lib/vods.ts`; the work itself is `processVod` in `packages/clipper/src/vod.ts`, and `api/hono/src/lib/shutdown.ts` stops child processes on exit | `api-endpoint` skill |
| Change how a Short is queued, rendered, or served | `api/hono/src/routers/shorts.ts` (mounted at `/v1/shorts`), the queue in `api/hono/src/lib/short-runner.ts` (loads `@packages/clipper/shorts` by name at run time, hands it the edits and the `models/` folder), thumbnails made from a Short's first clip, chosen and recorded in its JSON in `api/hono/src/lib/short-thumbnails.ts`, request checks in `api/hono/src/lib/shorts.ts`; `api/hono/src/lib/stream.ts` answers every video route | `api-endpoint` skill |
| Change how a channel is connected or a Short is uploaded to YouTube | `api/hono/src/routers/youtube.ts` (`/v1/youtube` behind auth, and the public `/youtube/callback`), the upload queue in `api/hono/src/lib/youtube-runner.ts` (it sends the Short's chosen thumbnail once YouTube has processed the video), the Google calls in `api/hono/src/lib/youtube.ts` (including `processingOf`, `setThumbnail` and `sendThumbnailWhenProcessed`; swap `google.fetch` in a test); the table is `packages/db/src/schema/youtube.ts`, the client is `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` | `api-endpoint` skill |
| Change the suggested title, description, or tags for publishing | `api/hono/src/lib/publish-copy.ts` (the Claude prompt, the no-AI version, credits and limits), served by `POST /v1/shorts/:id/suggestion` in `api/hono/src/routers/shorts.ts`; the clips' notes and chat are read by `copyClips` in `api/hono/src/lib/short-copy.ts`, which gives a viral copy its breakdown instead, and every prompt that describes a clip writes it with `clipNotes`, asks for an answer with `NO_META_RULE` and throws away a non-answer with `isNonAnswer`, all in `publish-copy.ts`; the Claude call is `askClaude` in `packages/clipper/src/ai.ts`, with `thinking: false` for every answer a person waits on in the dashboard | - |
| Change the Hyped clips page | `web/next/src/components/dashboard/hyped-clips.tsx` at `/dashboard/hyped`, listing `GET /v1/shorts?hyped=true` through `ShortList` in `web/next/src/components/dashboard/short-list.tsx` (search, order, selection and delete for both Shorts lists; the order choices and delete warning are in `web/next/src/lib/shorts.ts`, list search and sort are `filterShorts` and `sortShorts` in `api/hono/src/lib/shorts.ts`); the sidebar link is `navItems` in `web/next/src/components/dashboard/sidebar.tsx` | `design`, `ui-verify` skills |
| Change the Viral clips page | `web/next/src/components/dashboard/viral-clips.tsx` at `/dashboard/viral` (the fetch and stop buttons and the progress, search, the streamer box that narrows the grid and the fetch to one streamer, suggesting the ones tracked, views floor, sort, the grid, selection, each clip's story, and Edit in Shorts, which adds the clip to your clips and opens the editor at `clipEditorHref` from `web/next/src/lib/edit-plans.ts`), range labels, views floor and sort choices, story parts, view counts, streamer labels and the fetch line in `web/next/src/lib/viral.ts`; the selection bar every clip grid shares is `web/next/src/components/dashboard/selection.tsx` (deletes go out in batches through `web/next/src/lib/selection.ts`) and the search box is `web/next/src/components/dashboard/search-input.tsx`; the sidebar link is `navItems` in `web/next/src/components/dashboard/sidebar.tsx` | `design`, `ui-verify` skills |
| Change when the recorder makes a Short on its own from a hyped clip | the rules (strength bar, silent-chat and first-minutes checks, daily cap, title) in `api/hono/src/lib/hyped.ts`; the job it queues in `api/hono/src/lib/hyped-shorts.ts`, called from `onClip` in `api/hono/src/lib/recorder.ts`; listed by `GET /v1/shorts?hyped=true` | - |
| Change the hook text written for a Short | `api/hono/src/lib/hook-text.ts` (the Claude prompt, the word limits, the viral story hooks it learns from, the no-AI line), written by `writeHookText` in `api/hono/src/lib/hook-writer.ts`, served by `POST /v1/shorts/hook-text` and called by the render queue when the text was left empty; drawn by `hookOverlay` in `packages/clipper/src/shorts/layout.ts` and timed by `finishArgs` in `graph.ts` | - |
| Change the voiceover lines written for a Short | `api/hono/src/lib/voiceover.ts` (the Claude prompt, the word limits, a line per clip of a countdown, a story or a versus via `voicedClips`, what a voice can read, the no-AI lines), with when each line is heard in `voiceTimes` (and `versusLines` for a versus) in `packages/clipper/src/shorts/render.ts`, written by `writeVoiceover` in `api/hono/src/lib/short-copy.ts`, served by `POST /v1/shorts/voiceover` and called by the render queue when the lines were left empty | - |
| Change how an Instagram account is connected or a Reel is posted | `api/hono/src/routers/instagram.ts` (`/v1/instagram` behind auth, and the public `/instagram/callback`), the connect flow and post queue in `api/hono/src/lib/instagram-runner.ts` (with the one-off cover links Instagram fetches, served by the public `/instagram/cover/:token`), the Meta calls in `api/hono/src/lib/instagram.ts` (`cover_url`, and `isPublicUrl` for whether this server can be reached; swap `meta.fetch` in a test); OAuth state and the return address shared with YouTube are `api/hono/src/lib/connect.ts`; the table is `packages/db/src/schema/instagram.ts`, the app is `META_APP_ID` and `META_APP_SECRET` | `api-endpoint` skill |
| Run the dashboard on fixed ports, without portless | `bun run dashboard` (`packages/scripts/src/dashboard.ts`): API and web on the ports the `.env` URLs name | `dev` skill for the proxied stack |
| Change the clips dashboard | `web/next/src/components/dashboard/clip-library.tsx` (the grid at `/dashboard`: search, platform, order, selection and delete), display helpers, the order choices and the delete warning in `web/next/src/lib/clips.ts`; the selection bar and search box are shared with the other clip grids (`selection.tsx`, `search-input.tsx` beside it) | `design`, `ui-verify` skills |
| Change the streamers page or the dashboard sidebar links | `web/next/src/components/dashboard/streamer-list.tsx` (the list at `/dashboard/streamers`), status copy, ordering, and the suggested streamers (`SUGGESTED_STREAMERS`) in `web/next/src/lib/streamers.ts`; the links are `DashboardNav` in `web/next/src/components/dashboard/sidebar.tsx` | `design`, `ui-verify` skills |
| Change the past streams page | `web/next/src/components/dashboard/vod-jobs.tsx` (the form and job list at `/dashboard/vods`), time parsing and job copy in `web/next/src/lib/vods.ts` | `design`, `ui-verify` skills |
| Change the Suggestions page | `web/next/src/components/dashboard/edit-suggestions.tsx` at `/dashboard/suggestions` (the Suggest button and one card per suggestion), kind labels, the plan line, the editor link and `draftFrom` (what a suggestion fills the editor with) in `web/next/src/lib/edit-plans.ts`; the editor reads `?suggestion=<id>` (or `?clip=<id>` with an optional `&captions=1` when a viral breakdown heard speech, and `&hook=`, `&setup=`, `&payoff=` and `&title=` from it, started from `clipDraft`, which takes hook text only from a quote `spokenHook` in `web/next/src/lib/viral.ts` finds fits, and voiceover lines from `voiceLine` there) in `web/next/src/app/(protected)/dashboard/shorts/page.tsx` and starts `short-editor.tsx` from that draft; the sidebar link is `navItems` in `web/next/src/components/dashboard/sidebar.tsx` | `design`, `ui-verify` skills |
| Change the Shorts editor | `web/next/src/components/dashboard/short-editor.tsx` (template picker, clip entries, text, a one-clip Short's length, the edits and voiceover lines, render, at `/dashboard/shorts`), the facecam box picker in `web/next/src/components/dashboard/facecam-picker.tsx`, the list of finished Shorts with their post buttons in `web/next/src/components/dashboard/short-list.tsx` (shared with Hyped clips), the thumbnail picker under each in `web/next/src/components/dashboard/short-thumbnails.tsx`, template list, draft checks, voices and edit names in `web/next/src/lib/shorts.ts`; the YouTube channels, upload dialog and upload lines are `web/next/src/components/dashboard/youtube-upload.tsx` with copy and checks in `web/next/src/lib/youtube.ts`, and the Instagram ones `web/next/src/components/dashboard/instagram-post.tsx` with `web/next/src/lib/instagram.ts` | `design`, `ui-verify` skills |
| Add or change a Shorts template | `packages/clipper/src/shorts/`: `layout.ts` (where things sit and the overlay drawn for each template), `text.ts` (text as outlines from the font in `packages/clipper/assets/`), `graph.ts` (the ffmpeg arguments), `render.ts` (one function per template, and the edits pass), `cli.ts` (`bun run short`). The edits: `cuts.ts` (finding the peak, planning jump cuts and zooms, and holding a one-clip Short to the length asked for with `planCutsToLength` and `planLength`), `cold-open.ts` (planning the teaser and rewind put in front of a single clip), `voice.ts` with `assets/kokoro.py` (the Kokoro voiceover through `uv`), `captions.ts` (Whisper words grouped into captions), `faces.ts` with `assets/faces.py` (YuNet face detection through `uv`, and the path a smart crop pans along), `models.ts` (the models and their one-time download), `run.ts` (running a tool, cancelable, and finding a file in `assets/`). Thumbnails: `thumbnail.ts` (frames around the peak, picking them by loudness and sharpness, finding a face by skin color, the contact sheet, and the `cover`, `framed` and `split` layouts drawn with sharp, `bun run short thumbnail`), `thumbnail-ai.ts` (Claude picks the frames and writes the words from the contact sheet and, for a Short whose first clip was added from Viral clips, that clip's breakdown, found by `viralStoryOfClip` in `api/hono/src/lib/viral-files.ts` and handed over by `makeShortThumbnails`; through `askClaude` in `packages/clipper/src/ai.ts` with the Read tool in the frames folder). Its own package entry, `@packages/clipper/shorts`, kept out of the index so the API bundle never pulls in sharp | - |
| Change the viral clips API or the story written for one | `api/hono/src/routers/viral.ts` (mounted at `/v1/viral`), the fetch queue (start, stop, the views floor, one streamer at a time with `trackPaused` adding one not tracked as paused), library (`viralLibrary`), story writing, and `addViralClip` (copying a clip into `CLIPS_DIR` with a clip row over it, its key and row from `viralClipKey` and `viralClipValues`) in `api/hono/src/lib/viral-runner.ts`; list search, the one-streamer filter (`sameChannel`) and sort are `filterViral` and `sortViral` in `api/hono/src/lib/viral.ts`, and a typed channel is read by `readChannel` in `api/hono/src/lib/channels.ts`, shared with the Streamers page (Whisper through `@packages/clipper/shorts`, then `askClaude`), the pure ids, prompt, and no-AI story in `api/hono/src/lib/viral.ts` | `api-endpoint` skill |
| Change how a streamer's viral clips are listed or downloaded | `packages/clipper/src/viral.ts` (the top clips per platform: Twitch through yt-dlp, Kick through its clips API, YouTube Shorts ranked by views; `saveViralClip` and `readViralLibrary` over `viral/<platform>/<channel>/<id>/`), the `bun run viral` CLI in `packages/clipper/src/viral-cli.ts` | - |
| Add or change a streaming platform | `packages/clipper/src/sources.ts` (input parsing, live URL), plus a chat reader beside `chat.ts` (Twitch IRC) and `youtube-chat.ts` (yt-dlp); platforms without a chat reader fall back to audio spikes | - |
| Add a build or tooling script | `packages/scripts/src/<name>.ts`, with its deps on that package | - |
| Change a `tsconfig.json`, or a package's type-check devDependencies or `check-types` | `packages/scripts/src/sync-config/template.json` for all, or the target's own patch beside it (`web-next.json`) → `bun run sync:config`; never the generated file | `add-package` skill |
| Gate by role | the ladder and every access decision live in `packages/auth/src/access.ts` (pure, unit-tested, imported as `@packages/auth/access`); `web/next/src/lib/auth/console.ts` gates the pages at member, `api/hono/src/middlewares/console.ts` requires admin for the whole console router via `requireConsoleRole` | - |
| Change the error/response shape | `api/hono/src/lib/error.ts` (the `{ error: { code, message } }` handler) | - |
| Change docs structure/sidebar | `web/next/docs.config.ts`, single source; `meta.json` is generated | - |

## Trace a feature across the stack

Types flow downhill, so a change ripples predictably:

```
packages/db/src/schema  →  api/hono/src/routers  →  api/hono/src/index.ts (AppType)  →  web/next/src/lib/api/client.ts  →  app / components
```

To add a field end to end: edit and migrate the schema, then select and return it in the router. Every `apiClient` call site is retyped automatically, and the compiler becomes your worklist of what still must change.

## Entry points (read these first)

- `api/hono/src/index.ts`, the `.route()` chain and `export type AppType`, the whole API shape in one file.
- `web/next/src/app/layout.tsx`, the web root.
- `packages/config/src/site.ts`, brand identity and injectable content.

## Fast find

```bash
rg -n "\.route\(" api/hono/src/index.ts               # every mounted router
rg -n "export const \w+Router" api/hono/src/routers   # every router definition
ls packages/db/src/schema                             # every schema file (tables)
rg -n "apiClient\." web/next/src                      # every API call site
rg -n "SOME_ENV_VAR" packages/env                     # where an env var is declared
ls .agents/skills                                     # every task skill available
```

## Then

Load the task skill (the table's right column); `dev` runs and restarts the stack, and concept docs live under `/docs`.
