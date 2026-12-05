jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaProvider: ({ children }: { children: import('react').ReactNode }) =>
      React.createElement(View, null, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('../src/libib', () => {
  const actual = jest.requireActual('../src/libib');
  return {
    ...actual,
    getAllItems: jest.fn(),
  };
});

jest.mock('../src/shelves/coverCandidates', () => {
  const actual = jest.requireActual('../src/shelves/coverCandidates');
  return {
    ...actual,
    itemCoverCandidates: jest.fn(async () => []),
  };
});

import type { ComponentProps } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { CollectionScreen } from '../src/CollectionScreen';
import { clearBoxSizeCache, rememberBoxSize } from '../src/boxSizes';
import { getAllItems, LibibError, type LibibLibrary, type LibibSession } from '../src/libib';

const mockGetAllItems = jest.mocked(getAllItems);
const selectionAsync = jest.mocked(Haptics.selectionAsync);

const session: LibibSession = {
  token: 'token',
  accountId: 42,
  userId: 7,
};

const library: LibibLibrary = {
  id: 9,
  title: 'RPG Test',
  unique_count: 12,
  language: 'en',
};

const rawItems = [
  {
    id: '1',
    title: 'Alpha',
    creators: 'An Author',
    publisher: 'House',
    language: 'english',
    publish_year: '2020',
    tags: ['rpg'],
    cover_url: 'https://example.com/alpha.jpg',
    item_type: 'book',
    description: 'Alpha description',
    notes: 'A note',
    isbn13: '9780306406157',
  },
  {
    id: '2',
    title: 'The Beta',
    creators: 'Other Author',
    publisher: '',
    language: '',
    year: '',
    tags: [],
    item_type: 'boardgame',
  },
];

async function renderScreen(
  overrides: Partial<ComponentProps<typeof CollectionScreen>> = {},
) {
  const onClose = jest.fn();
  const onLogout = jest.fn();
  await render(
    <CollectionScreen
      session={session}
      library={library}
      onClose={onClose}
      onLogout={onLogout}
      {...overrides}
    />,
  );
  return { onClose, onLogout };
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  clearBoxSizeCache();
  mockGetAllItems.mockReset();
  mockGetAllItems.mockResolvedValue(rawItems);
});

