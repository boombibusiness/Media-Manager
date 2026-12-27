# Media Manager v2 Overhaul — Implementation Specification (`SPEC.md`)

## Goal Description

Modernize **Media Manager** (branch `v2-overhaul`) from a single 2,819-line monolithic `index.html` with insecure `nodeIntegration: true` and synchronous filesystem blocking into a clean, fast, maintainable TypeScript Electron desktop application across **five strict, verifiable phases**:

1. **Phase 1 — Refactor & Parity**: Secure `main` / `preload` / `renderer` TypeScript split, async scanning + `chokidar` watching, disk-backed persistence (with automatic v1 `localStorage` migration), bug fixes, Windows Recycle Bin deletion (`shell.trashItem`), and 100% parity with all existing features.
2. **Phase 2 — UI Redesign**: Desktop-native 3-region shell (fixed left sidebar, main workspace, collapsible bottom input/queue dock), Lucide SVG icons, layered dark neutral palette with `#aec6cf` accent, sentence-case typography, zero emojis/halftone/sliding drawers.
3. **Phase 3 — Core Workflow Upgrades**: Recent & favorited workspaces, project folder templates, MP3 quick toggle, multi-file/bulk local & streaming JS ZIP transfer queue, Stacher7-style clipboard listener, and GitHub Releases update checker (`boombibusiness/Media-Manager`).
4. **Phase 4 — Downloader Upgrades**: Universal duplicate detector (archive + local file checks), TikTok photo slideshow support, and optional `ffprobe` + `ffmpeg` 4K AV1/VP9 → ProRes 422 LT / H.264 After Effects transcoder.
5. **Phase 5 — Optional Remove BG Tab**: Lazy-loaded local ONNX background-removal tab for images (`PNG`/`JPG`/`WEBP` batch) with on-demand model download, checksum verification, and configurable output folder.

---

## Confirmed Decisions

1. **Language**: TypeScript across the entire new `src/` codebase (`src/main`, `src/preload`, `src/shared`, `src/renderer`) and `tests/`.
2. **Electron & Packaging**: Upgrade to current stable Electron (`^45.8.2`) with compatible `electron-builder` (`^26.18.0`), sandboxed preload (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), and `webUtils.getPathForFile`.
3. **Delete Behavior**: Default project and folder deletion to Windows Recycle Bin via `shell.trashItem`.
4. **Phase 5 Remove BG Scope**: Images only (`PNG`/`JPG`/`WEBP` batch) for v2.
5. **Update Checker Repo**: `boombibusiness/Media-Manager` via GitHub Releases API.
6. **Renderer Stack**: Vite + React + Tailwind CSS + `lucide-react` + `zustand`.

---

## Codebase Audit Summary (v1.0.3)

Key bugs, security issues, and Windows edge cases identified in the legacy `main.js`, `package.json`, and `index.html`:

