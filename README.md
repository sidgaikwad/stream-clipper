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

| Source                               | How moments are found             |
| ------------------------------------ | --------------------------------- |
| Twitch live (`xqc`, `twitch:xqc`)    | chat spikes                       |
| Kick live (`kick:xqc`)               | audio spikes (no chat reader yet) |
| YouTube live (`youtube:@handle`)     | chat spikes                       |
| YouTube VOD (`watch?v=` link)        | chat replay spikes                |
| Twitch or Kick VOD (`/videos/` link) | audio spikes                      |

Several live channels can run at once. A VOD is downloaded at up to 720p, scanned, and cut into its best `--max-clips` moments (default 10); the download is deleted afterwards unless you pass `--keep`.

Clips land in `clips/<platform>-<channel>/<time>/` (VODs: `clips/<platform>-vod-<id>/<hh-mm-ss>/`) as `clip.mp4` plus `meta.json` (chat during the clip, the spike, AI score, title). AI rating needs chat, so audio-only clips are saved unrated. Run `bun run clip` with no source to see every option, such as `--ai ollama`, `--ai none`, `--multiplier`, or `--audio-threshold` to make detection more or less sensitive.

### Dashboard

Start it with `bun run dashboard` (see [Development](#development)), sign in and open `/dashboard` to see your clips as a grid of players: filter by platform, rank by AI score, download a clip, or jump to its moment in the source VOD. **Import from disk** brings in whatever `bun run clip` has saved under `CLIPS_DIR` since the last import.

`/dashboard/streamers` is where you choose who gets recorded: add a streamer by name or link, see who is live, pause one with its switch, or remove it. The list re-reads its statuses every 10 seconds. With the recorder on (see [Recorder](#recorder)), a clip from a tracked streamer appears under Clips by itself.

`/dashboard/vods` clips a stream that already ended: paste its YouTube, Twitch or Kick link, optionally a From and To time (`1:00:00`, `65:30`, or seconds) and how many clips to keep, and the job shows its progress while it downloads, finds the best moments and cuts them. Jobs run one at a time, a running job can be canceled, and its clips appear under Clips as they are cut. See [Past streams in the API](#past-streams-in-the-api) for what a restart does to the list.

### Clips in the API

Set `CLIPS_DIR` in `.env` to the absolute path of that `clips/` folder and the API can read it. All three routes need a signed-in user and only ever answer that user's clips:

| Route                         | What it does                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| `GET /api/v1/clips`           | Lists clips, newest first; `platform` filters, `sort=reviewScore` ranks by AI score |
| `GET /api/v1/clips/:id/video` | Streams the MP4, with `Range` support so a player can seek                          |
| `POST /api/v1/clips/import`   | Adds every clip in `CLIPS_DIR` that is not in the database yet; safe to repeat      |

A clip row stores its video as a path under `CLIPS_DIR`, never a URL. Leave `CLIPS_DIR` blank on a host that has no clips on disk (Vercel): listing still works, and the other two routes answer 404.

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

### Past streams in the API

The same switch lets the API clip a stream that already ended. Jobs run one at a time, and each clip lands in the library as it is cut:

| Route                     | What it does                                                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/vods`        | Lists your jobs, newest first, each with its `status` (`queued`, `running`, `done`, `failed`, `canceled`), a `progress` line while it runs, and its `clipCount`                                                                  |
| `POST /api/v1/vods`       | Queues a YouTube, Twitch or Kick VOD link from `{ "url": "..." }`. `sectionStart` and `sectionEnd` (seconds, both or neither) limit it to part of the stream, and `maxClips` (1 to 20, default 5) caps how many moments it keeps |
| `DELETE /api/v1/vods/:id` | Removes a job from the list, stopping it first if it is still queued or running. Clips it already cut stay                                                                                                                       |

Jobs live in the API's memory, not the database: after a restart the list is empty, and a job that was running is gone, though its clips are kept. The downloaded source video is deleted when a job ends, fails or is canceled.
