import * as Application from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

const REPO = 'Winde/libib-helper';
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=20`;

export interface UpdateRelease {
  version: string;
  notes: string;
  releaseUrl: string;
}

export interface AppUpdate {
  version: string;
  apkUrl: string;
  releaseUrl: string;
  notes: string;
  releases: UpdateRelease[];
}

function isExpoGo(): boolean {
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
}

function versionParts(version: string): number[] {
  return version
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .map((part) => Number.parseInt(part, 10))
    .map((part) => (Number.isFinite(part) ? part : 0));
}

function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export interface UpdateCheckResult {
  update: AppUpdate | null;
  error: boolean;
  message?: string;
}

export async function checkForUpdateDetailed(): Promise<UpdateCheckResult> {
  if (Platform.OS !== 'android') {
    return { update: null, error: false, message: 'Updates are only supported on Android.' };
  }

  if (isExpoGo()) {
    return {
      update: null,
      error: false,
      message: 'In-app updates require the installed APK, not Expo Go.',
    };
  }

  const current = Application.nativeApplicationVersion;
  if (!current) {
    return { update: null, error: true, message: 'Could not read the installed app version.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(RELEASES_API, {
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'RPG-Scanner',
      },
    });
    if (!response.ok) {
      return {
        update: null,
        error: true,
        message: `GitHub returned HTTP ${response.status}.`,
      };
    }

    const releases = (await response.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      draft?: boolean;
      prerelease?: boolean;
      assets?: { name?: string; browser_download_url?: string }[];
    }[];

    const candidates = releases
      .filter((release) => !release.draft && !release.prerelease)
      .map((release) => {
        const version = (release.tag_name ?? '').replace(/^v/i, '');
        const asset = (release.assets ?? []).find(
          (entry) =>
            typeof entry.name === 'string' &&
            entry.name.toLowerCase().endsWith('.apk') &&
            typeof entry.browser_download_url === 'string',
        );
        return { release, version, asset };
      })
      .filter((entry) => Boolean(entry.version && entry.asset?.browser_download_url))
      .sort((a, b) => compareVersions(a.version, b.version));

    if (candidates.length === 0) {
      return { update: null, error: true, message: 'No published release has an APK asset.' };
    }

    const newer = candidates.filter((entry) => compareVersions(entry.version, current) > 0);
    if (newer.length === 0) {
      return { update: null, error: false, message: `You are on the latest version (${current}).` };
    }

    const latest = newer[newer.length - 1];
    if (!latest.asset?.browser_download_url) {
      return { update: null, error: true, message: 'The newest release has no APK asset.' };
    }

    const releasesForUpdate: UpdateRelease[] = newer.map((entry) => ({
      version: entry.version,
      notes: entry.release.body ?? '',
      releaseUrl: entry.release.html_url ?? `https://github.com/${REPO}/releases`,
    }));

    return {
      update: {
        version: latest.version,
        apkUrl: latest.asset.browser_download_url,
        releaseUrl: latest.release.html_url ?? `https://github.com/${REPO}/releases`,
        notes: releasesForUpdate
          .map((entry) => `## v${entry.version}\n${entry.notes || 'No release notes.'}`)
          .join('\n\n'),
        releases: releasesForUpdate,
      },
      error: false,
    };
  } catch {
    return { update: null, error: true, message: 'Could not reach GitHub Releases.' };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForUpdate(): Promise<AppUpdate | null> {
  const result = await checkForUpdateDetailed();
  return result.update;
}

export async function downloadAndInstallUpdate(update: AppUpdate): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('APK updates are only supported on Android.');
  }

  const destination = new File(Paths.cache, `rpg-scanner-${update.version}-${Date.now()}.apk`);
  await File.downloadFileAsync(update.apkUrl, destination);

  const uri = destination.contentUri ?? destination.uri;
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: uri,
    type: 'application/vnd.android.package-archive',
    flags: 1,
  });
}
