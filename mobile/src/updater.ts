import * as Application from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

const REPO = 'Winde/libib-helper';
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases/latest`;

export interface AppUpdate {
  version: string;
  apkUrl: string;
  releaseUrl: string;
  notes: string;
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

export async function checkForUpdate(): Promise<AppUpdate | null> {
  if (Platform.OS !== 'android' || isExpoGo()) return null;

  const current = Application.nativeApplicationVersion;
  if (!current) return null;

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
    if (!response.ok) return null;

    const release = (await response.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      assets?: { name?: string; browser_download_url?: string }[];
    };

    const version = (release.tag_name ?? '').replace(/^v/i, '');
    if (!version || compareVersions(version, current) <= 0) return null;

    const asset = (release.assets ?? []).find(
      (entry) =>
        typeof entry.name === 'string' &&
        entry.name.toLowerCase().endsWith('.apk') &&
        typeof entry.browser_download_url === 'string',
    );

    if (!asset?.browser_download_url) return null;

    return {
      version,
      apkUrl: asset.browser_download_url,
      releaseUrl: release.html_url ?? `https://github.com/${REPO}/releases`,
      notes: release.body ?? '',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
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
