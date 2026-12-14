import 'package:flutter_test/flutter_test.dart';
import 'package:live_tv/services/playlist_repository.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _bundled = '#EXTM3U\n#EXTINF:-1,Bundled One\nhttp://b/1.m3u8\n';
const _remote = '#EXTM3U\n#EXTINF:-1,Remote One\nhttp://r/1.m3u8\n'
    '#EXTINF:-1,Remote Two\nhttp://r/2.m3u8\n';

PlaylistRepository _repo({required Future<String> Function() fetch}) =>
    PlaylistRepository(
      fetchRemote: fetch,
      loadBundled: () async => _bundled,
      prefs: SharedPreferences.getInstance,
    );

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('loadLocal uses the bundled list on first run', () async {
    final load = await _repo(fetch: () async => _remote).loadLocal();
    expect(load.source, PlaylistSource.bundled);
    expect(load.channels.single.name, 'Bundled One');
  });

  test('fetchLatest returns the remote list and caches it', () async {
    final repo = _repo(fetch: () async => _remote);
    final latest = await repo.fetchLatest();
    expect(latest!.source, PlaylistSource.remote);
    expect(latest.channels.map((c) => c.name), ['Remote One', 'Remote Two']);

    final local = await repo.loadLocal();
    expect(local.source, PlaylistSource.cache);
    expect(local.channels.length, 2);
  });

  test('fetchLatest returns null when offline and keeps the cache', () async {
    await _repo(fetch: () async => _remote).fetchLatest();
    final offline = _repo(fetch: () async => throw Exception('offline'));
    expect(await offline.fetchLatest(), isNull);
    expect((await offline.loadLocal()).source, PlaylistSource.cache);
  });

  test('a repeated stream URL keeps only its first entry', () async {
    final repo = _repo(
      fetch: () async => '#EXTM3U\n#EXTINF:-1,DW\nhttp://dw/1.m3u8\n'
          '#EXTINF:-1,DW (Alt)\nhttp://dw/1.m3u8\n',
    );
    final latest = await repo.fetchLatest();
    expect(latest!.channels.map((c) => c.name), ['DW']);
  });

  test('a non-M3U response (e.g. an HTML error page) is rejected', () async {
    final repo = _repo(fetch: () async => '<html>rate limited</html>');
    expect(await repo.fetchLatest(), isNull);
    expect((await repo.loadLocal()).source, PlaylistSource.bundled);
  });
}
