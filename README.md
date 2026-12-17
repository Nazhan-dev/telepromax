# TeleproMax

A native Windows teleprompter desktop app built with **Tauri v2 (Rust + React/TypeScript)** featuring both a **stealth floating webcam overlay** and a **fullscreen mirrored beam-splitter studio mode**.

## Features

- **Dual-Window Architecture**: Separate **Editor & Control Window** and frameless **Prompter Window** that stay synchronized in real time.
- **Hide from Screen Share & Recording (Stealth Mode)**: Uses Win32 `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` so the Prompter window is invisible in OBS Studio, Zoom, Microsoft Teams, Discord, and Windows screenshots.
- **Translucent Click-Through Overlay**: Always-on-top glass overlay snapped directly below your webcam with independent background/text opacity and toggleable click-through (`WS_EX_TRANSPARENT`).
- **Studio & Beam-Splitter Mirror Mode**: Horizontal mirror (`scaleX(-1)`), vertical flip, 180° flip, and multi-monitor borderless fullscreen picker.
- **Broadcast Sub-Pixel Scroll Engine**: 60–144 Hz GPU `translate3d` auto-scroll calibrated to your WPM, font size, and column width, with countdown timer, eye-line reading guide, and edge fade masks.
- **Voice-Activated Scrolling (Phase 2 — 100% Offline)**:
  - **Voice-Flow (Instant VAD)**: Zero-download speech-band energy tracking that scrolls smoothly while you speak and pauses cleanly when you breathe or stop (works in any language).
  - **Word-Sync AI (Offline Vosk ASR)**: Local WebAssembly speech recognition + monotonic fuzzy word alignment with live spoken-word highlighting and 1-click ~40 MB model download (plus custom `.tar.gz` language model import).
- **AI Script Organizer (`AI` Tab)**:
  - **Instant (Offline · Free)**: Zero-setup heuristic formatter that cleans messy notes/bullets, splits long sentences into breath-friendly beats, and adds `# Chapter` markers, `[PAUSE]`/`[SMILE]` cues, and `**emphasis**`.
  - **Free Cloud AI (Gemini / Groq BYOK)**: Optional Bring-Your-Own-Key integration for Google AI Studio (Gemini) or Groq Console for full LLM restructuring, tone styling, and target reading-time trimming, with **1-click Undo**.
- **Script Folders & Cue Library**: Collapsible script folders with drag-and-drop & click-to-move organization, local auto-save, `.txt`/`.md` import & export, `# Chapter` jump markers, `[PAUSE]`/`[SMILE]` stage cue badges, and `**emphasis**` highlights.
- **System Tray Safety Net**: Always recover or unlock click-through mode from the Windows tray icon.

## Global Hotkeys

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + Shift + Space` | Play / Pause scrolling |
| `Ctrl + Shift + Up` | Speed up (+10 WPM) |
| `Ctrl + Shift + Down` | Slow down (-10 WPM) |
| `Ctrl + Shift + T` | Toggle Click-Through lock |
| `Ctrl + Shift + H` | Show / Hide Prompter window |
| `Ctrl + Shift + R` | Reset script to top |

## Running TeleproMax

### Launch the compiled Windows release app
Run the compiled executable directly:
```powershell
.\src-tauri\target\release\telepromax.exe
```

### Run in development mode (with hot reload)
```powershell
npm.cmd run tauri dev
```

### Build Windows `.msi` / `.exe` installers
```powershell
npm.cmd run tauri build
```