| Category | Legacy Location | Issue & Windows Impact |
| :--- | :--- | :--- |
| **Packaging & `bin/` bloat** | `package.json:17-20`, `index.html:2315` | `extraResources: ["bin/**/*"]` copies `bin/` to `resources/bin/`, while `index.html` loads `path.join(__dirname, 'bin', ...)` (`resources/app/bin/`). Without excluding `bin/` from `files`, ~248 MB of binaries gets packaged twice. Portable builds unpack to a fresh `%TEMP%` dir every launch, wiping `yt-dlp -U` / `gallery-dl -U` updates on exit and risking `EBUSY` file locks during active downloads. |
| **Security & lifecycle** | `main.js:17-18` | `nodeIntegration: true` & `contextIsolation: false`; no single-instance lock; no child-process tree teardown on exit (orphaned `yt-dlp`/`ffmpeg` processes lock Windows files); window title mismatch (`"Media Downloader"` vs `"Media Manager"`). |
| **PowerShell ZIP bugs** | `index.html:2513-2525` | Single quotes in filenames (e.g. `Don't.zip`) break `Expand-Archive -LiteralPath '...'` and allow command injection. The `close` handler ignores non-zero exit codes and logs `"ZIP Extracted Successfully"` even on failure. |
| **Shell injection (`explorer`)** | `index.html:1849` | `exec('explorer "' + targetPath + '"')` breaks on paths containing `&`, `%`, `$`, or `"`. |
| **XSS & Unicode DOM IDs** | `index.html:1840`, `index.html:2166` | Unescaped `innerHTML` in logs, project names, and bins. `nested-${name.replace(/[^a-zA-Z0-9]/g, '')}` collapses non-ASCII folders (e.g., Korean/Japanese names) to identical `nested-` IDs, breaking expand/collapse. |
| **Windows path edge cases** | `index.html:2114`, `2148`, `2528-2532` | No validation for illegal NTFS chars (`<>:"|?*`) or reserved names (`CON`, `NUL`, etc.); `../` traversal allowed in `createSubfolder`; case-sensitive `localStorage` keys on case-insensitive NTFS; moving a staged file into its own folder runs `copyFileSync` + `unlinkSync` and **deletes the file**; `file://` URLs in Media Logs break on `#`/`%` in paths; hardcoded `AppData\Roaming\MediaManagerLogs`. |
| **UI freezes & `localStorage`** | `index.html:746-775`, `1583` | Synchronous recursive `readdirSync`/`statSync` freezes Electron on project load, search keystrokes, and 15s focus refreshes; `md_cached_stats` overflows `localStorage` and wipes the entire cache on quota error. |
| **Downloader bugs** | `index.html:2553-2585`, `2335`, `1346`, `1422` | `.includes('x.com')` false-matches `dropbox.com` / `box.com` and rewrites them to `droptwitter.com`. YouTube and TikTok omit `cookieArgs`; `--ffmpeg-location` is never passed to `yt-dlp`; non-Reddit `yt-dlp` calls mutate manual `cookies.txt` in-place; concurrent spawns fight over one progress bar with no cancel; `alert()` breaks input focus on Windows Electron; `new Date(toLocaleString())` produces `NaN` on non-US locales. |

---

## Architecture & Target Folder Structure

```mermaid
flowchart LR
    subgraph Renderer["Renderer Process (Vite + React + Tailwind + TS)"]
        UI["UI Views (Projects, Logs, Settings, Remove BG)"]
        Store["Client Store (Zustand)"]
        Dock["Input & Live Queue Dock"]
    end

    subgraph Preload["Preload Bridge (contextIsolation + sandbox)"]
        API["window.api (Typed IPC Invoke + Event Subscriptions)"]
    end

    subgraph Main["Main Process (Node.js ESM + TS)"]
        IPC["IPC Routers (workspace, download, transfer, storage, system, removebg)"]
        Watcher["Chokidar Watcher + Async Scanner"]
        Queue["Concurrent Job Queue"]
        DL["Downloader (yt-dlp, gallery-dl, Reddit, TikTok Slideshow)"]
        FF["Transcoder (ffprobe + ffmpeg)"]
        ZIP["Streaming ZIP & File Transfer (yauzl + fs streams)"]
        Persist["Atomic JSON Store (userData/data/*.json)"]
        BG["Remove BG Worker (ONNX, lazy-loaded)"]
    end

    UI <--> Store
    Dock <--> Store
    Store <--> API
    API <--> IPC
    IPC --> Watcher
    IPC --> Queue
    IPC --> Persist
    IPC --> BG
    Queue --> DL
    Queue --> FF
    Queue --> ZIP
```

### Repository Layout

