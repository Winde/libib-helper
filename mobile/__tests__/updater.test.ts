jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.0.0' }));

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'bare' },
  ExecutionEnvironment: { StoreClient: 'storeClient' },
}));

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

jest.mock('expo-file-system', () => {
  class File {
    uri: string;

    contentUri?: string;

    constructor(_directory: unknown, name: string) {
      this.uri = `file:///cache/${name}`;
    }

    static downloadFileAsync = jest.fn(async () => undefined);
  }

  return { File, Paths: { cache: '/cache' } };
});

jest.mock('expo-intent-launcher', () => ({
  startActivityAsync: jest.fn(async () => undefined),
}));

import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { File } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';
import {
  checkForUpdate,
  checkForUpdateDetailed,
  downloadAndInstallUpdate,
  type AppUpdate,
} from '../src/updater';

const mockFetch = jest.fn();
const downloadFileAsync = (File as unknown as { downloadFileAsync: jest.Mock })
  .downloadFileAsync;
const startActivityAsync = jest.mocked(IntentLauncher.startActivityAsync);

const APP = Application as unknown as { nativeApplicationVersion: string };
const CONSTANTS = Constants as unknown as { executionEnvironment: string };
const RN = Platform as unknown as { OS: string };

const RELEASES_FEED = 'https://github.com/Winde/libib-helper/releases.atom';

function entry(version: string, notes = 'Release notes') {
  return `
    <entry>
      <title>v${version}</title>
      <link rel="alternate" href="https://github.com/Winde/libib-helper/releases/tag/v${version}" />
      <content type="html">&lt;p&gt;${notes}&lt;/p&gt;</content>
    </entry>
  `;
}

function feed(...versions: string[]) {
  return `<feed>${versions.map((version) => entry(version)).join('')}</feed>`;
}

function apkUrl(version: string) {
  return `https://github.com/Winde/libib-helper/releases/download/v${version}/rpg-scanner-v${version}.apk`;
}

function response(body: string, ok = true, status = 200) {
  return { ok, status, text: jest.fn(async () => body) };
}

/** Serves the Atom feed and marks only the given APK tags as existing. */
function serveFeed(xml: string, apks: string[]) {
  mockFetch.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === 'HEAD') {
      return { ok: apks.some((version) => url === apkUrl(version)) };
    }
    if (url === RELEASES_FEED) return response(xml);
    return response('', false, 404);
  });
}

beforeEach(() => {
  mockFetch.mockReset();
  globalThis.fetch = mockFetch as unknown as typeof fetch;
  RN.OS = 'android';
  CONSTANTS.executionEnvironment = 'bare';
  APP.nativeApplicationVersion = '1.0.0';
  downloadFileAsync.mockClear();
  startActivityAsync.mockClear();
});

