import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart' show rootBundle;
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../config.dart';
import '../models/channel.dart';
import 'm3u_parser.dart';

/// Where the channel list came from on the last load.
enum PlaylistSource { remote, cache, bundled }

/// Result of [PlaylistRepository.loadChannels].
class PlaylistLoad {
  const PlaylistLoad(this.channels, this.source);
  final List<Channel> channels;
  final PlaylistSource source;
}

/// Loads the channel list. [loadLocal] gives the last fetched copy (or the one
/// bundled in the app) at once; [fetchLatest] gets the current playlist from
/// [kRemotePlaylistUrl].
///
/// IPTV links die all the time. Fetching the list at start-up means a fixed
/// playlist reaches users by pushing to the repo, without an app release.
class PlaylistRepository {
  PlaylistRepository({
    Future<String> Function()? fetchRemote,
    Future<String> Function()? loadBundled,
    Future<SharedPreferences> Function()? prefs,
  })  : _fetchRemote = fetchRemote ?? _httpFetch,
        _loadBundled = loadBundled ?? (() => rootBundle.loadString(_assetPath)),
        _prefs = prefs ?? SharedPreferences.getInstance;

  static const String _assetPath = 'assets/playlist.m3u';
  static const String _cacheKey = 'playlist_cache';
  static const Duration _timeout = Duration(seconds: 8);

  final Future<String> Function() _fetchRemote;
  final Future<String> Function() _loadBundled;
  final Future<SharedPreferences> Function() _prefs;

  static Future<String> _httpFetch() async {
    if (kRemotePlaylistUrl.isEmpty) throw StateError('No remote playlist');
    final resp = await http.get(Uri.parse(kRemotePlaylistUrl)).timeout(_timeout);
    if (resp.statusCode != 200) {
      throw http.ClientException('HTTP ${resp.statusCode}');
    }
    // Decode as UTF-8 explicitly: the server may omit the charset, and
    // channel names carry emoji flags and non-Latin scripts.
    return utf8.decode(resp.bodyBytes, allowMalformed: true);
  }

  /// The list available without the network: the last fetched copy, else the
  /// bundled one. Fast, so the UI can show channels immediately.
  Future<PlaylistLoad> loadLocal() async {
    final cached = (await _prefs()).getString(_cacheKey);
    if (cached != null) {
      final channels = _parse(cached);
      if (channels.isNotEmpty) return PlaylistLoad(channels, PlaylistSource.cache);
    }
    return PlaylistLoad(_parse(await _loadBundled()), PlaylistSource.bundled);
  }

  /// Fetches the latest list and caches it for the next launch. Returns null
  /// when offline, blocked, or the response isn't a usable playlist.
  Future<PlaylistLoad?> fetchLatest() async {
    try {
      final text = await _fetchRemote();
      final channels = _parse(text);
      if (channels.isEmpty) return null;
      await (await _prefs()).setString(_cacheKey, text);
      return PlaylistLoad(channels, PlaylistSource.remote);
    } catch (_) {
      return null;
    }
  }

  /// Parses [text], dropping channels that can't play on this platform (web
  /// hides BD-geo-locked hosts; native keeps everything). A response that
  /// isn't an M3U (e.g. an HTML error page) yields an empty list. Channels
  /// are identified by URL (selection, favourites, status), so a repeated URL
  /// keeps only its first entry.
  static List<Channel> _parse(String text) {
    if (!text.trimLeft().startsWith('#EXTM3U')) return const [];
    final seen = <String>{};
    return M3uParser.parse(text)
        .where((c) => isPlayableHere(c.url) && seen.add(c.url))
        .toList();
  }
}