```text
Media-Manager/
├── bin/                           # Native .exe binaries (gitignored, extraResources only, untouched)
│   ├── yt-dlp.exe
│   ├── gallery-dl.exe
│   ├── ffmpeg.exe
│   └── ffprobe.exe
├── scripts/
│   └── build-electron.mjs         # esbuild bundler for src/main (ESM .mjs) & src/preload (CJS .cjs)
├── src/
│   ├── main/                      # Electron Main Process (TypeScript)
│   │   ├── index.ts               # Lifecycle, single-instance lock, BrowserWindow, cleanup
│   │   ├── protocols.ts           # Safe mm-file:// protocol for local log/preview images
│   │   ├── ipc/                   # Thin IPC controllers with input validation
│   │   │   ├── workspace.ipc.ts   # Folder dialog, projects, templates, subfolders, trash/open
│   │   │   ├── storage.ipc.ts     # Settings, filters, workspaces, notes, logs, hotlinks, migration
│   │   │   ├── download.ipc.ts    # Enqueue, cancel, retry, duplicates, quality/transcode
│   │   │   ├── transfer.ipc.ts    # File copy/move, ZIP extract
│   │   │   ├── system.ipc.ts      # Always-on-top, clipboard listener, binary & app updates
│   │   │   └── removebg.ipc.ts    # (Phase 5) Model status/download/delete & BG batch runner
│   │   └── services/              # Pure, unit-testable Node services
│   │       ├── paths.ts           # Binary locator, userData dirs, NTFS path/name sanitization
│   │       ├── store.ts           # Atomic write-rename JSON storage & v1 migration helpers
│   │       ├── scanner.ts         # Async fs/promises recursive stats scanner (bounded concurrency)
│   │       ├── watcher.ts         # Chokidar manager (debounced events + bin sync-limit guard)
│   │       ├── queue.ts           # Unified job queue & process registry (clean teardown on quit)
│   │       ├── downloader.ts      # yt-dlp, gallery-dl, Reddit dump/direct, TikTok slideshow
│   │       ├── updater-bins.ts    # yt-dlp -U / gallery-dl -U background updater w/ lock
│   │       ├── archive.ts         # (Phase 3) Streaming yauzl ZIP extractor w/ Zip-Slip guard
│   │       ├── clipboard.ts       # (Phase 3) Stacher7-style URL poller & domain matcher
│   │       ├── updater.ts         # (Phase 3) GitHub Releases semver checker
│   │       ├── duplicates.ts      # (Phase 4) Global/project archive + local filename/ID detector
│   │       ├── transcoder.ts      # (Phase 4) ffprobe inspector + ffmpeg ProRes/H.264 runner
│   │       └── removebg.ts        # (Phase 5) Lazy-loaded ONNX worker + model downloader
│   ├── preload/
│   │   └── index.ts               # contextBridge.exposeInMainWorld + webUtils.getPathForFile
│   ├── shared/
│   │   ├── channels.ts            # Canonical IPC channel constants
│   │   ├── constants.ts           # Defaults, supported domains, quality/transcode presets
│   │   └── types.ts               # Shared TypeScript interfaces for IPC & persisted models
│   └── renderer/                  # Vite + React + Tailwind + TypeScript UI
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx
│       ├── styles/globals.css
│       ├── store/                 # Zustand state slices
│       ├── hooks/                 # useIpcSubscription, useDragReorder
│       └── components/
│           ├── projects/          # WorkspaceSetup, ProjectList, FolderTree
│           ├── bins/              # GlobalBinsPanel
│           ├── logs/              # MediaLogsView, LogCard, ImageLightbox, HotlinksSection
│           ├── notes/             # ProjectNotesModal, TimestampTabs
│           ├── panels/            # OutputPanel, MediaInputPanel (Phase 1) -> Dock (Phase 2)
│           ├── settings/          # SettingsModal & Help/Notes Modals
│           └── common/            # ConfirmModal, PromptModal, RenameModal, LoadingOverlay
├── tests/                         # Vitest unit tests for main services
├── vite.config.ts
├── tsconfig.json
├── package.json
└── SPEC.md
```

---

## Data Persistence Design (`app.getPath('userData')/data/`)

All state moves out of `localStorage` into atomic JSON files (`writeFile` to `.tmp` → `rename`) managed exclusively by `src/main/services/store.ts`:

| File | Contents |
| :--- | :--- |
| `settings.json` | App preferences, auth/browser/manual cookie path, download presets, transcode config, clipboard listener config, duplicate policy, sync limits, UI filter sorts. |
| `workspaces.json` | Active workspace path, recent & pinned workspaces (`[{ path, name, pinned, lastOpenedAt }]`), Global Bins (`[{ id, name, path }]`), project folder templates. |
| `projects-meta.json` | Normalized (case-folded on Windows) path map storing custom project orders, per-project subfolder orders, expanded tree paths, and Project Notes + multi-tab Timestamps. |
| `logs.json` | Tracking slot order (`logSlots`), slot data (`{ imgPath, updatedAt }` in epoch ms), and Hotlinks (`[{ id, label, url }]`). Images stored under `userData/MediaManagerLogs/` (preserving existing legacy `%APPDATA%\MediaManagerLogs` references). |
| `stats-cache.json` | Disk-backed directory stats cache (`{ [normalizedPath]: { count, size, mtimeMs, scannedAt } }`) with LRU pruning instead of `localStorage` overflow resets. |
| `download-archive.json` | (Phase 4) Indexed download records (`{ extractor, id, url, filePath, projectPath, downloadedAt }`) for instant duplicate detection. |

**One-Time v1 Migration**: On first v2 launch, if `data/.migrated-v1` does not exist, the renderer reads legacy `localStorage` keys (`md_settings`, `md_filters`, `md_workspace`, `md_favorites`, `md_hotlinks`, `md_log_slots`, `md_logs_data`, `notes_*`, `order_*`), hands them to `storage:migrate-v1`, writes `data/*.json`, and marks migration complete so upgrading from v1.0.3 is lossless.

---

## Phased Execution Plan

### Phase 1: Refactor & 100% Parity
- Split monolithic `index.html` into TypeScript `src/main`, `src/preload`, `src/shared`, and `src/renderer` (Vite + React + Tailwind).
- Upgrade Electron to `^45.8.2` + `electron-builder` `^26.18.0`; fix `package.json` `files` so `bin/` is only packaged via `extraResources` (never duplicated).
- Harden `BrowserWindow`: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, single-instance lock, remembered window bounds, `mm-file://` protocol, and child-process tree cleanup on exit.
- Async `fs/promises` scanner (`scanner.ts`) + `chokidar` watcher (`watcher.ts`) with debounced stat updates and `syncLimitFiles`/`syncLimitMB` bin guardrails.
- Atomic disk persistence (`store.ts`) + automatic v1 `localStorage` migration.
- Switch project/folder deletion to Windows Recycle Bin (`shell.trashItem`).
- Fix all audited v1 bugs: hostname URL parsing (`new URL()`), `--ffmpeg-location`, disposable temp `cookies.txt` copies, cookies passed to TikTok & optional YouTube, binary update lock, `spawn('explorer.exe', [winPath])`, safe NTFS filename validation & path-traversal guard, Unicode-safe folder tree keys, same-path move guard, epoch ms log timestamps, validated `http:`/`https:` external URLs, no `alert()`.
- Maintain 100% visual & functional parity with all v1 features (Projects, infinite-depth Folders, Global Bins, Media Logs + Lightbox, Hotlinks, Project Notes & Multi-Tab Timestamps, Settings & Help Modals, Reddit/yt-dlp/gallery-dl/local/ZIP pipelines).

### Phase 2: UI Redesign
- Remove animated halftone background, all emojis, stretched uppercase headings, and hidden sliding drawers.
- Implement fixed left sidebar (workspace switcher, Projects/Logs/Remove BG nav, always-visible Global Bins, footer Settings), main workspace with breadcrumbs & dense interactive rows, and collapsible/resizable bottom Media Input & Queue/Log dock.
- Apply layered dark neutral palette (`#0d0e10` / `#131518` / `#1a1d21` / `#22262c`), `#aec6cf` accent, sentence-case typography, tabular numerals, Lucide SVG icons (`lucide-react`), tabbed Settings modal, and non-blocking toasts.