describe('checkForUpdateDetailed guards', () => {
  it('does nothing outside Android', async () => {
    RN.OS = 'ios';

    const result = await checkForUpdateDetailed();

    expect(result).toEqual({
      update: null,
      error: false,
      message: 'Updates are only supported on Android.',
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('explains that Expo Go cannot install APKs', async () => {
    CONSTANTS.executionEnvironment = 'storeClient';

    const result = await checkForUpdateDetailed();

    expect(result).toEqual({
      update: null,
      error: false,
      message: 'In-app updates require the installed APK, not Expo Go.',
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('fails when the installed version cannot be read', async () => {
    APP.nativeApplicationVersion = '';

    const result = await checkForUpdateDetailed();

    expect(result).toEqual({
      update: null,
      error: true,
      message: 'Could not read the installed app version.',
    });
  });
});

describe('checkForUpdateDetailed feed handling', () => {
  it('reports an HTTP failure from the feed', async () => {
    mockFetch.mockResolvedValue(response('', false, 503));

    expect(await checkForUpdateDetailed()).toEqual({
      update: null,
      error: true,
      message: 'GitHub returned HTTP 503.',
    });
  });

  it('reports an unreachable feed', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));

    expect(await checkForUpdateDetailed()).toEqual({
      update: null,
      error: true,
      message: 'Could not reach GitHub Releases.',
    });
  });

  it('reports when the installed version is current', async () => {
    serveFeed(feed('1.0.0', '0.9.0'), []);

    const result = await checkForUpdateDetailed();

    expect(result).toEqual({
      update: null,
      error: false,
      message: 'You are on the latest version (1.0.0).',
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('ignores non-version tags in the feed', async () => {
    const xml = `
      <feed>
        ${entry('not-a-version')}
        <entry><title>v2.0.0-beta</title><link href="x" /><content>beta</content></entry>
        ${entry('1.1.0')}
      </feed>
    `;
    serveFeed(xml, ['1.1.0']);

    const result = await checkForUpdateDetailed();
    expect(result.update?.version).toBe('1.1.0');
  });

  it('errors when no newer release has an APK asset', async () => {
    serveFeed(feed('1.1.0', '1.2.0'), []);

    expect(await checkForUpdateDetailed()).toEqual({
      update: null,
      error: true,
      message: 'No newer release with an APK asset was found.',
    });
  });

  it('picks the newest release that actually has an APK', async () => {
    serveFeed(feed('1.1.0', '1.2.0', '1.3.0'), ['1.1.0', '1.3.0']);

    const result = await checkForUpdateDetailed();

    expect(result.error).toBe(false);
    expect(result.update).toMatchObject({
      version: '1.3.0',
      apkUrl: apkUrl('1.3.0'),
      releaseUrl: 'https://github.com/Winde/libib-helper/releases/tag/v1.3.0',
    });
    expect(result.update?.releases.map((release) => release.version)).toEqual([
      '1.1.0',
      '1.3.0',
    ]);
    expect(result.update?.notes).toContain('## v1.1.0');
    expect(result.update?.notes).toContain('## v1.3.0');
    // The newest APK is checked first, then the older available one.
    const headCalls = mockFetch.mock.calls.filter(([, options]) => options?.method === 'HEAD');
    expect(headCalls.map(([url]) => url)).toEqual([
      apkUrl('1.3.0'),
      apkUrl('1.2.0'),
      apkUrl('1.1.0'),
    ]);
  });

  it('compares versions numerically, not as strings', async () => {
    serveFeed(feed('1.9.0', '1.10.0', '1.2.0'), ['1.9.0', '1.10.0', '1.2.0']);

    const result = await checkForUpdateDetailed();

    expect(result.update?.version).toBe('1.10.0');
    expect(result.update?.releases.map((release) => release.version)).toEqual([
      '1.2.0',
      '1.9.0',
      '1.10.0',
    ]);
  });

  it('caps the changelog at the five newest available releases', async () => {
    const versions = ['1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0'];
    serveFeed(feed(...versions), versions);

    const result = await checkForUpdateDetailed();

    expect(result.update?.releases.map((release) => release.version)).toEqual([
      '1.2.0',
      '1.3.0',
      '1.4.0',
      '1.5.0',
      '1.6.0',
    ]);
    expect(
      mockFetch.mock.calls.filter(([, options]) => options?.method === 'HEAD'),
    ).toHaveLength(5);
  });

  it('falls back to a release-tag URL when the feed has no link', async () => {
    const xml = `
      <feed>
        <entry><title>v1.1.0</title><content>No link</content></entry>
      </feed>
    `;
    serveFeed(xml, ['1.1.0']);

    const result = await checkForUpdateDetailed();

    expect(result.update?.releaseUrl).toBe(
      'https://github.com/Winde/libib-helper/releases/tag/v1.1.0',
    );
    expect(result.update?.notes).toContain('No link');
  });

  it('turns HTML release notes into plain text', async () => {
    const xml = `
      <feed>
        <entry>
          <title>v1.1.0</title>
          <link href="https://example.com/v1.1.0" />
          <content>&lt;h2&gt;Changes&lt;/h2&gt;&lt;p&gt;First&lt;br/&gt;Second &amp; more&lt;/p&gt;</content>
        </entry>
      </feed>
    `;
    serveFeed(xml, ['1.1.0']);

    const result = await checkForUpdateDetailed();
    expect(result.update?.releases[0].notes).toBe('Changes\nFirst\nSecond & more');
  });

  it('uses a placeholder when a release has no notes', async () => {
    const xml = `
      <feed>
        <entry><title>v1.1.0</title><link href="https://example.com/v1.1.0" /></entry>
      </feed>
    `;
    serveFeed(xml, ['1.1.0']);

    const result = await checkForUpdateDetailed();
    expect(result.update?.notes).toContain('No release notes.');
  });
});

describe('checkForUpdate', () => {
  it('returns only the update value', async () => {
    serveFeed(feed('1.1.0'), ['1.1.0']);
    expect((await checkForUpdate())?.version).toBe('1.1.0');
  });

  it('returns null when there is no update', async () => {
    serveFeed(feed('1.0.0'), []);
    expect(await checkForUpdate()).toBeNull();
  });
});

describe('downloadAndInstallUpdate', () => {
  const update: AppUpdate = {
    version: '1.2.0',
    apkUrl: apkUrl('1.2.0'),
    releaseUrl: 'https://example.com/v1.2.0',
    notes: '',
    releases: [],
  };

  it('downloads the APK and opens the package installer', async () => {
    await downloadAndInstallUpdate(update);

    expect(downloadFileAsync).toHaveBeenCalledWith(
      apkUrl('1.2.0'),
      expect.objectContaining({ uri: expect.stringContaining('rpg-scanner-1.2.0-') }),
    );
    expect(startActivityAsync).toHaveBeenCalledWith(
      'android.intent.action.VIEW',
      expect.objectContaining({
        data: expect.stringContaining('file:///cache/rpg-scanner-1.2.0-'),
        type: 'application/vnd.android.package-archive',
        flags: 1,
      }),
    );
  });

  it('rejects installation on non-Android platforms', async () => {
    RN.OS = 'ios';
    await expect(downloadAndInstallUpdate(update)).rejects.toThrow(
      'APK updates are only supported on Android.',
    );
    expect(downloadFileAsync).not.toHaveBeenCalled();
  });
});
