jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaProvider: ({ children }: { children: import('react').ReactNode }) =>
      React.createElement(View, null, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
}));

jest.mock('expo-file-system', () => {
  class File {
    uri: string;

    constructor(_directory: unknown, name: string) {
      this.uri = `file:///cache/${name}`;
    }

    static downloadFileAsync = jest.fn(async () => undefined);
  }

  return { File, Paths: { cache: '/cache' } };
});

jest.mock('../src/shelves/coverCandidates', () => {
  const actual = jest.requireActual('../src/shelves/coverCandidates');
  return {
    ...actual,
    itemCoverCandidates: jest.fn(async () => []),
  };
});

jest.mock('../src/coverScore', () => {
  const actual = jest.requireActual('../src/coverScore');
  return {
    ...actual,
    reviewCoverCandidates: jest.fn(async () => []),
    prepareLocalCover: jest.fn(async () => null),
    cropCover: jest.fn(),
  };
});

jest.mock('../src/libib', () => {
  const actual = jest.requireActual('../src/libib');
  return {
    ...actual,
    uploadCover: jest.fn(),
  };
});

import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Image } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  LibibError,
  uploadCover,
  type LibibSession,
} from '../src/libib';
import type { CoverCandidate } from '../src/adapters/types';
import type { CollectionItem } from '../src/collection';
import {
  cropCover,
  prepareLocalCover,
  reviewCoverCandidates,
  type CoverCandidateReview,
  type LocalCoverReview,
} from '../src/coverScore';
import { CoverPicker } from '../src/shelves/CoverPicker';
import { itemCoverCandidates } from '../src/shelves/coverCandidates';

const mockCandidates = jest.mocked(itemCoverCandidates);
const mockReview = jest.mocked(reviewCoverCandidates);
const mockPrepare = jest.mocked(prepareLocalCover);
const mockCrop = jest.mocked(cropCover);
const mockUpload = jest.mocked(uploadCover);
const mockLaunchLibrary = jest.mocked(ImagePicker.launchImageLibraryAsync);
const mockLaunchCamera = jest.mocked(ImagePicker.launchCameraAsync);
const mockLibraryPermission = jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync);
const mockCameraPermission = jest.mocked(ImagePicker.requestCameraPermissionsAsync);

const session: LibibSession = {
  token: 'token',
  accountId: 42,
  userId: 7,
};

function item(overrides: Partial<CollectionItem> = {}): CollectionItem {
  return {
    id: '1',
    joinId: 'join-1',
    title: 'Alpha',
    creators: '',
    publisher: '',
    language: '',
    year: '',
    tags: [],
    group: '',
    coverUrl: 'https://libib.example.com/current.jpg',
    itemType: 'book',
    description: '',
    notes: '',
    isbn13: '9780306406157',
    upc: '',
    players: '',
    playTime: '',
    ageGroup: '',
    ...overrides,
  };
}

function candidate(url: string): CoverCandidate {
  return { url, source: 'shop.example.com', position: 0 };
}

function review(overrides: Partial<CoverCandidateReview> = {}): CoverCandidateReview {
  return {
    url: 'https://shop.example.com/alt.jpg',
    source: 'shop.example.com',
    score: 80,
    analysis: { crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.9 } } as never,
    cover: { uri: 'file:///crop/alt.jpg', name: 'alt.jpg', type: 'image/jpeg' },
    previewUrl: 'file:///crop/alt.jpg',
    sourceUri: 'file:///cache/original.jpg',
    hasAlpha: false,
    current: false,
    ...overrides,
  };
}

function localReview(): LocalCoverReview {
  return {
    cover: { uri: 'file:///crop/local.jpg', name: 'local.jpg', type: 'image/jpeg' },
    previewUrl: 'file:///crop/local.jpg',
    sourceUri: 'file:///picked/photo.jpg',
    hasAlpha: false,
    analysis: { crop: { x: 0, y: 0, width: 1, height: 1 } } as never,
    score: 90,
  };
}

function asset(uri = 'file:///picked/photo.jpg') {
  return {
    uri,
    fileSize: 250_000,
    fileName: 'photo.jpg',
    mimeType: 'image/jpeg',
    width: 1200,
    height: 1600,
  };
}

async function renderPicker(overrides: Partial<CollectionItem> = {}) {
  const onClose = jest.fn();
  const onUploaded = jest.fn();
  const onLogout = jest.fn();
  await render(
    <CoverPicker
      item={item(overrides)}
      session={session}
      adapterIds={['rpg']}
      apiKeys={{}}
      libraryTitle="RPG Test"
      onClose={onClose}
      onUploaded={onUploaded}
      onLogout={onLogout}
    />,
  );
  return { onClose, onUploaded, onLogout };
}

