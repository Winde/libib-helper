jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaProvider: ({ children }: { children: import('react').ReactNode }) =>
      React.createElement(View, null, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

jest.mock('expo-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    CameraView: (props: Record<string, unknown>) =>
      React.createElement(View, { testID: 'camera', ...props }),
    useCameraPermissions: jest.fn(),
  };
});

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
}));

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

jest.mock('../src/updater', () => ({
  checkForUpdate: jest.fn(),
  checkForUpdateDetailed: jest.fn(),
  downloadAndInstallUpdate: jest.fn(),
}));

jest.mock('../src/storage', () => ({
  loadSession: jest.fn(),
  saveSession: jest.fn(),
  clearSession: jest.fn(),
  loadLibrary: jest.fn(),
  saveLibrary: jest.fn(),
  clearLibrary: jest.fn(),
  loadHistory: jest.fn(async () => []),
  addHistory: jest.fn(async () => undefined),
  loadAdapterConfig: jest.fn(),
  saveAdapterConfig: jest.fn(),
  loadApiKeys: jest.fn(),
  saveApiKeys: jest.fn(),
}));

jest.mock('../src/libib', () => {
  const actual = jest.requireActual('../src/libib');
  return {
    ...actual,
    login: jest.fn(),
    getLibraries: jest.fn(),
    createLibrary: jest.fn(),
    addItemByBarcode: jest.fn(),
    createManualEntry: jest.fn(),
    uploadCover: jest.fn(),
  };
});

jest.mock('../src/enrichment', () => ({
  resolveExternalBook: jest.fn(),
}));

