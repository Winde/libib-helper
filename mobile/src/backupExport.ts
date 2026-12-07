import { Platform } from 'react-native';
import type { BackupResult } from './backup';

export function mimeTypeFor(name: string): string {
  const extension = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  switch (extension) {
    case 'json':
      return 'application/json';
    case 'csv':
      return 'text/csv';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'avif':
      return 'image/avif';
    default:
      return 'application/octet-stream';
  }
}

function baseNameFor(name: string): string {
  const extension = name.match(/\.[a-z0-9]+$/i)?.[0] ?? '';
  return extension ? name.slice(0, -extension.length) : name;
}

/**
 * Copies a finished snapshot into a folder the user picks with Android's
 * system picker, so the backup can live outside the app (Drive, SD card, PC).
 * iOS has no equivalent system folder picker here; the caller keeps the
 * in-app snapshot instead.
 */
export async function saveBackupToFolder(result: BackupResult): Promise<string | null> {
  if (Platform.OS !== 'android') return null;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Directory, File } = require('expo-file-system') as typeof import('expo-file-system');

  const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!permission.granted) return null;

  const stamp = new Date(result.createdAt)
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '-')
    .slice(0, 19);
  const target = await FileSystem.StorageAccessFramework.makeDirectoryAsync(
    permission.directoryUri,
    `libib-backup-${stamp}`,
  );

  async function copyInto(
    source: InstanceType<typeof Directory>,
    destinationUri: string,
  ): Promise<void> {
    for (const entry of source.list()) {
      if (entry instanceof Directory) {
        const child = await FileSystem.StorageAccessFramework.makeDirectoryAsync(
          destinationUri,
          entry.name,
        );
        await copyInto(entry, child);
        continue;
      }

      if (!(entry instanceof File)) continue;
      const base64 = await FileSystem.readAsStringAsync(entry.uri, { encoding: 'base64' });
      const created = await FileSystem.StorageAccessFramework.createFileAsync(
        destinationUri,
        baseNameFor(entry.name),
        mimeTypeFor(entry.name),
      );
      await FileSystem.StorageAccessFramework.writeAsStringAsync(created, base64, {
        encoding: 'base64',
      });
    }
  }

  await copyInto(new Directory(result.directory), target);
  return target;
}