let user: ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  user = userEvent.setup();
  jest.clearAllMocks();
  mockCandidates.mockResolvedValue([]);
  mockReview.mockResolvedValue([]);
  mockPrepare.mockResolvedValue(null);
  mockCrop.mockResolvedValue({
    uri: 'file:///crop/manual.jpg',
    name: 'manual.jpg',
    type: 'image/jpeg',
  });
  mockUpload.mockResolvedValue({ outcome: 'success' });
  jest
    .spyOn(Image, 'getSize')
    .mockImplementation((_uri, success) => success(1000, 1000));
  mockLibraryPermission.mockResolvedValue({ granted: true } as never);
  mockCameraPermission.mockResolvedValue({ granted: true } as never);
  mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: null } as never);
  mockLaunchCamera.mockResolvedValue({ canceled: true, assets: null } as never);
});

describe('CoverPicker', () => {
  it('lists adapter covers and uploads the selected cropped result', async () => {
    const url = 'https://shop.example.com/alt.jpg';
    mockCandidates.mockResolvedValue([
      candidate(url),
      { ...candidate('https://libib.example.com/current.jpg'), source: 'libib' },
    ]);
    mockReview.mockImplementation(async (candidates, options) => {
      const next = (candidates ?? []).map((entry) => review({ url: entry.url }));
      next.forEach((entry) => options?.onReview?.(entry));
      return next;
    });
    const { onUploaded } = await renderPicker();

    expect(screen.getByText('CHANGE COVER')).toBeTruthy();
    expect(await screen.findByText('2 images found')).toBeTruthy();
    expect(await screen.findByText('CURRENT')).toBeTruthy();

    await user.press(screen.getByLabelText('Use cover from shop.example.com'));
    await user.press(screen.getByLabelText('Use this cover'));

    await waitFor(() =>
      expect(mockUpload).toHaveBeenCalledWith(session, 'join-1', {
        uri: 'file:///crop/alt.jpg',
        name: 'alt.jpg',
        type: 'image/jpeg',
      }),
    );
    expect(onUploaded).toHaveBeenCalledWith('file:///crop/alt.jpg');
  });

  it('preselects the highest-scoring review when the item has no cover', async () => {
    const first = 'https://shop.example.com/first.jpg';
    const best = 'https://shop.example.com/best.jpg';
    mockCandidates.mockResolvedValue([
      { ...candidate(first), source: 'first.example.com' },
      { ...candidate(best), source: 'best.example.com' },
    ]);
    mockReview.mockImplementation(async (candidates, options) => {
      const next = [
        review({ url: first, source: 'first.example.com', score: 40 }),
        review({
          url: best,
          source: 'best.example.com',
          score: 95,
          cover: { uri: 'file:///crop/best.jpg', name: 'best.jpg', type: 'image/jpeg' },
          previewUrl: 'file:///crop/best.jpg',
        }),
      ];
      next.forEach((entry) => options?.onReview?.(entry));
      return next;
    });
    await renderPicker({ coverUrl: undefined });

    expect(await screen.findByText('2 images found')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByLabelText('Use cover from best.example.com').props.accessibilityState
          ?.selected,
      ).toBe(true),
    );

    await user.press(screen.getByLabelText('Use this cover'));
    await waitFor(() =>
      expect(mockUpload).toHaveBeenCalledWith(session, 'join-1', {
        uri: 'file:///crop/best.jpg',
        name: 'best.jpg',
        type: 'image/jpeg',
      }),
    );
  });

  it('preselects a real cover over a junk current image', async () => {
    const current = 'https://libib.example.com/current.jpg';
    const best = 'https://shop.example.com/best.jpg';
    mockCandidates.mockResolvedValue([
      candidate(current),
      { ...candidate(best), source: 'best.example.com' },
    ]);
    mockReview.mockImplementation(async (candidates, options) => {
      const next = [
        review({
          url: current,
          source: 'libib',
          score: 34,
          current: true,
          analysis: { score: 20, aspect: 20 } as never,
        }),
        review({
          url: best,
          source: 'best.example.com',
          score: 95,
          cover: { uri: 'file:///crop/best.jpg', name: 'best.jpg', type: 'image/jpeg' },
          previewUrl: 'file:///crop/best.jpg',
        }),
      ];
      next.forEach((entry) => options?.onReview?.(entry));
      return next;
    });
    await renderPicker();

    expect(await screen.findByText('2 images found')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByLabelText('Use cover from best.example.com').props.accessibilityState
          ?.selected,
      ).toBe(true),
    );

    await user.press(screen.getByLabelText('Use this cover'));
    await waitFor(() =>
      expect(mockUpload).toHaveBeenCalledWith(session, 'join-1', {
        uri: 'file:///crop/best.jpg',
        name: 'best.jpg',
        type: 'image/jpeg',
      }),
    );
  });

  it('prepares and uploads an image from the photo library', async () => {
    mockPrepare.mockResolvedValue(localReview());
    mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [asset()] } as never);
    const { onUploaded } = await renderPicker();

    expect(
      await screen.findByText('No adapter covers found. Add an image from your device.'),
    ).toBeTruthy();

    await user.press(screen.getByText('Upload image'));

    await waitFor(() =>
      expect(mockPrepare).toHaveBeenCalledWith(
        'file:///picked/photo.jpg',
        expect.objectContaining({ name: 'photo.jpg' }),
      ),
    );
    expect(await screen.findByText('Your image, auto-cropped to the cover.')).toBeTruthy();

    await user.press(screen.getByLabelText('Use this cover'));

    await waitFor(() =>
      expect(mockUpload).toHaveBeenCalledWith(session, 'join-1', localReview().cover),
    );
    expect(onUploaded).toHaveBeenCalledWith('file:///crop/local.jpg');
  });

  it('takes a photo with the camera', async () => {
    mockPrepare.mockResolvedValue(localReview());
    mockLaunchCamera.mockResolvedValue({
      canceled: false,
      assets: [asset('file:///camera/game.jpg')],
    } as never);
    await renderPicker();

    await user.press(screen.getByText('Take photo'));

    await waitFor(() =>
      expect(mockPrepare).toHaveBeenCalledWith(
        'file:///camera/game.jpg',
        expect.anything(),
      ),
    );
  });

  it('reports missing permissions without opening the pickers', async () => {
    mockLibraryPermission.mockResolvedValue({ granted: false } as never);
    mockCameraPermission.mockResolvedValue({ granted: false } as never);
    await renderPicker();

    await user.press(screen.getByText('Upload image'));
    expect(
      await screen.findByText('Photo library permission is needed to choose an image.'),
    ).toBeTruthy();

    await user.press(screen.getByText('Take photo'));
    expect(
      await screen.findByText('Camera permission is needed to take a cover photo.'),
    ).toBeTruthy();
    expect(mockLaunchLibrary).not.toHaveBeenCalled();
    expect(mockLaunchCamera).not.toHaveBeenCalled();
  });

  it('explains when adapters cannot be reached', async () => {
    mockCandidates.mockRejectedValue(new Error('offline'));
    await renderPicker();

    expect(
      await screen.findByText('The adapters could not be reached right now.'),
    ).toBeTruthy();
  });

  it('explains when the item has no identifier to look up', async () => {
    await renderPicker({ isbn13: '', upc: '', coverUrl: undefined });

    expect(
      await screen.findByText(
        'Libib has no ISBN or UPC for this item, so adapters cannot look one up.',
      ),
    ).toBeTruthy();
  });

  it('surfaces upload failures and logs out on an expired session', async () => {
    const url = 'https://shop.example.com/alt.jpg';
    mockCandidates.mockResolvedValue([candidate(url)]);
    mockReview.mockImplementation(async (candidates, options) => {
      const next = review({ url: candidates?.[0]?.url ?? url });
      options?.onReview?.(next);
      return [next];
    });
    mockUpload.mockRejectedValueOnce(new Error('Cover rejected.'));
    const { onLogout } = await renderPicker();

    await screen.findByText('1 images found');
    await user.press(screen.getByLabelText('Use cover from shop.example.com'));
    await user.press(screen.getByLabelText('Use this cover'));
    expect(await screen.findByText('Cover rejected.')).toBeTruthy();

    mockUpload.mockRejectedValueOnce(new LibibError('expired', 'logout'));
    await user.press(screen.getByLabelText('Use this cover'));
    await waitFor(() => expect(onLogout).toHaveBeenCalled());
  });

  it('applies a manual crop to the selected provider image', async () => {
    const url = 'https://shop.example.com/alt.jpg';
    mockCandidates.mockResolvedValue([candidate(url)]);
    mockReview.mockImplementation(async (candidates, options) => {
      const next = review({ url: candidates?.[0]?.url ?? url });
      options?.onReview?.(next);
      return [next];
    });
    await renderPicker();

    await screen.findByText('1 images found');
    await user.press(screen.getByLabelText('Crop this cover'));
    expect(await screen.findByText('CROP COVER')).toBeTruthy();

    await user.press(screen.getByTestId('cover-crop-apply'));
    await waitFor(() => expect(mockCrop).toHaveBeenCalled());
    expect(await screen.findByText('Manually cropped. Adjust it again any time.')).toBeTruthy();

    await user.press(screen.getByLabelText('Use this cover'));
    await waitFor(() =>
      expect(mockUpload).toHaveBeenCalledWith(session, 'join-1', {
        uri: 'file:///crop/manual.jpg',
        name: 'manual.jpg',
        type: 'image/jpeg',
      }),
    );
  });

  it('closes from the header', async () => {
    const { onClose } = await renderPicker();

    await user.press(screen.getByLabelText('Back to the item details'));

    expect(onClose).toHaveBeenCalled();
  });
});