### Phase 3: Core Workflow Upgrades
- Recent & favorited (pinned) workspaces switcher in sidebar header.
- Project folder templates (built-in + custom CRUD supporting nested paths, applied on project creation).
- MP3 quick toggle pill next to Isolate in the bottom dock, synced with Settings.
- Multi-file/bulk local & ZIP transfer queue replacing PowerShell `Expand-Archive` with streaming `yauzl` extraction (Zip-Slip guard, Unicode/apostrophe safe, progress %, delete-only-on-success) and streaming async file copy/move with collision handling.
- Stacher7-style clipboard listener (750ms main-process poller, domain matcher, Notify & Stage or Auto-fill modes).
- GitHub Releases update checker targeting `boombibusiness/Media-Manager` (24h cache + manual check + changelog/download link).

### Phase 4: Downloader Upgrades
- Universal duplicate detector (archive index + local filename/ID check, configurable scope & policy: Off / Ask / Auto-skip, modal with "Reveal Existing File" + Skip / Keep Both / Overwrite).
- TikTok photo slideshow support (redirect resolution for `vm`/`vt.tiktok.com`, `/photo/` routing to `gallery-dl` with cookies + Isolate `--range`, plus optional slideshow MP3 audio toggle).
- Optional After Effects Compatibility Transcoder (`ffprobe` codec/resolution inspection + `ffmpeg` conversion of AV1/VP9 >1080p or all resolutions to ProRes 422 LT `.mov` or H.264 High `.mp4` with optional `h264_nvenc` fallback, real-time progress %, and replace-or-keep toggle).

### Phase 5: Optional Remove BG Tab
- Lazy-loaded local image background removal tab (`PNG`/`JPG`/`WEBP` batch) with zero startup overhead and zero bundled models.
- On-demand model manager (`userData/models/removebg/`) with streaming download progress, SHA-256 verification, cancel, and Delete Model button (e.g., ISNet General Use & MODNet ONNX options).
- Dedicated Node Worker Thread (`onnxruntime-node` + `sharp`) with configurable output folder (custom folder, project subfolder, Global Bin, or alongside source as `*_nobg.png`), batch queue, and interactive Before/After checkerboard preview.

---

## Verification Plan

### Automated Tests (`npm test` via Vitest)
- **Phase 1**: Unit tests for `paths.ts` (NTFS sanitization, traversal blocking, dev vs packaged binary lookup), `store.ts` (atomic write, v1 migration), `scanner.ts` (async recursive stats + abort), `downloader.ts` (URL hostname routing, cookie temp copy, format selector args).
- **Phase 3**: Unit tests for `archive.ts` (Unicode/apostrophe ZIPs, Zip-Slip rejection), `clipboard.ts`, `updater.ts`.
- **Phase 4**: Unit tests for `duplicates.ts`, `transcoder.ts` (`ffprobe` parsing & `ffmpeg` arg building), TikTok `/photo/` routing.
- **Phase 5**: Unit tests for model manifest verification and output path resolution.

### Manual Verification (Phase 1)
1. Run `npm test` and `npm run typecheck` — all pass with 0 errors.
2. Run `npm run dev` (or `npm start` after `npm run build:app`) and verify the Electron window boots cleanly with `contextIsolation: true` and zero console errors.
3. Verify v1 `localStorage` data migrates automatically to `%APPDATA%/media-manager/data/`.
4. Verify Projects, nested Unicode folders, Global Bins, `chokidar` live updates, Media Logs (`Ctrl+V`, drag-drop, lightbox), Hotlinks, Project Notes & multi-tab Timestamps, Recycle Bin delete (`shell.trashItem`), and download pipelines (YouTube, X/Twitter, Instagram, TikTok, Reddit, local file, ZIP).
