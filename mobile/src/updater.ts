import * as Application from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

const REPO = 'Winde/libib-helper';
const RELEASES_FEED = `https://github.com/${REPO}/releases.atom`;
const DOWNLOAD_BASE = `https://github.com/${REPO}/releases/download`;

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

export interface UpdateCheckResult {
  update: AppUpdate | null;
  error: boolean;
  message?: string;
}

interface FeedRelease {
  version: string;
  tag: string;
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

function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };

  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCodePoint(Number(num)))
    .replace(/&([a-z]+);/gi, (_, name: string) => named[name.toLowerCase()] ?? `&${name};`);
}

function htmlToText(html: string): string {
  return decodeEntities(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseFeed(xml: string): FeedRelease[] {
  const releases: FeedRelease[] = [];
  const entryPattern = /<entry>([\s\S]*?)<\/entry>/g;
  let match: RegExpExecArray | null;

  while ((match = entryPattern.exec(xml))) {
    const entry = match[1];
    const tag = decodeEntities(
      entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '',
    ).trim();
    const releaseUrl = decodeEntities(
      entry.match(/<link[^>]+href="([^"]+)"/i)?.[1] ?? '',
    ).trim();
    const content = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/i)?.[1] ?? '';
    const version = tag.replace(/^v/i, '').trim();

    if (!version || !/^\d+(?:\.\d+)*$/.test(version)) continue;

    releases.push({
      version,
      tag,
      releaseUrl: releaseUrl || `https://github.com/${REPO}/releases/tag/${tag}`,
      notes: htmlToText(content),
    });
  }

  return releases;
}

function apkUrlFor(tag: string): string {
  return `${DOWNLOAD_BASE}/${tag}/rpg-scanner-${tag}.apk`;
}

async function assetExists(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'RPG-Scanner' },
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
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
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(RELEASES_FEED, {
      signal: controller.signal,
      headers: {
        Accept: 'application/atom+xml',
        'User-Agent': 'RPG-Scanner',
      },
    });

    if (!response.ok) {
      return { update: null, error: true, message: `GitHub returned HTTP ${response.status}.` };
    }

    const releases = parseFeed(await response.text());
    const newer = releases
      .filter((release) => compareVersions(release.version, current) > 0)
      .sort((a, b) => compareVersions(a.version, b.version));

    if (newer.length === 0) {
      return { update: null, error: false, message: `You are on the latest version (${current}).` };
    }

    // The Atom feed has no asset list. Verify the deterministic APK URL, and
    // skip releases whose asset is missing (e.g. a failed publish).
    const available: (FeedRelease & { apkUrl: string })[] = [];
    for (const release of [...newer].reverse()) {
      const apkUrl = apkUrlFor(release.tag);
      if (await assetExists(apkUrl)) available.push({ ...release, apkUrl });
      if (available.length >= 5) break;
    }

    if (available.length === 0) {
      return {
        update: null,
        error: true,
        message: 'No newer release with an APK asset was found.',
      };
    }

    const target = available[0];
    const releasesForUpdate: UpdateRelease[] = available
      .sort((a, b) => compareVersions(a.version, b.version))
      .map((release) => ({
        version: release.version,
        notes: release.notes,
        releaseUrl: release.releaseUrl,
      }));

    return {
      update: {
        version: target.version,
        apkUrl: target.apkUrl,
        releaseUrl: target.releaseUrl,
        notes: releasesForUpdate
          .map((release) => `## v${release.version}\n${release.notes || 'No release notes.'}`)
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
