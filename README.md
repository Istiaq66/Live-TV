# Kickora

Flutter live-TV / IPTV player for World Cup football and other channels.

## Stack

- **media_kit** (libmpv) — plays HLS `.m3u8` **and** raw mpegts/TS streams.
  Cross-platform: Windows, Android, iOS, Linux, macOS.
- Channels load from `assets/playlist.m3u`: the app fetches the latest copy
  from GitHub (`kRemotePlaylistUrl` in `lib/config.dart`) at start-up, falling
  back to the last fetched copy, then to the one bundled in the app.

## Architecture

```
lib/
  models/channel.dart            # Channel data model
  services/m3u_parser.dart       # M3U → Channel[], infers category + group + flag
  services/playlist_repository.dart  # remote → cached → bundled playlist
  widgets/player_panel.dart      # video surface + buffering/error/now-playing overlay
  widgets/channel_tile.dart      # list row
  screens/home_screen.dart       # player + filtered channel list
  main.dart                      # MediaKit.ensureInitialized() + app shell
```

## Features

- Player reused across channel switches (single `Player` + `VideoController`).
- Filter by **category** (Sports / News / Movies / Music / Kids / Entertainment),
  then by **broadcaster group**, plus free-text search.
- Buffering spinner, stream-error state with Retry, now-playing badge.
- Responsive: side-by-side on wide screens, drawer list on phones.

## Run

The project is pinned to Flutter **3.32.6** (same as CI). With FVM:
`fvm use 3.32.6`, then prefix the commands below with `fvm`.

```bash
flutter pub get
flutter run -d windows      # or -d <android-device-id>, chrome, etc.
```

## Notes

- Android: `usesCleartextTraffic=true` is enabled — many sources are plain `http://`.
- The playlist is community IPTV; individual streams go offline, change, or are
  geo-blocked frequently. The error overlay + Retry handle dead links gracefully.
- Fix dead links without a release: run `node tool/prune_playlist.mjs` (dry
  run) and then `--write` **from the audience's region** (geo-blocked streams
  that fail there fail for users too), then push `assets/playlist.m3u` to
  `master`. Installed apps pick it up on next launch or via Refresh.
- To use your own list, replace `assets/playlist.m3u` or change
  `kRemotePlaylistUrl`.
- Streaming third-party copyrighted feeds may be illegal in your jurisdiction —
  use legally-licensed sources for production.