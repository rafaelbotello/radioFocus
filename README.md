# Radio Focus

A YouTube radio for focus. Pick a station once and it keeps playing: no browsing, no thumbnails, no recommendations, nothing to scroll.

```
○ ambience  ○ music  ◉ gaming › zelda  ○ anime  ○ lofi        ▶  vol 70  focus 18:42  mono  ?
```

## Try it here!

https://radiofocus.onrender.com/

## Run it

```bash
npm install
npm run dev
```

Open the address Vite prints, then press any key (or click) to tune in. Browsers only allow sound after a click or key press.

## Keys

| Key | Action |
| --- | --- |
| ← / → | change station |
| ↑ / ↓ | change substation (on stations that have them) |
| space | pause / resume |
| n | next video (forward again if you went back, otherwise a new pick) |
| b | back to the previous video on this station, where you left it |
| l | loop the current video (an L shows next to ▶) |
| − / + | volume (`=` works too, no Shift needed) |
| m | mute / unmute |
| d | dimmer: steps the video darker, then back to off (remembered) |
| r | restart the current video |
| p | start / stop the pomodoro (25 min focus, 5 min break) |
| t | cycle fonts: mono → craft → gothic → crt |
| f | fullscreen |
| a | add a video or substation (on the custom station) |
| x | remove the playing video, or the substation picked in the list; press x twice (custom only) |
| hold ? | show the key list while held (or hover the ? in the bottom right) |
| click ? | pin the key list open; esc closes it |

You can also click a station name, or a substation in its drop-up list. Your station, substations, volume and font are remembered in this browser.

For testing, the timer length can be set in the URL in minutes: `?focus=0.2&break=0.1`.

## Stations

Stations live in [public/stations.json](public/stations.json):

```json
{ "id": "rain", "name": "rain", "sources": [
  { "type": "live", "id": "VIDEO_ID" },
  { "type": "video", "id": "VIDEO_ID" },
  { "type": "playlist", "id": "PLAYLIST_ID" }
] }
```

