# Media Manager

A local Windows desktop application for video editors to download, organize, clip, and prepare media assets without cloud uploads or subscriptions. Built with Electron, TypeScript, React, `yt-dlp`, `gallery-dl`, `ffmpeg`, `ffprobe`, and local ONNX inference.

- **Download packaged installer:** https://payhip.com/b/PNpva
- **Preview video:** https://youtu.be/TJ4NDE8Wtkk
- **Video showcase:** https://youtu.be/ASbHb2xmu7E

---

## Features (v2.0.1)

### Workspace & Project Organization
- **Projects & Folder Templates:** Manage multiple pinned and recent workspaces, create projects from customizable nested folder templates (including a built-in `Standard Edit` preset or your own), and drag-to-reorder projects and subfolders.
- **Global Bins:** Pin shared asset folders in the left sidebar for instant one-click routing from anywhere in the app, with automatic file-watching and configurable sync limits for very large folders.
- **Project Notes:** Per-project general notes modal with debounced autosave and quick status indicators.
- **Customizable Sidebar:** Toggle visibility of **Media logs**, **Hotlinks**, **Clipper**, and **Remove BG** under **Settings → General**.

### Multi-Platform Media Downloader & Transfer Queue
- **Universal Link Support:** Download media from YouTube, X/Twitter, Instagram, TikTok (including TikTok photo slideshows with optional MP3 audio), Reddit, Pinterest, and Weverse straight into any project subfolder or Global Bin.
- **URL Clip Ranges:** Optionally specify `Start` and `End` timestamps right in the bottom dock (plus optional automatic `?t=` timestamp extraction) to download and trim just the segment you need.
- **4K AV1 / VP9 Auto-Transcoder:** Automatically inspect downloads with `ffprobe` and convert incompatible AV1/VP9 streams to **H.264 High (.mp4)** (with optional NVIDIA NVENC acceleration and automatic CPU fallback) or **ProRes 422 LT (.mov)** intermediates.
- **Universal Duplicate Detection:** Tracks download history and inspects target folders across URL downloads and local file drops (`Off`, `Ask before downloading`, or `Auto-skip`).
- **Clipboard URL Listener & Quick Toggles:** Optional Stacher-style clipboard watcher for supported media links, one-click `MP3` audio-only and `Isolate` toggles, and multi-file bulk local transfers with streaming ZIP extraction (`yauzl`) or pass-through ZIP copy/move.
- **In-App Engine & Release Updater:** Check for new Media Manager releases on GitHub and update `yt-dlp` and `gallery-dl` directly inside **Settings → Help & updates**.

### Dedicated Clipper Tab
- **Local & URL Video Trimming:** Drop local videos (`MP4`, `MOV`, `MKV`, `WEBM`, `M4V`, `AVI`) or load a URL directly into an auto-cleaned temporary cache (skipping slow upfront transcoding so only your marked clips are encoded).
- **Precision Scrubbing & Multi-Clip Queue:** Smooth 4K playback via a local loopback HTTP range server, optional 720p preview proxy for non-browser codecs (like ProRes `.mov`), drag-to-resize player + theater fullscreen (`F`), keyboard shortcuts (`Space`, `I`/`O`, `←`/`→`, `,`/`.` frame step), and `Shift+drag` magnetic snapping to `In`/`Out` handles and queued clips.
- **Batch Export & Re-export:** Queue multiple segments from a single video and export or re-export as **Clean H.264 (.mp4)**, **ProRes 422 LT (.mov)**, **Lossless Copy**, or **Audio only (.mp3)**, with configurable cache and **Save full source** folders in Settings.

### Local Offline Remove BG & Cutout Editor
- **100% Offline ONNX Models:** Download models on demand into your user data folder — choose between **InSPyReNet Ultra** (fast general portraits & subjects) and **BiRefNet General** (maximum fine hair & edge detail). Models are never bundled in the installer and can be deleted anytime to reclaim disk space.
- **Batch Processing & Built-in Cutout Editor:** Process single or multiple `PNG` / `JPG` / `WEBP` images in a background worker thread, inspect results with a zoomable Before/After split-slider, and refine cutouts with **Restore** / **Erase** brushes, an 8-handle interactive **Crop** box, **Trim transparent edges**, and Undo/Redo before saving losslessly at full resolution.

### Media Logs & Hotlinks
- **Media Logs:** Visual screenshot grid for tracking where you left off across platforms, with clipboard paste, drag-and-drop image saving, adjustable card size slider, and a zoomable lightbox.
- **Hotlinks:** Dedicated bookmarks tab with search filtering, sorting (`Custom order`, `Newest added`, `Name A–Z`, `Name Z–A`), and drag-to-reorder.

---

## Installation (Windows)

1. Download **`Media-Manager-Setup-2.0.1.exe`** from the release page or Payhip link above.
2. Run the installer. It installs cleanly per-user into `%LOCALAPPDATA%\Programs\Media Manager` (no Administrator UAC prompt required) and preserves all user settings, notes, Hotlinks, and downloaded ONNX models across upgrades and reinstalls.
3. **Windows SmartScreen notice:** Because Media Manager is an independent unsigned app, Windows Defender SmartScreen may display *"Windows protected your PC"* the first time you run the installer. Click **More info → Run anyway** once to proceed.

---

## Privacy & Browser Cookies

To download age-restricted, private, or rate-limited posts from platforms like Instagram, X/Twitter, or TikTok, Media Manager can optionally read cookies from your selected browser (or a manually exported `cookies.txt` file). **Media Manager never collects, logs, or transmits your cookies or data to any external server.** Everything runs 100% locally on your machine.

---

### Where Files Are Stored & How to Uninstall
Media Manager uses a per-user Windows installer (no Admin prompt required):
- **Installed app:** `%LOCALAPPDATA%\Programs\media-manager`
- **Settings, workspaces, Global Bins, Notes & ONNX models:** `%APPDATA%\Media Manager`
- **Launching:** Open **Media Manager** from the Start Menu or Desktop shortcut (you can delete `Media-Manager-Setup-2.0.1.exe` after installing).
- **Uninstalling:** Go to **Windows Settings → Apps → Installed apps → Media Manager → Uninstall**. This removes the app and shortcuts while keeping your saved data in `%APPDATA%\Media Manager` safe in case you reinstall later.

---

## Development & Building from Source

### Prerequisites
- Windows 10/11 (x64)
- Node.js 22+
- Place the following Windows binaries into a `bin/` folder at the repository root:
  - `yt-dlp.exe`
  - `gallery-dl.exe`
  - `ffmpeg.exe`
  - `ffprobe.exe`

### Commands

```bash
# Install dependencies
npm install

# Build and launch locally
npm start

# Typecheck and run unit tests
npm run typecheck
npm test

# Build the Windows NSIS installer (dist/Media-Manager-Setup-2.0.1.exe)
npm run build
```

---

*Created by Boomb.i — IG: @boomb.i_ | Email: boomb.ibusiness@gmail.com*
