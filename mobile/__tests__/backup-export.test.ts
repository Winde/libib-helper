import { Platform } from 'react-native';
import { saveBackupToFolder } from '../src/backupExport';
import type { BackupResult } from '../src/backup';

const tree = new Map<string, unknown[]>();

class FakeFile {
  uri: string;

  name: string;

  constructor(uri: string) {
    this.uri = uri;
    this.name = uri.split('/').pop() ?? uri;
  }
}

class FakeDirectory {
  uri: string;

  name: string;

  constructor(...parts: Array<string | { uri: string }>) {
    this.uri = parts
      .map((part) => (typeof part === 'string' ? part : part.uri))
      .join('/');
    this.name = this.uri.split('/').pop() ?? '';
  }

  get exists(): boolean {
    return true;
  }

  list(): unknown[] {
    return tree.get(this.uri) ?? [];
  }
}

const saf = {
  requestDirectoryPermissionsAsync: jest.fn(async () => ({
    granted: true,
    directoryUri: 'content://picked',
  })),
  makeDirectoryAsync: jest.fn(async (parent: string, name: string) => `${parent}/${name}`),
  createFileAsync: jest.fn(
    async (parent: string, name: string, mime: string) =>
      `${parent}/${name}.${mime === 'application/json' ? 'json' : 'bin'}`,
  ),
  writeAsStringAsync: jest.fn(async () => undefined),
};

const result: BackupResult = {
  directory: 'file:///backups/x',
  manifestUri: 'file:///backups/x/manifest.json',
  createdAt: Date.UTC(2026, 11, 7, 12, 0, 0),
  libraries: [],
  totals: { libraries: 0, rows: 0, covers: 0, missing: 0 },
};

beforeEach(() => {
  jest.clearAllMocks();
  tree.clear();
  tree.set('file:///backups/x', [
    new FakeFile('file:///backups/x/manifest.json'),
    new FakeDirectory('file:///backups/x/covers'),
  ]);
  tree.set('file:///backups/x/covers', [new FakeFile('file:///backups/x/covers/cover.jpg')]);

  jest.doMock('expo-file-system', () => ({ File: FakeFile, Directory: FakeDirectory }));
  jest.doMock('expo-file-system/legacy', () => ({
    StorageAccessFramework: saf,
    readAsStringAsync: jest.fn(async () => 'base64-data'),
  }));

  jest.replaceProperty(Platform, 'OS', 'android');
});

describe('saveBackupToFolder', () => {
  it('copies the snapshot tree into the folder the user picked', async () => {
    const saved = await saveBackupToFolder(result);

    expect(saved).toBe(
      'content://picked/libib-backup-2026-12-07-12-00-00',
    );
    expect(saf.makeDirectoryAsync).toHaveBeenCalledWith(
      'content://picked',
      'libib-backup-2026-12-07-12-00-00',
    );
    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://picked/libib-backup-2026-12-07-12-00-00',
      'manifest',
      'application/json',
    );
    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://picked/libib-backup-2026-12-07-12-00-00/covers',
      'cover',
      'image/jpeg',
    );
    expect(saf.writeAsStringAsync).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the user cancels the folder picker', async () => {
    saf.requestDirectoryPermissionsAsync.mockResolvedValueOnce({
      granted: false,
      directoryUri: '',
    });
    await expect(saveBackupToFolder(result)).resolves.toBeNull();
  });

  it('leaves iOS to the in-app snapshot', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    await expect(saveBackupToFolder(result)).resolves.toBeNull();
  });
});
