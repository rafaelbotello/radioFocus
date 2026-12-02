# lofiConsole: how it works

## 1. Playback flow (the "radio" loop)

```mermaid
flowchart TD
    A([Open app]) --> B[Load stations.json]
    B --> C[Restore saved station, font, volume]
    C --> D{First click?<br/>browser autoplay rule}
    D -->|click / any key| E[Pick next source for station]

    E --> F{Live stream<br/>available?}
    F -->|yes| G[Play live stream]
    F -->|no| H[Pick shuffled long video<br/>not recently played]
    H --> G2[Play video]

    G --> P((Playing))
    G2 --> P

    P -->|video ended| E
    P -->|error 101/150<br/>embed disabled| X[Mark source bad] --> E
    P -->|n: skip| E
    P -->|← / →: change station| S[Switch station] --> E
    P -->|space| Q[Pause / resume] --> P
    P -->|↑ / ↓| V[Volume ±] --> P
    P -->|t| T[Cycle font<br/>save to localStorage] --> P
    P -->|f| FS[Toggle fullscreen] --> P
```

## 2. Pomodoro (runs alongside playback)

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Focus: p (start)
    Focus --> Break: 25 min elapsed / chime
    Break --> Focus: 5 min elapsed / chime
    Focus --> Idle: p (stop)
    Break --> Idle: p (stop)
```

## 3. Module structure

```mermaid
flowchart LR
    subgraph core["src/core (no DOM, reusable by a future CLI)"]
        ST[stations.ts<br/>queue + picking]
        PO[pomodoro.ts<br/>focus/break timer]
    end

    subgraph web["Web front-end"]
        UI[ui.ts<br/>console strip + keys]
        PL[player.ts<br/>YouTube IFrame API]
        CH[chime.ts<br/>WebAudio tone]
        FO[fonts.ts<br/>font switcher]
    end

    JSON[(public/stations.json)] --> ST
    ST -->|next source| PL
    PL -->|ended / error| ST
    UI -->|commands| PL
    UI -->|commands| ST
    UI -->|start / stop| PO
    PO -->|phase change| CH
    PO -->|time left| UI
    FO -->|--font CSS var| UI
    PL --> YT[(YouTube embed<br/>Premium login applies)]

    subgraph cli["cli/ (Go terminal version)"]
        GC[internal/core<br/>port of src/core + custom]
        TUI[internal/tui<br/>strip + keys]
        MPV[internal/player<br/>mpv IPC + chime]
    end
    JSON -->|go:embed copy| GC
    TUI --> GC
    TUI --> MPV
    MPV --> YTDLP[(mpv + yt-dlp)]
    LS[(localStorage)] <--> FO
    LS <--> UI
```