jest.mock('../src/coverScore', () => ({
  reviewCoverCandidates: jest.fn(async () => []),
  chooseCoverFromReviews: jest.fn(() => null),
  cropCover: jest.fn(),
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';
import App from '../App';
import {
  chooseCoverFromReviews,
  reviewCoverCandidates,
} from '../src/coverScore';
import { resolveExternalBook } from '../src/enrichment';
import type { EnrichedBook } from '../src/enrichment';
import {
  LibibError,
  addItemByBarcode,
  createLibrary,
  createManualEntry,
  getLibraries,
  login,
  uploadCover,
  type LibibLibrary,
  type LibibSession,
} from '../src/libib';
import {
  addHistory,
  clearLibrary,
  clearSession,
  loadAdapterConfig,
  loadApiKeys,
  loadLibrary,
  loadSession,
  saveLibrary,
  saveSession,
} from '../src/storage';
import { checkForUpdate } from '../src/updater';
import { MemoryCacheStorage, setCacheStorageForTests } from '../src/cache';

const mockLogin = jest.mocked(login);
const mockGetLibraries = jest.mocked(getLibraries);
const mockCreateLibrary = jest.mocked(createLibrary);
const mockAddItem = jest.mocked(addItemByBarcode);
const mockCreateManualEntry = jest.mocked(createManualEntry);
const mockUploadCover = jest.mocked(uploadCover);
const mockResolveBook = jest.mocked(resolveExternalBook);
const mockReviewCovers = jest.mocked(reviewCoverCandidates);
const mockChooseCover = jest.mocked(chooseCoverFromReviews);
const mockCheckForUpdate = jest.mocked(checkForUpdate);
const mockUseCameraPermissions = jest.mocked(useCameraPermissions);
const mockLoadSession = jest.mocked(loadSession);
const mockLoadLibrary = jest.mocked(loadLibrary);
const mockLoadAdapterConfig = jest.mocked(loadAdapterConfig);
const mockLoadApiKeys = jest.mocked(loadApiKeys);
const mockAddHistory = jest.mocked(addHistory);

const session: LibibSession = {
  token: 'token',
  accountId: 42,
  userId: 7,
  cookie: 'cookie',
};

const library: LibibLibrary = {
  id: 9,
  title: 'RPG Test',
  unique_count: 3,
  language: 'en',
};

const enrichedBook: EnrichedBook = {
  title: 'The Book',
  creators: 'An Author',
  publisher: 'A Publisher',
  publishDate: '2020',
  description: 'A full description of the book.',
  price: '19.99',
  coverUrl: 'https://example.com/cover.jpg',
  sourceUrl: 'https://example.com/book',
  sourceName: 'example.com',
  isbn13: '9780786970100',
  isbn10: '0786970105',
  language: 'spanish',
  sources: [{ name: 'example.com', url: 'https://example.com/book' }],
};

async function renderApp() {
  await render(<App />);
}

async function scan(code = '9780786970100') {
  await fireEvent.changeText(
    screen.getByPlaceholderText('Type an ISBN or UPC'),
    code,
  );
  await fireEvent.press(screen.getByText('Add'));
}

beforeEach(() => {
  jest.clearAllMocks();
  setCacheStorageForTests(new MemoryCacheStorage());
  mockLoadSession.mockResolvedValue(null);
  mockLoadLibrary.mockResolvedValue(null);
  mockLoadAdapterConfig.mockResolvedValue({ version: 1, byLibrary: {} });
  mockLoadApiKeys.mockResolvedValue({});
  mockCheckForUpdate.mockResolvedValue(null);
  mockUseCameraPermissions.mockReturnValue([{ granted: true }, jest.fn()] as never);
  mockAddHistory.mockResolvedValue(undefined);
  mockReviewCovers.mockResolvedValue([]);
  mockChooseCover.mockReturnValue(null);
});

describe('boot and sign-in', () => {
  it('shows the login screen when no session is stored', async () => {
    await renderApp();

    expect(await screen.findByText('Scan role-playing books into Libib.')).toBeTruthy();
    expect(mockLoadSession).toHaveBeenCalled();
    expect(mockLoadLibrary).toHaveBeenCalled();
    expect(mockLoadAdapterConfig).toHaveBeenCalled();
    expect(mockLoadApiKeys).toHaveBeenCalled();
  });

  it('validates the sign-in form before calling Libib', async () => {
    await renderApp();
    await screen.findByText('Scan role-playing books into Libib.');

    await fireEvent.press(screen.getByText('Sign in to Libib'));

    expect(screen.getByText('Enter your Libib email and password.')).toBeTruthy();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('signs in, stores the session and opens the only collection', async () => {
    mockLogin.mockResolvedValue({ session, libraryCount: 1 });
    mockGetLibraries.mockResolvedValue([library]);
    mockLoadLibrary.mockResolvedValue(null);

    await renderApp();
    await screen.findByText('Scan role-playing books into Libib.');

    await fireEvent.changeText(
      screen.getByPlaceholderText('you@example.com'),
      'me@example.com',
    );
    await fireEvent.changeText(
      screen.getByPlaceholderText('Your Libib password'),
      'secret',
    );
    await fireEvent.press(screen.getByText('Sign in to Libib'));

    expect(await screen.findByText('Libib Scanner')).toBeTruthy();
    expect(mockLogin).toHaveBeenCalledWith('me@example.com', 'secret');
    expect(saveSession).toHaveBeenCalledWith(session);
    expect(saveLibrary).toHaveBeenCalledWith(library);
    expect(mockCheckForUpdate).toHaveBeenCalled();
  });

  it('shows the picker when the account has several collections', async () => {
    const second = { ...library, id: 10, title: 'Board Games' };
    mockLogin.mockResolvedValue({ session, libraryCount: 2 });
    mockGetLibraries.mockResolvedValue([library, second]);

    await renderApp();
    await screen.findByText('Scan role-playing books into Libib.');
    await fireEvent.changeText(
      screen.getByPlaceholderText('you@example.com'),
      'me@example.com',
    );
    await fireEvent.changeText(
      screen.getByPlaceholderText('Your Libib password'),
      'secret',
    );
    await fireEvent.press(screen.getByText('Sign in to Libib'));

    expect(await screen.findByText('Pick where scans should go.')).toBeTruthy();
    expect(screen.getByText('RPG Test')).toBeTruthy();
    expect(screen.getByText('Board Games')).toBeTruthy();

    await fireEvent.press(screen.getByText('Board Games'));

    expect(await screen.findByText('Libib Scanner')).toBeTruthy();
    expect(saveLibrary).toHaveBeenLastCalledWith(second);
  });

  it('reports a sign-in failure', async () => {
    mockLogin.mockRejectedValue(new LibibError('Wrong password.', 'fail'));

    await renderApp();
    await screen.findByText('Scan role-playing books into Libib.');
    await fireEvent.changeText(
      screen.getByPlaceholderText('you@example.com'),
      'me@example.com',
    );
    await fireEvent.changeText(
      screen.getByPlaceholderText('Your Libib password'),
      'wrong',
    );
    await fireEvent.press(screen.getByText('Sign in to Libib'));

    expect(await screen.findByText('Wrong password.')).toBeTruthy();
  });
});

describe('scanner flow', () => {
  beforeEach(() => {
    mockLoadSession.mockResolvedValue(session);
    mockLoadLibrary.mockResolvedValue(library);
  });

  it('adds a barcode Libib already knows', async () => {
    mockAddItem.mockResolvedValue({ outcome: 'success', info: 'Saved to Libib.' });

    await renderApp();
    await screen.findByText('Libib Scanner');
    await scan();

    expect(await screen.findByText('Saved to Libib.')).toBeTruthy();
    expect(screen.getByText('Added')).toBeTruthy();
    expect(mockAddItem).toHaveBeenCalledWith(
      session,
      '9780786970100',
      library.id,
      'book',
    );
    expect(mockAddHistory).toHaveBeenCalledWith(
      expect.objectContaining({ ean: '9780786970100', state: 'added' }),
    );
  });

  it('reports a duplicate', async () => {
    mockAddItem.mockResolvedValue({
      outcome: 'duplicate',
      info: 'Already in this collection.',
    });

    await renderApp();
    await screen.findByText('Libib Scanner');
    await scan();

    expect(await screen.findByText('Already in this collection.')).toBeTruthy();
    expect(screen.getByText('Already there')).toBeTruthy();
  });

  it('reports an unknown barcode without lookup adapters', async () => {
    mockLoadAdapterConfig.mockResolvedValue({
      version: 1,
      byLibrary: { '9': [] },
    });
    mockAddItem.mockResolvedValue({
      outcome: 'fail',
      error: [{ warning: 'Not in Libib.' }],
    });

    await renderApp();
    await screen.findByText('Libib Scanner');
    await scan();

    expect(
      await screen.findByText(
        'Not in Libib, and no lookup adapters are enabled for this collection.',
      ),
    ).toBeTruthy();
    expect(mockResolveBook).not.toHaveBeenCalled();
  });

  it('shows a review form from the lookup adapters and adds the item', async () => {
    mockAddItem.mockResolvedValue({
      outcome: 'fail',
      error: [{ warning: 'Not in Libib.' }],
    });
    mockResolveBook.mockResolvedValue(enrichedBook);
    mockCreateManualEntry.mockResolvedValue({
      joinId: 'join-1',
      response: { outcome: 'success' },
    });
    mockUploadCover.mockResolvedValue({ outcome: 'success' });

    await renderApp();
    await screen.findByText('Libib Scanner');
    await scan();

    expect(await screen.findByText('Review & add')).toBeTruthy();
    expect(screen.getByDisplayValue('The Book')).toBeTruthy();
    expect(screen.getByDisplayValue('An Author')).toBeTruthy();
    expect(screen.getByText(/Metadata from example.com/)).toBeTruthy();

    await fireEvent.press(screen.getByText('Add to Libib'));

    expect(await screen.findByText('Added to Libib with cover art.')).toBeTruthy();
    expect(mockCreateManualEntry).toHaveBeenCalledWith(
      session,
      library.id,
      expect.objectContaining({
        itemType: 'book',
        barcode: '9780786970100',
        isbn13: '9780786970100',
        title: 'The Book',
        creators: 'An Author',
        publisher: 'A Publisher',
        tags: expect.stringContaining('spanish'),
      }),
    );
    expect(mockUploadCover).toHaveBeenCalledWith(
      session,
      'join-1',
      expect.objectContaining({
        name: expect.stringContaining('libib-cover-'),
        type: 'image/jpeg',
      }),
    );
  });

  it('hands RPG cover candidates to the cover scorer', async () => {
    mockAddItem.mockResolvedValue({
      outcome: 'fail',
      error: [{ warning: 'Not in Libib.' }],
    });
    const candidates = [
      {
        url: 'https://example.com/cover.jpg',
        source: 'example.com',
        position: 0,
        prior: 3,
      },
      {
        url: 'https://shop.example.com/cover.jpg',
        source: 'shop.example.com',
        position: 0,
        prior: 3,
      },
    ];
    mockResolveBook.mockResolvedValue({ ...enrichedBook, coverCandidates: candidates });

    await renderApp();
    await screen.findByText('Libib Scanner');
    await scan();
    await screen.findByText('Review & add');

    await waitFor(() => {
      expect(mockReviewCovers).toHaveBeenCalledWith(candidates, {
        defaultUrl: 'https://example.com/cover.jpg',
        maxCandidates: 8,
        onReview: expect.any(Function),
      });
    });
    expect(mockChooseCover).toHaveBeenCalledWith([], {
      defaultUrl: 'https://example.com/cover.jpg',
    });
  });

  it('shows alternate covers under the proposed cover and switches to one', async () => {
    mockAddItem.mockResolvedValue({
      outcome: 'fail',
      error: [{ warning: 'Not in Libib.' }],
    });
    const candidates = [
      {
        url: 'https://example.com/cover.jpg',
        source: 'example.com',
        position: 0,
        prior: 3,
      },
      {
        url: 'https://shop.example.com/cover.jpg',
        source: 'shop.example.com',
        position: 0,
        prior: 3,
      },
    ];
    mockResolveBook.mockResolvedValue({ ...enrichedBook, coverCandidates: candidates });
    mockReviewCovers.mockResolvedValue([
      {
        url: 'https://example.com/cover.jpg',
        source: 'example.com',
        score: 82,
        analysis: {},
        cover: { uri: 'file:///cache/current.jpg', name: 'current.jpg', type: 'image/jpeg' },
        previewUrl: 'file:///cache/current.jpg',
        current: true,
      },
      {
        url: 'https://shop.example.com/cover.jpg',
        source: 'shop.example.com',
        score: 78,
        analysis: {},
        cover: { uri: 'file:///cache/alternate.jpg', name: 'alternate.jpg', type: 'image/jpeg' },
        previewUrl: 'file:///cache/alternate.jpg',
        current: false,
      },
    ] as never);
    mockCreateManualEntry.mockResolvedValue({
      joinId: 'join-1',
      response: { outcome: 'success' },
    });
    mockUploadCover.mockResolvedValue({ outcome: 'success' });

    await renderApp();
    await screen.findByText('Libib Scanner');
    await scan();
    await screen.findByText('Review & add');

    expect(await screen.findByText('Other covers found')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Use cover from shop.example.com'));
    await fireEvent.press(screen.getByText('Add to Libib'));

    expect(await screen.findByText('Added to Libib with cover art.')).toBeTruthy();
    expect(mockUploadCover).toHaveBeenCalledWith(
      session,
      'join-1',
      expect.objectContaining({ uri: 'file:///cache/alternate.jpg' }),
    );
  });

  it('logs out when Libib expires the session', async () => {
    mockAddItem.mockRejectedValue(
      new LibibError('Your Libib session expired.', 'logout'),
    );

    await renderApp();
    await screen.findByText('Libib Scanner');
    await scan();

    expect(await screen.findByText('Scan role-playing books into Libib.')).toBeTruthy();
    expect(clearSession).toHaveBeenCalled();
    expect(clearLibrary).toHaveBeenCalled();
  });

  it('shows an update banner when a release is available', async () => {
    mockCheckForUpdate.mockResolvedValue({
      version: '2.0.0',
      apkUrl: 'https://example.com/app.apk',
      releaseUrl: 'https://example.com/release',
      notes: '## v2.0.0\nChanges',
      releases: [{ version: '2.0.0', notes: 'Changes', releaseUrl: 'https://example.com/release' }],
    });

    await renderApp();

    expect(await screen.findByText('Update v2.0.0 available')).toBeTruthy();
    expect(screen.getByText("What's new")).toBeTruthy();
  });
});

describe('collection screen', () => {
  beforeEach(() => {
    mockLoadSession.mockResolvedValue(session);
    mockLoadLibrary.mockResolvedValue(null);
  });

  it('lists collections from Libib and lets the user choose one', async () => {
    const boardGames = { ...library, id: 10, title: 'Board Games' };
    mockGetLibraries.mockResolvedValue([library, boardGames]);

    await renderApp();

    expect(await screen.findByText('Pick where scans should go.')).toBeTruthy();
    expect(screen.getByText('RPG Test')).toBeTruthy();
    expect(screen.getByText('Board Games')).toBeTruthy();
    expect(screen.getByText('Lookup: RPG')).toBeTruthy();
    expect(screen.getByText('Lookup: Tabletop')).toBeTruthy();

    await fireEvent.press(screen.getByText('RPG Test'));

    expect(await screen.findByText('Libib Scanner')).toBeTruthy();
    expect(saveLibrary).toHaveBeenCalledWith(library);
  });

  it('creates a collection and reloads the list', async () => {
    mockGetLibraries.mockResolvedValue([]);
    mockCreateLibrary.mockResolvedValue({ outcome: 'success' });

    await renderApp();
    await screen.findByText('No collections yet');

    await fireEvent.press(screen.getByText('Create collection'));

    expect(mockCreateLibrary).toHaveBeenCalledWith(session, 'My Library');
    await waitFor(() => expect(mockGetLibraries).toHaveBeenCalledTimes(2));
  });

  it('logs out from the collection screen', async () => {
    mockGetLibraries.mockResolvedValue([]);

    await renderApp();
    await screen.findByText('Pick where scans should go.');
    await fireEvent.press(screen.getByText('Log out'));

    expect(await screen.findByText('Scan role-playing books into Libib.')).toBeTruthy();
    expect(clearSession).toHaveBeenCalled();
  });
});
