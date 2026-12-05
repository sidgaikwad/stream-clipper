# Stream-clipper

Built on top of [ZeroStarter](https://zerostarter.dev).

## Development

```bash
bun run dev
```

This serves named `.localhost` dev URLs via portless (`bunx portless list` shows them); `PORTLESS=0 bun run dev` uses fixed ports instead (web `:3000`, api `:4000`).

To run the dashboard without the proxy, on ports of your choosing:

```bash
bun run dashboard
```

It starts the API and the web app on the ports that `HONO_APP_URL` and `NEXT_PUBLIC_APP_URL` name in `.env` (for example `http://localhost:4310` and `http://localhost:3310`, with `HONO_TRUSTED_ORIGINS` and `NEXT_PUBLIC_API_URL` set to match), so it can run beside another project that already holds 3000 and 4000. It needs `POSTGRES_URL` (`bunx pglaunch -k`, then `bun run db:migrate`) and, to sign in without OAuth, `AGENT_SIGNIN_ENABLED=true`.

## Clipper

Finds hype moments in Twitch, Kick, and YouTube streams and saves each one as a clip, rated and titled by AI. It works on live streams and on past broadcasts (VODs).

Needs `ffmpeg`, `streamlink`, and `yt-dlp` (`brew install ffmpeg streamlink yt-dlp`), plus a logged-in `claude` CLI for AI ratings.

```bash
bun run clip xqc kick:xqc youtube:@IShowSpeed
bun run clip "https://www.youtube.com/watch?v=..." --section 1:00:00-1:30:00
```

| Source                               | How moments are found                    |
| ------------------------------------ | ---------------------------------------- |
| Twitch live (`xqc`, `twitch:xqc`)    | chat spikes                              |
| Kick live (`kick:xqc`)               | audio spikes (no chat reader yet)        |
| YouTube live (`youtube:@handle`)     | chat spikes                              |
| YouTube VOD (`watch?v=` link)        | chat replay spikes, topped up from audio |
| Twitch or Kick VOD (`/videos/` link) | audio spikes                             |

A chat spike is judged against that chat's own normal: its usual pace over the last five minutes, and how much it usually swings. A 10 second window counts when it stands at least `--threshold` standard deviations above that (default 4 live, 3 for a VOD, where moments are ranked and the best are kept), so the same setting fits a chat of 2 messages a window and one of 200. Lower it to find more moments. Three floors sit under it: `--multiplier` (at least 1.2 times the normal pace), `--min-messages` (at least 5 messages), and a normal pace of at least 1 message a window, since a chat that sat silent and then gets busy, as when a stream starts, would otherwise score huge for nothing. A VOD whose chat names fewer moments than `--max-clips` is topped up with its loudest moments.

A live channel is watched from before it goes live, but a spike only becomes a clip while the stream is being recorded: chat that spikes while the channel is offline is logged and skipped. Each time a recording starts, the chat's normal is learned afresh, from its first message on and through the `--warmup` (2 minutes live), so the jump in chat as a stream begins, or as a late chat reader connects, is not taken for a moment. A spike whose moment the recording does not hold, because it had stopped or not yet caught up, is skipped rather than cut into an empty clip. Several live channels can run at once. While a stream records, only its last 3 minutes stay on disk (in a `.segments` folder, about 100 MB at 720p60), enough to cut any clip from. A VOD is downloaded at up to 720p, scanned, and cut into its best `--max-clips` moments (default 10); the download is deleted afterwards unless you pass `--keep`.

Clips land in `clips/<platform>-<channel>/<time>/` (VODs: `clips/<platform>-vod-<id>/<hh-mm-ss>/`) as `clip.mp4` plus `meta.json` (chat during the clip, the spike, AI score, title), and, once the API has transcribed it, `transcript.json` (see [Transcripts](#transcripts)). AI rating needs chat, so audio-only clips are saved unrated. Run `bun run clip` with no source to see every option, such as `--ai ollama`, `--ai none`, `--threshold`, or `--audio-threshold` to make detection more or less sensitive.

### Viral clips

`bun run viral <channel...>` downloads the clips that took off for each streamer, so you can study what made them work (the hook, the build-up, the payoff) and shape your own Shorts the same way:

```bash
bun run viral pokimane kick:amouranth youtube:@Valkyrae --top 5 --range 7d
```

Twitch and Kick give their most viewed clips over `--range` (`24h`, `7d`, `30d` or `all`, default `7d`). YouTube has no clips page, so a YouTube channel gives its most viewed Shorts out of its latest 30, and the range does not apply. `--top` is how many per channel (default 5). Each lands in `viral/<platform>/<channel>/<id>/` as `clip.mp4` (up to 720p) plus `viral.json` (title, views, link, length, date). A clip already saved is skipped, so running it again only fetches what is new. The dashboard does the same for every tracked streamer from its Viral clips page. These are other people's videos: keep them for study, and do not repost them.

### Shorts templates

`bun run short <template> <clip...>` turns clips into a vertical 1080x1920 Short, ready for YouTube Shorts, TikTok or Reels:

| Template  | What it makes                                                                                                                                                                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `top`     | A countdown. Give the clips first place first; it plays them from last place up to first, each for 8 seconds, with a pinned title, the place as a big number, and a list under the clip that fills in as it goes                                                                                                                                 |
| `float`   | The same countdown with the clip filling the frame and the list floating low on the left in white outlined text, on screen the whole time                                                                                                                                                                                                        |
| `story`   | 2 to 4 clips from one stream played back to back in the order given (the setup, the build-up, the payoff), each filling the frame, joined with hard cuts. A title sits on top with a bar for each part under it, lit up to the one playing                                                                                                       |
| `versus`  | Two streamers reacting to the same moment, one over the other, each filling its half. Each side starts 2 seconds before its own moment (or at `--start`), so both moments land together, and runs `--seconds` (default 12) with both sounds mixed. Each side's name sits against the seam around a VS badge, and an optional title on top        |
| `full`    | One clip played whole (a rant, a reaction), with a title above it and the streamer's name under it                                                                                                                                                                                                                                               |
| `smart`   | One clip filling the frame, its 9:16 crop following the streamer's face instead of staying in the middle: still while the face stays near its middle, then a short eased pan. A face shorter than a tenth of the frame (a facecam in a corner) is left alone, so it suits just chatting and IRL; use `facecam` for gameplay. A title sits on top |
| `split`   | One clip on the top half over background footage on the bottom half (the gameplay format). The footage loops and plays silent                                                                                                                                                                                                                    |
| `facecam` | One clip as a stack: the streamer's camera, cut out with `--facecam x,y,w,h` (fractions of the frame from its top left corner), fills the top 720 pixels and the gameplay fills the rest, moved aside so a camera to one side is not shown twice. An optional title sits on the seam                                                             |

```bash
bun run short float clips/a/clip.mp4 clips/b/clip.mp4 clips/c/clip.mp4 --title "Top 3 moments this week"
bun run short story clips/a/clip.mp4 clips/b/clip.mp4 clips/c/clip.mp4 --title "He thought he had it" --start 20
bun run short split clips/a/clip.mp4 --background backgrounds/gameplay.mp4 --title "He did not see that coming"
bun run short versus clips/a/clip.mp4 clips/b/clip.mp4 --title "Who took it worse?"
bun run short smart clips/a/clip.mp4 --title "She saw it coming"
bun run short facecam clips/a/clip.mp4 --facecam 0.72,0.65,0.26,0.32 --title "He did not see that coming"
```

Shorts are saved under `shorts/`. List names default to each clip's streamer (from its `meta.json`); `--labels`, `--title`, `--seconds`, `--start` and `--subtitle` change the rest (a countdown place starts 2 seconds before its clip's moment unless `--start` says otherwise), and `bun run short` with no arguments lists every option. Bring your own background footage for `split` and put it under `backgrounds/`: use gameplay you recorded or have the right to use.

#### Edits

Three edits make a Short less plain. Each is off unless asked for, and they work on every template unless noted:

| Edit      | Flag                                                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast cuts | `--cuts`                                               | Not on a countdown or a `versus`, whose two sides would fall out of step. On `story`, each part keeps its own stretch: the dead air is dropped from it as jump cuts with the framing changing as it goes, and only the last part punches in on its loudest second. On `facecam` and `smart` it cuts like `full` but keeps the whole frame on every cut, so the camera stays in its box and the crop can follow the face. On `full` and `split`, cuts the clip down to its moment (5 seconds before the peak and 10 after, about 15 seconds in all; when cutting would leave under 8 seconds the 15 play uncut), drops every stretch of 0.8 seconds or more that is 12 dB under its usual level as a jump cut, changes the framing on every cut and every 4.5 seconds, and punches in on the peak. The peak is the loudest second near where chat took off, read from `meta.json` |
| Voiceover | `--voiceover <hook>`, `--outro <line>`, `--voice <id>` | An AI voice reads a hook over the start and, optionally, a line to close on, timed to end with the Short, so the moment between plays clean. The clip's own sound ducks under the voice while it speaks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Captions  | `--captions`                                           | Burns in word-by-word captions of whatever is heard in the finished Short, up to three words at a time, the word being said larger and in yellow                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

```bash
bun run short full clips/a/clip.mp4 --title "He did not see that coming" --cuts --captions \
  --voiceover "Nobody in chat saw this coming." --outro "Chat is still recovering."
```

The AI models run on this machine, for free. The voice is [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), run through `uv` (`brew install uv`), which installs its Python packages the first time. The captions are Whisper `base.en`, run by whisper.cpp (`brew install whisper-cpp`). The `smart` crop finds faces with [YuNet](https://huggingface.co/opencv/face_detection_yunet), OpenCV's face detector, also run through `uv`, which installs OpenCV the first time (about a 40 MB download). Each model is downloaded once from Hugging Face into a `models/` folder (Kokoro about 354 MB, Whisper 148 MB, YuNet 233 KB) and checked against its published hash; `--models <dir>` points elsewhere. The voices are `af_heart` (the default), `af_bella`, `am_michael`, `am_fenrir`, `am_puck`, `bf_emma` and `bm_george`.

#### Thumbnails

`bun run short thumbnail <clip>` makes three 1080x1920 JPEG thumbnails from real frames of the clip, never generated faces. It takes 12 frames from 2 seconds before the clip's peak (the moment found the same way as for fast cuts) to 6 seconds after, picks the loudest, sharpest ones spaced apart, punches up their color and contrast, pushes in on the subject (where sharp's attention finder looks), and letters them with up to four words in big outlined yellow DM Sans. Each one has its own layout:

| Layout   | What it looks like                                                                           |
| -------- | -------------------------------------------------------------------------------------------- |
| `cover`  | The frame fills the picture, pushed in on the subject, the words over a dark wash at the top |
| `framed` | The frame as a rounded card over a blurred, darkened copy of itself, the words above it      |
| `split`  | The calm before the moment over the reaction, the words on a dark band between the two       |

Without Claude, a `--title` of up to four words is the text; otherwise they read stock lines (`NO WAY`, `WAIT FOR IT`, `CHAT LOST IT`). They are saved under `shorts/` (`--out <dir>` changes that). The words sit 28% down, inside the 3:4 and 1:1 middle crops Instagram takes for its grid and feed.

With `--claude`, Claude picks instead, through the signed-in `claude` CLI on haiku. The 12 frames go on one numbered contact sheet, and the CLI may use only its Read tool, run in the folder the frames are in (a read anywhere else is refused). From the sheet, the title, and the clip's AI notes and chat at the moment (`meta.json`), Claude picks the three strongest reactions, a calm frame for `split`, and 2 to 4 words for each, and names where the face is (a cell of the 3 by 3 grid drawn faintly on the sheet) and how big. The face is then placed by its skin color inside that cell, around it, or, when Claude named a cell with none, in the cell with the most; its size sets how far the picture pushes in: up to twice, and never so far that under 540 pixels of the source fill the height. It may add an arrow pointing at the face on `framed` or `split`. It takes about half a minute; if Claude is not signed in or fails, the loudest, sharpest frames are used and the reason is printed.

```bash
bun run short thumbnail clips/a/clip.mp4 --title "Did that just happen" --claude
```

Text is drawn as outlines from the clipper's own copy of the app font (`packages/clipper/assets/`), because ffmpeg builds often lack a text filter. Rendering needs ffmpeg and the `sharp` image library, so it runs on a machine with the repo installed: the bundled API (Docker, Vercel) loads the engine by name at run time and cannot render.

### Shorts in the API

With `RECORDER_ENABLED=true` the API renders the same templates from the clips in your library, one render at a time:

| Route                                | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/shorts`                 | Lists your Shorts, newest first: the finished ones and any still queued or rendering, with a `progress` line. `hyped=true` lists only the ones made on their own from [hyped clips](#hyped-clips), each with its `hype` (streamer and strength); `hyped=false` lists the rest. `q` finds every word in the title or a hyped one's streamer, `sort` (`createdAt`, `title`, `hype`) and `dir` order, `page` and `perPage` (default 50) page                                                                                                                                                                                                                                                                                                                                                                                              |
| `POST /api/v1/shorts`                | Queues a render from `{ template, title, entries: [{ clipId, label, startSeconds }] }`. `top` and `float` take 2 to 10 clips, first place first, `story` takes 2 to 4 in the order they play, and `versus` takes exactly 2, top first, each starting at its `startSeconds` or, without one, 2 seconds before its moment; `full`, `smart`, `split` and `facecam` take one; `split` also takes `background`, a file name from the list below, and `facecam` takes `facecam: { x, y, width, height }`, where the streamer's camera is as fractions of the frame. `secondsPerEntry` is 3 to 20, default 8 (for a `versus`, how long it runs). `edits` turns on `cuts` (not on a countdown or a `versus`), `captions`, and `voiceover: { intro, outro, voice }`, whose empty lines are written when the render starts (see [Edits](#edits)) |
| `GET /api/v1/shorts/backgrounds`     | Lists the video files in the `backgrounds/` folder                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `GET /api/v1/shorts/:id/video`       | Streams a finished Short, with `Range` support                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST /api/v1/shorts/voiceover`      | Writes a voiceover from `{ clipIds, template, title }`: a hook and a closing line of at most 10 words each. Claude writes them when its CLI is signed in on this machine, otherwise plain lines are built from who is in the Short; `source` says which and `reason` says why not Claude                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `POST /api/v1/shorts/:id/suggestion` | Suggests a title, description and tags for publishing it: Claude writes them when its CLI is signed in on this machine, otherwise they are built from the clips; `source` says which and `reason` says why not Claude                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST /api/v1/shorts/delete`         | Deletes Shorts by `ids` (up to 100 a request), one outcome each, with their videos, stopping a render first if it is still working. A post already on YouTube or Instagram stays up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Shorts are saved in a `shorts/` folder beside `CLIPS_DIR`, each with a small JSON record (including which `edits` it was made with), so finished ones are still listed after a restart; a render that was queued or running is not. `backgrounds/` and `models/` (the voice, caption and face models, downloaded by the first render that needs them) sit beside `CLIPS_DIR` too.

### Edit plans in the API

The edit planner reads your clip library and suggests 3 to 8 Shorts to make: a `story` of 2 to 4 clips from one stream in the order they happened, a themed `countdown` (rage, funniest, clutch), a `crossover` of the same moment seen by different streamers (on the `versus` template when it is two of them), or a `coldOpen` of one clip that opens on its peak. Each suggestion names a template, the clips in order with where each starts (`startSeconds`, or `null` for 2 seconds before its moment), a title, the hook shown over the first seconds, voiceover lines (`intro`, `outro`, and one per clip in `places`), thumbnail text, why it should hold viewers, and a `templateNote` when a template the app does not have yet would suit better.

| Route                | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/plans`  | Your last plan, or `null` before the first one. A suggestion whose clips were deleted since is left out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST /api/v1/plans` | Makes a new plan from your 40 newest clips, or the `clipIds` given, and keeps it as your last one. Claude (haiku, with thinking off so it answers in seconds) reads each clip's score, AI notes, chat, [transcript](#transcripts), streamer, stream and time, with the stories of your saved [viral clips](#viral-clips-in-the-api) as examples of what works, when its CLI is signed in on this machine; otherwise the plan is built from the scores, streams and times, `source` says which and `reason` says why not Claude. Waits up to 30 seconds for clips still being transcribed; `transcribed` says how many of the `clipCount` read had words. Asking again while one is being made answers that one |

Plans are kept in a `plans/` folder beside `CLIPS_DIR`, one file per person.

### Uploading to YouTube

The API can upload a finished Short to your own YouTube channels. It needs a Google OAuth client of your own, set up once:

1. In [Google Cloud](https://console.cloud.google.com/), create a project and enable **YouTube Data API v3**.
2. Under **Google Auth Platform**, set up the consent screen as **External**, and add your own Google account under **Audience > Test users**.
3. Under **Clients**, create an OAuth client of type **Web application** with the authorized redirect URI `HONO_APP_URL` followed by `/api/youtube/callback` (with `bun run dashboard` on the defaults, `http://localhost:4310/api/youtube/callback`).
4. Put its ID and secret in `.env` as `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`, then restart.

| Route                                 | What it does                                                                                                                                                |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/youtube/channels`        | Lists your connected channels, and `configured`: whether the client above is set                                                                            |
| `POST /api/v1/youtube/connect`        | Answers Google's consent page; pick the channel there. Google returns to `/api/youtube/callback`, which stores the channel and goes back to the Shorts page |
| `DELETE /api/v1/youtube/channels/:id` | Disconnects a channel and asks Google to revoke the access                                                                                                  |
| `GET /api/v1/youtube/uploads`         | Lists your uploads with their status and YouTube link                                                                                                       |
| `POST /api/v1/youtube/uploads`        | Uploads a finished Short from `{ shortId, channelId, title, description, privacy, tags }`, one upload at a time                                             |

Things YouTube decides, not this app:

- **Uploads stay private until your Google project passes YouTube's audit.** Every video uploaded through the API from an unaudited project created after July 2020 is locked to private, whatever privacy you ask for; the upload's `privacy` says what YouTube applied. Apply with the [audit and quota extension form](https://support.google.com/youtube/contact/yt_api_form) once uploads work.
- **While the consent screen is in Testing, a connection lasts 7 days.** Reconnect, or publish the app to In production.
- **Uploads per day are capped** by the project's quota; its Quotas page in Google Cloud has the number.

The refresh token is stored unencrypted in `youtube_channel`, which is acceptable while the database is on your own machine and must change before this is hosted for anyone else.

### Posting to Instagram

The API can post a finished Short to Instagram as a Reel, sending the video straight from this machine, so nothing here has to be reachable from the internet. It uses the Instagram API with Facebook Login, which needs:

1. An Instagram **professional** account (Creator or Business, a free switch in the Instagram app), linked to a **Facebook Page** you manage.
2. A Meta app of type **Business** at [developers.facebook.com/apps](https://developers.facebook.com/apps), with the **Instagram** product set up for API setup with Facebook login, and **Facebook Login for Business**. Under its settings, add the valid OAuth redirect URI `HONO_APP_URL` followed by `/api/instagram/callback` (with `bun run dashboard` on the defaults, `http://localhost:4310/api/instagram/callback`).
3. The app's ID and secret in `.env` as `META_APP_ID` and `META_APP_SECRET`, then a restart.

While the app is in development mode only people with a role on it can connect, which is enough for your own accounts.

| Route                                   | What it does                                                                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/instagram/accounts`        | Lists your connected accounts, and `configured`: whether the Meta app above is set                                                                                                             |
| `POST /api/v1/instagram/connect`        | Answers the Facebook Login page; Facebook returns to `/api/instagram/callback`, which stores every Instagram professional account linked to a Page you manage and goes back to the Shorts page |
| `DELETE /api/v1/instagram/accounts/:id` | Disconnects an account here                                                                                                                                                                    |
| `GET /api/v1/instagram/posts`           | Lists your Reels with their status and Instagram link                                                                                                                                          |
| `POST /api/v1/instagram/posts`          | Posts a finished Short from `{ shortId, accountId, caption }`, one at a time                                                                                                                   |

A post uploads the video, waits while Instagram processes it (checking every 15 seconds, up to 10 minutes), publishes it and reads back its link. Instagram allows 50 posts through the API in 24 hours, and a caption of 2,200 characters with at most 30 hashtags and 20 @mentions. The account keeps its Page's token, which Meta issues with no expiry; like the YouTube one it is stored unencrypted, which is acceptable while the database is on your own machine.

### Dashboard

Start it with `bun run dashboard` (see [Development](#development)), sign in and open `/dashboard` to see your clips as a grid of players: search the AI titles, streamer names and AI reasons, filter by platform, order them (newest, oldest, top or lowest rated, longest, streamer A to Z), download a clip, or jump to its moment in the source VOD. Delete one with its bin, or tick clips and delete them from the bar over the grid, where **Select all** reaches every clip the search and filter match. Deleting a clip a Short was made from says so first: the Short keeps playing, but Suggest title no longer reads that clip's chat. **Import from disk** brings in whatever `bun run clip` has saved under `CLIPS_DIR` since the last import.

`/dashboard/streamers` is where you choose who gets recorded: add a streamer by name or link, or in one click from the suggested female gaming streamers (all of them at once with Add all), see who is live, pause one with its switch, or remove it. A suggestion leaves the row once you track it. The list re-reads its statuses every 10 seconds. With the recorder on (see [Recorder](#recorder)), a clip from a tracked streamer appears under Clips by itself.

`/dashboard/vods` clips a stream that already ended: paste its YouTube, Twitch or Kick link, optionally a From and To time (`1:00:00`, `65:30`, or seconds) and how many clips to keep, and the job shows its progress while it downloads, finds the best moments and cuts them. Jobs run one at a time, a running job can be canceled, and its clips appear under Clips as they are cut. See [Past streams in the API](#past-streams-in-the-api) for what a restart does to the list.

`/dashboard/suggestions` (**Suggestions** in the sidebar) is the edit planner (see [Edit plans in the API](#edit-plans-in-the-api)): press **Suggest Shorts** and Claude reads your 40 newest clips and suggests 3 to 8 Shorts to make, each a card with its kind (Story, Countdown, Same moment, Cold open), template, title, why it should hold viewers, the hook on screen, the clips in order with where each starts (Auto when it is left to the clip's moment), the voice lines, the thumbnail text, and a note when a template the app does not have yet would suit better. A line under the header says when it was made and whether Claude read the clips and their words, or why it was built without AI. **Open in editor** opens the Shorts editor at `/dashboard/shorts?suggestion=<id>` filled in: the template, the title, the clips in order with their starts, captions on, fast cuts on wherever the template takes them, and the voiceover lines, with the hook, thumbnail text and per-clip voice lines shown above it until the editor has fields for them. **Suggest again** replaces the plan. The last plan is kept, so it is still there after a reload or a restart.

`/dashboard/shorts` is the Shorts editor: pick one of the eight templates, add clips from your library (for a countdown, best first, for a story, in the order they play, and for a versus, top first, with arrows to reorder), name each list row or versus side, scrub a clip and press **Start here** to choose where its part begins (left on **Auto**, it starts 2 seconds before the clip's moment), set the title and the seconds per clip, turn on any of the edits under **Make it engaging** (fast cuts, captions, and an AI voiceover with a voice to pick and two lines that **Write with Claude** fills, saying why when it falls back to plain lines), and render. The finished Short appears under Your Shorts with a player, the edits it was made with, and a download link, and, once a YouTube channel is connected (see [Uploading to YouTube](#uploading-to-youtube)), a **YouTube** button that asks for the channel, title, description, tags and visibility. **Write title, description and tags** fills all three: Claude writes them from the clips, their AI notes and their chat when the `claude` CLI is signed in on this machine, and otherwise they are put together from the clips, with the reason shown. Either way the description ends with a link to every streamer in the Short and a few hashtags, and the tags stay within the 500 characters YouTube allows. With an Instagram account connected (see [Posting to Instagram](#posting-to-instagram)), an **Instagram** button posts it as a Reel, with **Write caption** turning the same suggestion into a caption (the Shorts hashtag swapped for the Reels one) and live counts against Instagram's limits. Each Short lists where it was uploaded and posted, with a link to each. The gameplay template lists the videos in your `backgrounds/` folder. The facecam stack shows a frame of the clip to mark the camera on: scrub to a frame where it shows and drag a box around it, or start from a corner.

`/dashboard/hyped` (**Hyped clips** in the sidebar) lists the Shorts the recorder made on its own from [hyped clips](#hyped-clips), newest first, each with its hype (how many of its chat's usual swings it stood above its pace), the edits it was made with, a player, and the same **YouTube**, **Instagram**, download and delete buttons as Your Shorts. Watch them, post the good ones, delete the rest. It points to the Shorts page when no YouTube channel or Instagram account is connected yet. Your Shorts on the Shorts page lists only the ones you made in the editor. Both lists search titles (and, for hyped ones, the streamer), sort (newest, oldest, title A to Z, and on Hyped clips most hyped first), load 50 at a time, and take a tick on each Short: the bar over the list deletes what is ticked, and **Select all** reaches every Short the search matches.

`/dashboard/viral` (**Viral clips** in the sidebar) is the study library: pick how far back (Today, This week, This month, All time) and press **Fetch top clips** to download the 5 most viewed clips of every streamer you track, paused ones too, leaving out any under the views floor (10K+ views by default; Any, 1K+, 50K+ and 100K+ are the other choices), with a line showing which streamer it is on and how many it has saved. **Stop** ends a fetch at once: the clips it saved stay, and fetching again skips them, so it picks up where it stopped. Each clip has a player, its views and length, and **Break it down**, which writes its hook, setup, payoff, why it worked, a fill-in-the-blanks template and a title idea (see [Viral clips in the API](#viral-clips-in-the-api)), marked by AI or without AI. **Write again** rewrites it, for example once Claude is signed in. Search titles and streamer names, filter by platform and the same views floor, sort (most viewed, newest, oldest, fetched last, least viewed), and open the original. Tick a clip's box to select it: a bar over the grid deletes what is ticked, and **Select all** reaches every clip the filters match, not just the ones loaded.

### Clips in the API

Set `CLIPS_DIR` in `.env` to the absolute path of that `clips/` folder and the API can read it. Every route needs a signed-in user and only ever acts on that user's clips:

| Route                         | What it does                                                                                                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/clips`           | Lists clips, newest first. `q` finds every word in the AI title, the streamer name or the AI reason, `platform` filters, `sort` (`createdAt`, `reviewScore`, `durationMs`, `channelName`) and `dir` order, `page` and `perPage` page. Each clip says whether a Short was made from it (`inShort`) |
| `GET /api/v1/clips/:id/video` | Streams the MP4, with `Range` support so a player can seek                                                                                                                                                                                                                                        |
| `POST /api/v1/clips/import`   | Adds every clip in `CLIPS_DIR` that is not in the database yet; safe to repeat                                                                                                                                                                                                                    |
| `POST /api/v1/clips/delete`   | Deletes clips by `ids` (up to 100 a request), one outcome each. A video leaves the disk once nobody else has the clip                                                                                                                                                                             |

A clip row stores its video as a path under `CLIPS_DIR`, never a URL. Leave `CLIPS_DIR` blank on a host that has no clips on disk (Vercel): listing and deleting still work, and the video and import routes answer 404.

### Streamers in the API

The streamers you track live in the `channel` table, one list per signed-in user:

| Route                         | What it does                                                                                                                                                                                             |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/channels`        | Lists your streamers, by platform then name                                                                                                                                                              |
| `POST /api/v1/channels`       | Adds one from `{ "source": "..." }`, which takes what `bun run clip` takes: `xqc`, `kick:xqc`, `youtube:@handle`, or a channel link. A VOD link is refused, and a streamer you already track answers 409 |
| `PATCH /api/v1/channels/:id`  | Pauses or resumes one with `{ "enabled": false }`                                                                                                                                                        |
| `DELETE /api/v1/channels/:id` | Removes one. Its clips stay                                                                                                                                                                              |

Each streamer answers a `status`: `live` (being recorded now), `offline` (enabled, waiting for the stream), `paused`, or `unavailable` (this server does not record).

### Recorder

Set `RECORDER_ENABLED=true` beside `CLIPS_DIR` and the API records every enabled streamer itself, the same way `bun run clip` does: it starts at boot, follows every add, pause, resume and remove, and stops its ffmpeg and streamlink processes when the API exits. A clip it cuts is saved under `CLIPS_DIR` and lands in the dashboard for everyone tracking that streamer, with no import step. One stream is recorded once however many people track it. It needs ffmpeg and streamlink on the machine and a process that stays up, so leave it off on a serverless host.

#### Transcripts

Each clip the recorder or a past stream saves is transcribed once in the background, by the same local Whisper the captions use, into `transcript.json` beside its `meta.json`: every word heard, with when it is said in milliseconds from the start of the clip (an empty list for a clip with no speech). Clips run one at a time after they are stored, so a recording never waits on Whisper. A clip saved before then, or by `bun run clip`, is transcribed the first time something asks for its words, such as an [edit plan](#edit-plans-in-the-api). The first one downloads the Whisper model (148 MB) into `models/`. If whisper-cli is missing or the download fails, transcribing pauses for 10 minutes rather than failing every clip; a clip Whisper cannot read is skipped until the API restarts.

#### Disk space

The recorder deletes clips older than `CLIPS_RETENTION_DAYS` (default 7): their folders under `CLIPS_DIR` and every row over them, so they leave the dashboard too. It checks at boot and every hour. A clip a Short was made from is kept until that Short has been posted to YouTube or Instagram for the same number of days, since writing the Short's title and description reads it; a Short never posted keeps its clips, and deleting the Short lets them go on the next check. Set `CLIPS_RETENTION_DAYS=0` to keep every clip. Clips saved by `bun run clip` alone are only deleted while a recording API runs on the same `CLIPS_DIR`, and Shorts are never deleted on their own.

#### Hyped clips

When chat goes crazy for a clip, the recorder also makes a Short from it on its own, for everyone tracking that streamer, and it waits under **Hyped clips** in the dashboard to be reviewed and posted. A clip is hyped when:

- its chat spike has a strength of 8 or more (twice the live threshold of 4: chat stood 8 of its usual swings above its pace), or, for a Kick clip judged by audio, it was 16 dB or more above normal (twice the audio threshold);
- chat was already talking before it (at least 1 message per 10 seconds), since a chat that goes from silence to busy, as when a stream starts or the chat reader connects, scores huge for nothing;
- it came at least 5 minutes into the recording, past a stream's greeting burst and while the detector is still learning the chat;
- that streamer has made fewer than 3 hyped Shorts for you today.

The Short is the `full` template with every [edit](#edits) on: fast cuts, captions, and a voiceover whose lines Claude writes when it is signed in (plain lines otherwise). Its title is the AI's title for the clip, or the streamer's name with "'s chat went crazy". The rules are `api/hono/src/lib/hyped.ts`.

### Viral clips in the API

With the recorder on, the API downloads the viral clips of every streamer you track (paused ones too) into `viral/` beside `CLIPS_DIR`, the same layout `bun run viral` writes:

| Route                           | What it does                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/viral`             | Lists the saved viral clips of your tracked streamers, each with its `story` once written. `platform`, `minViews` and `q` (words in the title or streamer name) filter; `sort` (`views`, `createdAt`, `savedAt`, default `views`) and `dir` (default `desc`) order; `page` and `perPage` page                                                             |
| `POST /api/v1/viral/fetch`      | Starts downloading the `top` (1 to 20, default 5) clips of each tracked streamer over `range` (`24h`, `7d`, `30d`, `all`, default `7d`) in the background, leaving out any under `minViews` (default 10,000). A clip saved before is skipped; asking again while one runs answers the running one                                                         |
| `GET /api/v1/viral/fetch`       | How the latest fetch stands: `status` (`idle`, `running`, `done`, `stopped`), channels done of total, clips `saved`, `skipped` (under the views floor) and `failed`, and the last `error`                                                                                                                                                                 |
| `GET /api/v1/viral/:id/video`   | Streams one clip as MP4, with Range support                                                                                                                                                                                                                                                                                                               |
| `POST /api/v1/viral/:id/story`  | Breaks the clip down: Whisper transcribes it, then Claude writes its `hook`, `setup`, `payoff`, `whyItWorked`, a fill-in-the-blanks `template` and a `titleIdea`. Kept in the clip's `viral.json`; `{ "fresh": true }` writes it again. Without a signed-in Claude it quotes the opening and closing words instead (`by: "basic"`), and `reason` says why |
| `POST /api/v1/viral/delete`     | Deletes saved clips by `ids` (up to 100 a request), one outcome each. A later fetch downloads one again if it is still on top                                                                                                                                                                                                                             |
| `POST /api/v1/viral/fetch/stop` | Stops the running fetch and answers once it has. The download under way is removed; the clips saved before it stay                                                                                                                                                                                                                                        |

A fetch's progress lives in the API's memory, so a restart forgets it; the clips it saved stay. Nothing deletes viral clips on its own: they are the reference library, so remove the ones you are done with.

### Past streams in the API

The same switch lets the API clip a stream that already ended. Jobs run one at a time, and each clip lands in the library as it is cut:

| Route                     | What it does                                                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/vods`        | Lists your jobs, newest first, each with its `status` (`queued`, `running`, `done`, `failed`, `canceled`), a `progress` line while it runs, and its `clipCount`                                                                  |
| `POST /api/v1/vods`       | Queues a YouTube, Twitch or Kick VOD link from `{ "url": "..." }`. `sectionStart` and `sectionEnd` (seconds, both or neither) limit it to part of the stream, and `maxClips` (1 to 20, default 5) caps how many moments it keeps |
| `DELETE /api/v1/vods/:id` | Removes a job from the list, stopping it first if it is still queued or running. Clips it already cut stay                                                                                                                       |

Jobs live in the API's memory, not the database: after a restart the list is empty, and a job that was running is gone, though its clips are kept. The downloaded source video is deleted when a job ends, fails or is canceled.
