jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaProvider: ({ children }: { children: import('react').ReactNode }) =>
      React.createElement(View, null, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('../src/backup', () => ({
  createBackup: jest.fn(),
}));

jest.mock('../src/backupExport', () => ({
  ...jest.requireActual('../src/backupExport'),
  saveBackupToFolder: jest.fn(),
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { BackupSheet } from '../src/BackupSheet';
import { createBackup, type BackupResult } from '../src/backup';
import { saveBackupToFolder, mimeTypeFor } from '../src/backupExport';

const mockCreateBackup = jest.mocked(createBackup);
const mockSave = jest.mocked(saveBackupToFolder);

const session = { token: 't', accountId: 1, userId: 2, cookie: 'c' };
const library = { id: 9, title: 'Rol', unique_count: 2 };

const result: BackupResult = {
  directory: 'file:///backups/x',
  manifestUri: 'file:///backups/x/manifest.json',
  createdAt: Date.UTC(2026, 11, 7, 12, 0, 0),
  libraries: [
    {
      id: 9,
      title: 'Rol',
      source: 'libib',
      rows: 2,
      clean: true,
      csv: 'Rol-9.csv',
      items: 'Rol-9.json',
      covers: { copied: 2, missing: 0 },
      purged: 0,
    },
  ],
  totals: { libraries: 1, rows: 2, covers: 2, missing: 0 },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSave.mockResolvedValue('content://folder');
});

describe('BackupSheet', () => {
  it('runs a backup and saves the finished snapshot to a folder', async () => {
    mockCreateBackup.mockResolvedValue(result);
    const onClose = jest.fn();

    await render(
      <BackupSheet
        visible
        session={session}
        libraries={[library]}
        onClose={onClose}
      />,
    );

    await fireEvent.press(screen.getByText('Back up now'));

    await waitFor(() =>
      expect(screen.getByText('1 collection · 2 items · 2 covers')).toBeTruthy(),
    );
    expect(screen.getByText('LIBIB CSV')).toBeTruthy();
    expect(mockCreateBackup).toHaveBeenCalledWith(
      session,
      expect.objectContaining({ libraries: [library] }),
    );

    await fireEvent.press(screen.getByText('Save to folder'));

    await waitFor(() =>
      expect(screen.getByText('Saved to the folder you picked.')).toBeTruthy(),
    );
    expect(mockSave).toHaveBeenCalledWith(result);
  });

  it('shows the cached-copy warning and a failed export message', async () => {
    mockCreateBackup.mockResolvedValue({
      ...result,
      libraries: [
        {
          ...result.libraries[0],
          source: 'cache',
          clean: false,
          error: 'offline',
          covers: { copied: 1, missing: 1 },
        },
      ],
      totals: { libraries: 1, rows: 2, covers: 1, missing: 1 },
    });

    await render(
      <BackupSheet visible session={session} libraries={[library]} onClose={jest.fn()} />,
    );

    await fireEvent.press(screen.getByText('Back up now'));

    await waitFor(() => expect(screen.getByText('SAVED COPY')).toBeTruthy());
    expect(screen.getByText('1 item without a cover')).toBeTruthy();
    expect(screen.getByText('offline')).toBeTruthy();
  });

  it('reports a backup that could not start', async () => {
    mockCreateBackup.mockRejectedValue(new Error('No collections to back up.'));

    await render(
      <BackupSheet visible session={session} libraries={[]} onClose={jest.fn()} />,
    );

    await fireEvent.press(screen.getByText('Back up now'));

    await waitFor(() =>
      expect(screen.getByText('No collections to back up.')).toBeTruthy(),
    );
  });
});

describe('backup export helpers', () => {
  it('maps the snapshot file types to MIME types', () => {
    expect(mimeTypeFor('manifest.json')).toBe('application/json');
    expect(mimeTypeFor('Rol-9.csv')).toBe('text/csv');
    expect(mimeTypeFor('cover.JPG')).toBe('image/jpeg');
    expect(mimeTypeFor('cover.webp')).toBe('image/webp');
    expect(mimeTypeFor('notes')).toBe('application/octet-stream');
  });
});