- The ID is the part after `watch?v=` (or after `list=` for a playlist).
- Only real playlists (`list=PL…`) work as `playlist`. Links ending in `list=RD…` are YouTube's auto-generated mixes, which can't be embedded, so use just the video ID from those.
- A playlist starts on a random track, shuffles, and plays to its end before the station moves on. (The current stations don't use any.)
- Captions are switched off automatically.
- **Fair rotation:** videos on a station (or substation) play in random order, and none repeats until every one has played. Skipped one by accident? Press **b** to go back to it.
- **Resume:** each station and substation remembers the video and time you left it at. Switching away and coming back, or reloading the page, picks up where you were.
- When a video ends, the next one loads right away.
- A source that can't be embedded, or that stays stuck loading for 20 seconds, is skipped automatically.
- Live streams come and go, so if a station says "no signal", swap in new IDs.
- Stations appear left to right in the order they're listed.

### Substations

A station can hold substations instead of sources. Selecting it pops a list up out of its name: ↑/↓ (or a click) moves through it, and the list hides itself after 2 seconds.

```json
{
  "id": "gaming",
  "name": "gaming",
  "substations": [
    {
      "id": "zelda",
      "name": "zelda",
      "sources": [
        { "type": "video", "id": "VIDEO_ID" },
        { "type": "video", "id": "VIDEO_ID" }
      ]
    },
    {
      "id": "animal-crossing",
      "name": "animal crossing",
      "sources": [
        { "type": "playlist", "id": "PLAYLIST_ID" }
      ]
    }
  ]
}
```

- **id**: lowercase with no spaces. It's how the app remembers your pick, so don't rename it later.
- **name**: what the list shows. Spaces are fine.
- **sources**: the same format as a regular station.
- An **all** entry is added at the top automatically. It shuffles across every substation.
- A substation with no sources yet (`"sources": []`) is hidden until you add some, so you can stub out ones you'll fill later.
- Every block except the last in a list needs a comma after its closing `}`.

## Custom station

The last station on the dial, **custom**, is your own. There's no account: it's saved in this browser and stays there across reloads.

- **Add a video:** press **a** (or pick **+ add** at the bottom of custom's list), then **v**. Paste a YouTube link (watch, youtu.be, shorts, live or a `list=PL…` playlist) or just the video ID, and press Enter.
  - The video goes into the substation you're on. On **all**, it goes into **general**.
  - Videos that can't be embedded are turned away.
- **Add a substation:** **a** then **s**. Type a name and press Enter, then paste its first link.
- **Remove:** **x** removes the playing video. With the list open on a substation, **x** removes that substation instead. Press **x** again to confirm.
- **Backup:** pick **backup** in the list. Then:
  - **e** exports `radio-focus-custom.json`.
  - **i** imports a file on another browser or device.
  - Importing merges into what's there, so nothing is duplicated.

  You can also press **i** on the start screen to import a file and tune straight in to it.
- Clearing this site's data in your browser deletes the custom station, so export a backup first.

The backup file uses the same format as a `stations.json` entry, so you can also edit it by hand.

## Fonts

| Name | Font | Source |
| --- | --- | --- |
| mono | JetBrains Mono | `@fontsource/jetbrains-mono` |
| craft | [Monocraft](https://github.com/IdreesInc/Monocraft), Minecraft-style (OFL) | `public/fonts/Monocraft.ttf` |
| gothic | UnifrakturMaguntia, blackletter | `@fontsource/unifrakturmaguntia` |
| crt | VT323, retro terminal | `@fontsource/vt323` |

Monocraft v4.2.1 is bundled with its license in `public/fonts/Monocraft-OFL.txt`. If the font file is missing, "craft" falls back to VT323. To add a font, add an entry to `FONTS` in [src/fonts.ts](src/fonts.ts).

## Ads and YouTube Premium

The player is YouTube's official embed from `youtube.com`. If you're signed in to YouTube Premium in the same browser, the embed uses your login and plays without ads. The app never sees or stores your account.

Browsers that block third-party cookies (Brave, Firefox strict mode, Safari) can stop that login from reaching the embed. Chrome and Edge with default settings work best.

## Install as an app

```bash
npm run build
npm run preview
```

Open the preview address in Chrome or Edge and use **Install** in the address bar. lofi console then opens in its own window with no tabs. The `dist/` folder can be hosted on any static host, such as GitHub Pages.

## Terminal version

`cli/` holds **radiofocus**, an audio-only version of the console for the terminal, written in Go. It plays through [mpv](https://mpv.io), which fetches YouTube streams with [yt-dlp](https://github.com/yt-dlp/yt-dlp). Both need to be on your PATH:

```bash
winget install shinchiro.mpv yt-dlp.yt-dlp   # Windows (or: scoop install mpv yt-dlp)
brew install mpv yt-dlp            # macOS
```

The winget mpv package installs to `C:\Program Files\MPV Player` without adding it to PATH, so add that folder to your PATH yourself. Open a new terminal afterwards so it picks up the change.

Then build it (Go 1.26+):

```bash
cd cli
go build -o radiofocus .     # radiofocus.exe on Windows
./radiofocus                 # or: go run .
```

| Key | Action |
| --- | --- |
| ← / → | change station |
| ↑ / ↓ | change substation; on custom, past the last one into **+ add** and **backup** (Enter opens them) |
| space | pause / resume |
| n | next video |
| − / + | volume (`=` works too) |
| p | start / stop the pomodoro |
| a | add a video or substation (custom station) |
| x | remove the playing video, or the substation picked in the open list; press x twice |
| ? | show / hide the key list (esc closes) |
| q | quit |

- `--focus` and `--break` set the timer in minutes, e.g. `radiofocus --focus 50 --break 10`.
- The station list is `public/stations.json`, built into the binary. After editing it, run `go generate ./...` in `cli/` before building (a test fails if you forget).
- Settings live in your config folder: `%AppData%\radiofocus` on Windows, `~/Library/Application Support/radiofocus` on macOS, `~/.config/radiofocus` on Linux.
  - `custom.json` is the custom station, in the same format as the web backup, so files move freely between the two.
  - `state.json` remembers your station, substations, volume and the shuffle rotation.
  - Drop a `stations.json` there to use your own list instead of the built-in one.
- Backup: **e** writes `radio-focus-custom.json` to the folder you ran it from; **i** asks for a file path to import.
- Adding a video checks it with yt-dlp, so it takes a second or two. Unlike the web, videos that can't be embedded still play here.
- A video that won't open, or stays tuning for 20 seconds, is skipped.
- Quitting, or even killing radiofocus, also stops mpv. On Windows a job object takes care of this, because some mpv builds start a second process to do the playing.
- `go test ./...` runs the offline tests. To also run the live ones against mpv, yt-dlp and YouTube, which drive the console key by key, set `RADIOFOCUS_LIVE=1` first.

## Layout

- `src/core/`: station queue and pomodoro logic, with no browser code (reusable by a future CLI).
- `src/player.ts`: YouTube IFrame API wrapper.
- `src/ui.ts`: the console strip and keys.
- `src/chime.ts`: the WebAudio chime.
- `src/fonts.ts`: the font switcher.
- `docs/flow.md`: diagrams.
- `cli/`: the Go terminal version (`internal/core` is a port of `src/core` and `src/custom.ts`).