describe('CollectionScreen loading and shelves', () => {
  it('shows progress while the collection loads', async () => {
    let resolveLoad: (value: unknown[]) => void = () => {};
    mockGetAllItems.mockImplementation((_session, _libraryId, onProgress) => {
      onProgress?.({ loaded: 10, total: 20 });
      return new Promise((resolve) => {
        resolveLoad = resolve;
      });
    });

    await renderScreen();

    expect(screen.getByText('Opening the stacks…')).toBeTruthy();
    expect(screen.getByText('Read 10 of 20 items')).toBeTruthy();

    await act(async () => {
      resolveLoad([]);
    });

    expect(await screen.findByText('This shelf is waiting')).toBeTruthy();
  });

  it('shows the loading count when the total is unknown', async () => {
    let resolveLoad: (value: unknown[]) => void = () => {};
    mockGetAllItems.mockImplementation((_session, _libraryId, onProgress) => {
      onProgress?.({ loaded: 4 });
      return new Promise((resolve) => {
        resolveLoad = resolve;
      });
    });

    await renderScreen();
    expect(screen.getByText('Read 4 items')).toBeTruthy();

    await act(async () => resolveLoad([]));
  });

  it('renders the library, stats and shelf groups', async () => {
    await renderScreen();

    expect(await screen.findByText('YOUR LIBRARY')).toBeTruthy();
    expect(screen.getAllByText('RPG Test').length).toBeGreaterThan(0);
    expect(screen.getByText('Volumes')).toBeTruthy();
    expect(screen.getAllByText('Publisher').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Language').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Tags').length).toBeGreaterThan(0);
    expect(screen.getByText('A–C')).toBeTruthy();
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
    expect(screen.getByText('Sorted into 1 shelf. Tap a cover to open the card.')).toBeTruthy();
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
    expect(screen.getAllByText('The Beta').length).toBeGreaterThan(0);
  });

  it('regroups when the sort changes, once per change', async () => {
    await renderScreen();
    await screen.findByText('YOUR LIBRARY');

    await fireEvent.press(screen.getByText('Creator'));

    expect(selectionAsync).toHaveBeenCalledTimes(1);
    expect((await screen.findAllByText('An Author')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Other Author').length).toBeGreaterThan(0);
    expect(screen.getByText('Sorted into 2 shelves. Tap a cover to open the card.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Creator'));
    expect(selectionAsync).toHaveBeenCalledTimes(1);
  });

  it('switches between shelves and the index', async () => {
    await renderScreen();
    await screen.findByText('YOUR LIBRARY');

    await fireEvent.press(screen.getByText('Index'));

    expect(selectionAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Every item in one index. Tap a row to open the card.')).toBeTruthy();
    expect(screen.getByText('Books')).toBeTruthy();
    expect(screen.getByText('Games')).toBeTruthy();

    await fireEvent.press(screen.getByText('Shelves'));
    expect(selectionAsync).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Every item in one index. Tap a row to open the card.')).toBeNull();
  });

  it('opens an item card from the index and closes it', async () => {
    await renderScreen();
    await screen.findByText('YOUR LIBRARY');
    await fireEvent.press(screen.getByText('Index'));

    await fireEvent.press(screen.getAllByText('Alpha')[0]);

    expect(await screen.findByText('FROM THE SHELF')).toBeTruthy();
    expect(screen.getByText('Alpha description')).toBeTruthy();
    expect(screen.getByText('A note')).toBeTruthy();
    expect(screen.getAllByText('Publisher').length).toBeGreaterThan(0);
    expect(screen.getByText('House')).toBeTruthy();
    expect(screen.getByText('ISBN-13')).toBeTruthy();
    expect(screen.getByText('9780306406157')).toBeTruthy();
    expect(screen.getByText('rpg')).toBeTruthy();

    await fireEvent.press(screen.getByText('Close'));
    await waitFor(() => expect(screen.queryByText('FROM THE SHELF')).toBeNull());
  });

  it('opens the cover picker from the item image', async () => {
    await renderScreen();
    await screen.findByText('YOUR LIBRARY');
    await fireEvent.press(screen.getByText('Index'));
    await fireEvent.press(screen.getAllByText('Alpha')[0]);

    expect(await screen.findByText('FROM THE SHELF')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Change cover image'));

    expect(await screen.findByText('CHANGE COVER')).toBeTruthy();
    expect(screen.getByText('Upload image')).toBeTruthy();
    expect(screen.getByText('Take photo')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Back to the item details'));
    await waitFor(() => expect(screen.queryByText('CHANGE COVER')).toBeNull());
    expect(screen.getByText('FROM THE SHELF')).toBeTruthy();
  });

  it('shows a game card without optional facts', async () => {
    await renderScreen();
    await screen.findByText('YOUR LIBRARY');
    await fireEvent.press(screen.getByText('Index'));

    await fireEvent.press(screen.getAllByText('The Beta')[0]);

    expect(await screen.findByText('FROM THE SHELF')).toBeTruthy();
    expect(screen.getAllByText('Games').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Other Author').length).toBeGreaterThan(0);
    // The game has no publisher, so the card has no Publisher value.
    expect(screen.queryByText('House')).toBeNull();
  });

  it('closes from the top bar', async () => {
    const { onClose } = await renderScreen();
    await screen.findByText('YOUR LIBRARY');

    await fireEvent.press(screen.getByText('Scanner'));

    expect(onClose).toHaveBeenCalled();
  });
});

describe('CollectionScreen board game identity', () => {
  const gameLibrary: LibibLibrary = {
    id: 21,
    title: 'Board Games',
    unique_count: 2,
    language: 'en',
  };

  const gameItems = [
    {
      id: 'g1',
      title: 'Brass',
      creators: 'Martin Wallace',
      publisher: 'Roxley',
      item_type: 'boardgame',
      players: '2–4',
      play_time: '120 min',
      age_group: '14+',
      ean_isbn13: '5060453692998',
    },
    {
      id: 'g2',
      title: 'Cascadia',
      creators: 'Randy Flynn',
      publisher: 'Flatout Games',
      item_type: 'boardgame',
      players: '1–4',
      play_time: '45 min',
    },
  ];

  beforeEach(() => {
    mockGetAllItems.mockResolvedValue(gameItems);
  });

  it('dresses the shelf as a games room', async () => {
    await renderScreen({ library: gameLibrary });

    expect(await screen.findByText('YOUR GAME SHELF')).toBeTruthy();
    expect(screen.getByText('Designer')).toBeTruthy();
    expect(screen.getByText('GAME CATALOGUE')).toBeTruthy();
    expect(screen.getByText('Worlds in boxes, waiting for the table.')).toBeTruthy();
    expect(screen.getByText('Sorted into 1 shelf. Tap a box to open the card.')).toBeTruthy();
    expect(screen.getAllByText('Games').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Designers').length).toBeGreaterThan(0);
  });

  it('opens a game card with its table facts', async () => {
    await rememberBoxSize(['5060453692998'], {
      lengthMm: 370,
      widthMm: 300,
      depthMm: 70,
      weightG: 1701,
      source: 'bgg-version',
      updatedAt: Date.now(),
    });
    await renderScreen({ library: gameLibrary });
    await screen.findByText('YOUR GAME SHELF');

    await fireEvent.press(screen.getAllByText('Brass')[0]);

    expect(await screen.findByText('FROM THE GAME SHELF')).toBeTruthy();
    expect(screen.getByText('Players')).toBeTruthy();
    expect(screen.getAllByText('2–4').length).toBeGreaterThan(0);
    expect(screen.getByText('120 min')).toBeTruthy();
    expect(screen.getByText('14+')).toBeTruthy();
    expect(screen.getByText('UPC / EAN')).toBeTruthy();
    expect(screen.getByText('5060453692998')).toBeTruthy();
    expect(screen.getByText('Box')).toBeTruthy();
    expect(screen.getByText('370 × 300 × 70 mm')).toBeTruthy();
    expect(screen.getByText('1.70 kg')).toBeTruthy();
  });
});

describe('CollectionScreen empty, error and session states', () => {
  it('shows the empty shelf state and closes', async () => {
    mockGetAllItems.mockResolvedValue([]);
    const { onClose } = await renderScreen();

    expect(await screen.findByText('This shelf is waiting')).toBeTruthy();
    await fireEvent.press(screen.getByText('Back to the scanner'));

    expect(onClose).toHaveBeenCalled();
  });

  it('shows an error and retries the load', async () => {
    mockGetAllItems.mockRejectedValueOnce(new Error('Libib is down.')).mockResolvedValueOnce(rawItems);

    await renderScreen();

    expect(await screen.findByText('The shelf could not be loaded')).toBeTruthy();
    expect(screen.getByText('Libib is down.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByText('YOUR LIBRARY')).toBeTruthy();
    expect(mockGetAllItems).toHaveBeenCalledTimes(2);
  });

  it('uses a fallback message for a non-Error failure', async () => {
    mockGetAllItems.mockRejectedValueOnce('nope').mockResolvedValueOnce([]);

    await renderScreen();

    expect(await screen.findByText('Could not load this collection.')).toBeTruthy();
  });

  it('logs out when Libib expires the session', async () => {
    mockGetAllItems.mockRejectedValue(new LibibError('expired', 'logout'));
    const { onLogout } = await renderScreen();

    await waitFor(() => expect(onLogout).toHaveBeenCalled());
  });
});
