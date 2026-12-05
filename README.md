# CineFlow

[简体中文](README.md) | **English**

![CineFlow Preload](build/bg.png)

A smooth, customizable desktop app for movie & TV show recommendations and playback.

## Overview

**CineFlow** is a desktop-oriented movie / TV show recommendation app built around a clean UI, Island mode, self-managed media sources and in-app resume playback. It uses TMDB as its metadata source with the Douban API as a fallback, and ships with natural-language search, a self-developed personalized recommender, search-term word clouds, and one-click casting to devices on your local network.

Beyond metadata discovery, it also includes a **cross-source real-time search page**: hit Enter once and it sweeps every online source you have configured, merging all hits for the same title into one row — click once and playback starts. No more leaving the app between finding a title and watching it.

## Highlights

### Discovery & Browsing

- **Daily picks + personalized recommendations**: The home page shows today's movie / show with poster, rating, genres and synopsis. A self-developed recommendation algorithm adjusts what you see based on your local clicks, favorites and search preferences.
- **Dual-path search**: One path matches movie titles by keyword; the other translates natural language such as weather, mood or scenario (plum-rain season, the rainy season, waiting for a train, late-night snack, party, background noise while doing chores…) into search intent. Both result sets are merged and de-duplicated.
- **Natural-language search**: Supports keywords including movie titles, show names, actors and genres, and automatically expands them into related recommendations; also handles extended phrasings for weather / mood / scenario (plum-rain season, the rainy season, waiting at a high-speed rail station, late-night snack, party, background noise while doing chores…).
- **Three pages, circular `←` / `→` navigation**: Home / Category library / Playback history as three full-screen boards. `→` cycles Category library → Playback history → Home, and `←` cycles backwards.
- **Search history**: A history panel drops down below the search box; entries are rendered as a word / tag cloud, with per-item delete and clear-all, and one click replays a search.
- **Favorites panel**: A "Favorites" button in the top bar slides the list out from the left, taking you straight to a detail page and playback.
- **Island mode**: When minimized, the app turns into an Island (Dynamic-Island-style) widget that can be dragged, expanded for search, snapped to screen edges and restored to the main window in one click. In island form, extension pages are collapsed and only the baseline island remains.

### Playback & Resume

- **In-app playback & tuning**: HLS / DASH / FLV are supported; TV episodes are listed inside the player for instant switching. Seeking in windowed mode suppresses the loading spinner, and fullscreen playback tries a higher quality first while keeping adaptive fallback.
- **Playback history & "Continue watching"**: Every title you watch is recorded with zero hooks (including the last source, line, episode and position). Single-item deletion is undoable, and clearing can be restored.
- **Casting from the player**: A cast dialog inside the player; the main process discovers `MediaRenderer` devices over SSDP and pushes the current URL via SOAP, with one-click disconnect. Local Bluetooth discovery only lists wireless display / docking-station devices.
- **Ad-segment filtering**: Three-stage filtering of ad segments in playback resources; any anomaly automatically falls back to the original playlist without interrupting playback.

### Sources & Networking

- **Source management & external import**: Displayed on the right side of the settings page, with per-source and bulk manual speed tests. Accepts TVBox configs, JSON arrays, `name|endpoint` line format, or a single config URL.
- **Network acceleration**: Metadata is resolved over an encrypted channel and pre-warmed into a local index at startup, so the app stays fully browsable even without a proxy. Playback traffic can follow the proxy, force the proxy, or go direct — and playback keeps running when the proxy disconnects. Connection reuse, same-domain resolution de-duplication and endpoint health gating mean posters and segments no longer sit through timeouts on direct connections.
- **Local-only security configuration**: TMDB key, proxy and preferences are stored in a local `settings.json`; they are never written into source code and never packed into installers.

### Staying Up to Date

- **CF icon update check**: When a new version is available, a dot lights up at the top-right corner of the CF icon and a bubble appears beneath it (version number, per-system installer, size). Click the icon to re-check manually at any time, click again to collapse.
- **Per-system recommendation**: Windows → `*-Setup.exe`; macOS → `*-arm64.dmg` (Apple Silicon) / `*-x64.dmg` (Intel); Linux → `*.AppImage`.
- **Known limits**: Only the **installed build** can update in place. `win-unpacked` / portable builds install to the standard location and exit the current process; the old green-folder directory is left untouched.

## Download & Installation

Get the latest version from GitHub Releases:

[Download the latest CineFlow](https://github.com/incldue/CineFlow/releases)

Supported environments:

- Windows 10 / Windows 11 / macOS / Linux (AppImage)
- Linux AppImage: x86_64; after downloading, run `chmod +x CineFlow-*-x86_64.AppImage` and then execute the file (no installation required)

## Quick Start

### 1. Configure TMDB

CineFlow uses TMDB to fetch movie and TV metadata. On first launch:

1. Click the settings button in the top-right corner.
2. Enter your TMDB v3 API Key or Read Access Token.
3. Click save and test the connection.
4. You can also use **one-click fetch** on the "TMDB credentials" card in settings: you click "approve" in the browser, the app polls for the credential itself, validates it, persists it to disk, and then refreshes the home page automatically.

In development mode you can also copy `.env.example` to `.env`:

```ini
TMDB_API_KEY=
TMDB_READ_TOKEN=
```

Either one is sufficient. **(For how to apply for a TMDB API key, see [`申请API.md`](申请API.md) in this directory.)**

### 2. Proxy Settings

If TMDB is reachable in your browser through a local proxy but CineFlow reports a network failure, fill in the settings page with:

```text
system
http://127.0.0.1:7890
socks5://127.0.0.1:7890
direct
```

- `system`: use the system proxy.
- `direct`: force a direct connection.
- `http://` / `socks5://`: use the specified local proxy.

## Project Structure

```text
CineFlow/
├─ build/                # app icons and other build assets
├─ electron/             # Electron main process and preload
├─ scripts/
├─ src/
├─ index.html
├─ package.json
├─ vite.config.mjs
|--申请API.md
└─ README.md
```

Proudly supported by the LINUX DO community.

## Star History

<a href="https://www.star-history.com/?repos=incldue%2Fcineflow&type=timeline&legend=bottom-right">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=incldue/cineflow&type=date&theme=dark&legend=bottom-right" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=incldue/cineflow&type=date&legend=bottom-right" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=incldue/cineflow&type=date&legend=bottom-right" />
 </picture>
</a>

## Usage Boundaries & Disclaimer

- **Code license**: MIT — modification and redistribution are allowed, provided the original copyright and license notice are retained; the original concepts and code designs belong to the project author.
- **Name & assets**: The `CineFlow` name, logo, app icon and UI screenshots are the author's trademarks and copyrighted works, and are **not** covered by the MIT license. Derivative works and redistributions must use a different name and icon, and must not be released under the official name.
- **Metadata**: Movie information comes from TMDB (subject to TMDB's terms of service), with the Douban API as a fallback; posters and stills remain the copyright of their respective distributors, and this project claims no rights over them.

## License

This project is open source under the [MIT License](LICENSE).
