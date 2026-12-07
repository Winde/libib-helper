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
    getItemPage: jest.fn(),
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
import { getCache, MemoryCacheStorage, setCacheStorageForTests } from '../src/cache';
import { normalizeCollectionItems } from '../src/collection';
import { clearBoxSizeCache, rememberBoxSize } from '../src/boxSizes';
import {
  getItemPage,
  LibibError,
  type ItemPage,
  type LibibLibrary,
  type LibibSession,
} from '../src/libib';

const mockGetItemPage = jest.mocked(getItemPage);

function page(
  items: unknown[],
  options: { nextOffset?: number; limit?: number } = {},
): ItemPage {
  const limit = options.limit ?? 50;
  return {
    items,
    pageTotal: items.length,
    limit,
    nextOffset: options.nextOffset ?? items.length,
  };
}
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
  setCacheStorageForTests(new MemoryCacheStorage());
  mockGetItemPage.mockReset();
  mockGetItemPage.mockResolvedValue(page(rawItems));
});

describe('CollectionScreen loading and shelves', () => {
  it('shows the loading screen until the first page arrives', async () => {
    let resolveLoad: (value: ItemPage) => void = () => {};
    mockGetItemPage.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    );

    await renderScreen();

    expect(screen.getByText('Opening the stacks…')).toBeTruthy();
    expect(screen.getByText('Asking Libib for the first shelf')).toBeTruthy();

    await act(async () => {
      resolveLoad(page([]));
    });

    expect(await screen.findByText('This shelf is waiting')).toBeTruthy();
  });

  it('paints cached items first and keeps them when Libib is offline', async () => {
    const cache = await getCache();
    await cache.upsertPage(
      9,
      normalizeCollectionItems([{ id: 'cached-1', title: 'Cached Alpha' }]),
    );
    mockGetItemPage.mockRejectedValue(new Error('offline'));

    await renderScreen();

    expect(await screen.findByText('Cached Alpha')).toBeTruthy();
    expect(await screen.findByText(/Showing the saved copy/)).toBeTruthy();
    expect(screen.queryByText('Could not load this collection.')).toBeNull();
    expect(mockGetItemPage).toHaveBeenCalledTimes(1);
  });

  it('opens the backup sheet from the top bar', async () => {
    await renderScreen();
    await screen.findByText('Back up');

    await fireEvent.press(screen.getByText('Back up'));

    expect(await screen.findByText('Back up library')).toBeTruthy();
  });

  it('loads the first page, then the next page only when scrolled', async () => {
    mockGetItemPage.mockImplementation((_session, _libraryId, offset) => {
      if (offset === 0) {
        return Promise.resolve(
          page(
            [
              { id: '1', title: 'Alpha' },
              { id: '2', title: 'Beta' },
            ],
            { limit: 2, nextOffset: 2 },
          ),
        );
      }
      if (offset === 2) {
        return Promise.resolve(
          page(
            [
              { id: '3', title: 'Gamma' },
              { id: '4', title: 'Delta' },
            ],
            { limit: 2, nextOffset: 4 },
          ),
        );
      }
      return Promise.resolve(page([]));
    });

    await renderScreen();

    expect(await screen.findByText('Showing 2 of 12 items · scroll for more.')).toBeTruthy();
    expect(screen.queryAllByTestId('shelf-skeleton', { includeHiddenElements: true })).toHaveLength(0);
    expect(mockGetItemPage).toHaveBeenCalledTimes(1);
    expect(mockGetItemPage).toHaveBeenLastCalledWith(session, 9, 0, 'title_sort_key');

    await act(async () => {
      screen.getByTestId('collection-list').props.onEndReached();
    });

    expect((await screen.findAllByText('Gamma')).length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId('shelf-skeleton', { includeHiddenElements: true })).toHaveLength(0);
    expect(mockGetItemPage).toHaveBeenCalledTimes(2);
    expect(mockGetItemPage).toHaveBeenLastCalledWith(session, 9, 2, 'title_sort_key');
    expect(screen.getByText('4 of 12 loaded')).toBeTruthy();

    await act(async () => {
      screen.getByTestId('collection-list').props.onEndReached();
    });

    expect(await screen.findByText('CATALOGUE')).toBeTruthy();
    expect(screen.queryAllByTestId('shelf-skeleton', { includeHiddenElements: true })).toHaveLength(0);
    expect(mockGetItemPage).toHaveBeenCalledTimes(3);
    expect(mockGetItemPage).toHaveBeenLastCalledWith(session, 9, 4, 'title_sort_key');
  });

  it('shows skeleton shelves only while the next page is in flight', async () => {
    let release!: (value: ItemPage) => void;
    const pending = new Promise<ItemPage>((resolve) => {
      release = resolve;
    });
    mockGetItemPage
      .mockImplementationOnce(() =>
        Promise.resolve(
          page(
            [
              { id: '1', title: 'Alpha' },
              { id: '2', title: 'Beta' },
            ],
            { limit: 2, nextOffset: 2 },
          ),
        ),
      )
      .mockImplementationOnce(() => pending);

    await renderScreen();
    expect(await screen.findByText('Showing 2 of 12 items · scroll for more.')).toBeTruthy();
    expect(
      screen.queryAllByTestId('shelf-skeleton', { includeHiddenElements: true }),
    ).toHaveLength(0);

    await act(async () => {
      screen.getByTestId('collection-list').props.onEndReached();
    });

    await waitFor(() =>
      expect(
        screen.getAllByTestId('shelf-skeleton', { includeHiddenElements: true }),
      ).toHaveLength(3),
    );

    await act(async () => {
      release(
        page(
          [
            { id: '3', title: 'Gamma' },
            { id: '4', title: 'Delta' },
          ],
          { limit: 2, nextOffset: 4 },
        ),
      );
    });

    await waitFor(() =>
      expect(
        screen.queryAllByTestId('shelf-skeleton', { includeHiddenElements: true }),
      ).toHaveLength(0),
    );
    expect(screen.getAllByText('Gamma').length).toBeGreaterThan(0);
  });

  it('renders the library, stats and shelf groups', async () => {
    await renderScreen();

    expect(await screen.findByText('A–C')).toBeTruthy();
    expect(screen.getAllByText('RPG Test').length).toBeGreaterThan(0);
    expect(screen.getByText('Volumes')).toBeTruthy();
    expect(screen.getAllByText('Publisher').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Language').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Tag').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
    expect(screen.getByText('Sorted into 1 shelf. Tap a cover to open the card.')).toBeTruthy();
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
    expect(screen.getAllByText('The Beta').length).toBeGreaterThan(0);
  });

  it('asks the server for a new sort and regroups once per change', async () => {
    await renderScreen();
    await screen.findByText('A–C');

    await fireEvent.press(screen.getByText('Creator'));

    expect(selectionAsync).toHaveBeenCalledTimes(1);
    expect((await screen.findAllByText('An Author')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Other Author').length).toBeGreaterThan(0);
    expect(screen.getByText('Sorted into 2 shelves. Tap a cover to open the card.')).toBeTruthy();
    expect(mockGetItemPage).toHaveBeenLastCalledWith(session, 9, 0, 'creators_sort_key');

    await fireEvent.press(screen.getByText('Creator'));
    expect(selectionAsync).toHaveBeenCalledTimes(1);
    expect(mockGetItemPage).toHaveBeenCalledTimes(2);
  });

  it('switches between shelves and the index', async () => {
    await renderScreen();
    await screen.findByText('A–C');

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
    await screen.findByText('A–C');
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

  it('refreshes the library and its covers from the top bar', async () => {
    await renderScreen();
    await screen.findByText('A–C');
    expect(mockGetItemPage).toHaveBeenCalledTimes(1);

    await fireEvent.press(
      screen.getByLabelText('Refresh this library and its covers from Libib'),
    );

    await waitFor(() => expect(mockGetItemPage).toHaveBeenCalledTimes(2));
    expect(mockGetItemPage).toHaveBeenLastCalledWith(session, 9, 0, 'title_sort_key');
  });

  it('reloads one item cover from its card', async () => {
    const cache = await getCache();
    await cache.upsertPage(
      9,
      normalizeCollectionItems([
        { id: '1', title: 'Alpha', cover_url: 'https://example.com/alpha.jpg' },
      ]),
    );
    await cache.setCoverPath(
      9,
      '1',
      'file:///covers/alpha.jpg',
      'https://example.com/alpha.jpg',
    );

    await renderScreen();
    await screen.findByText('A–C');
    await fireEvent.press(screen.getByText('Index'));
    await fireEvent.press(screen.getAllByText('Alpha')[0]);

    expect(await screen.findByText('FROM THE SHELF')).toBeTruthy();
    await fireEvent.press(screen.getByText('↻ Refresh cover'));

    await waitFor(() =>
      expect(cache.items(9).find((entry) => entry.id === '1')?.coverPath).not.toBe(
        'file:///covers/alpha.jpg',
      ),
    );
  });

  it('opens the cover picker from the item image', async () => {
    await renderScreen();
    await screen.findByText('A–C');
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
    await screen.findByText('A–C');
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
    await screen.findByText('A–C');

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
    mockGetItemPage.mockResolvedValue(page(gameItems));
  });

  it('dresses the shelf as a games room', async () => {
    await renderScreen({ library: gameLibrary });

    expect(await screen.findByText('A–Z')).toBeTruthy();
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
    await screen.findByText('A–Z');

    await fireEvent.press(screen.getAllByLabelText('Brass')[0]);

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
    mockGetItemPage.mockResolvedValue(page([]));
    const { onClose } = await renderScreen();

    expect(await screen.findByText('This shelf is waiting')).toBeTruthy();
    await fireEvent.press(screen.getByText('Back to the scanner'));

    expect(onClose).toHaveBeenCalled();
  });

  it('shows an error and retries the load', async () => {
    mockGetItemPage
      .mockRejectedValueOnce(new Error('Libib is down.'))
      .mockResolvedValueOnce(page(rawItems));

    await renderScreen();

    expect(await screen.findByText('The shelf could not be loaded')).toBeTruthy();
    expect(screen.getByText('Libib is down.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByText('A–C')).toBeTruthy();
    expect(mockGetItemPage).toHaveBeenCalledTimes(2);
  });

  it('uses a fallback message for a non-Error failure', async () => {
    mockGetItemPage.mockRejectedValueOnce('nope').mockResolvedValueOnce(page([]));

    await renderScreen();

    expect(await screen.findByText('Could not load this collection.')).toBeTruthy();
  });

  it('shows a load-more error with a retry that keeps the first page', async () => {
    mockGetItemPage
      .mockResolvedValueOnce(page([{ id: '1', title: 'Alpha' }], { limit: 1, nextOffset: 1 }))
      .mockRejectedValueOnce(new Error('The next page failed.'))
      .mockResolvedValueOnce(page([{ id: '2', title: 'Beta' }], { limit: 1, nextOffset: 2 }));

    await renderScreen();
    expect(await screen.findByText('Showing 1 of 12 items · scroll for more.')).toBeTruthy();

    await act(async () => {
      screen.getByTestId('collection-list').props.onEndReached();
    });

    expect(await screen.findByText('The next page failed.')).toBeTruthy();
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByText('Try again'));

    expect((await screen.findAllByText('Beta')).length).toBeGreaterThan(0);
    expect(mockGetItemPage).toHaveBeenCalledTimes(3);
  });

  it('logs out when Libib expires the session', async () => {
    mockGetItemPage.mockRejectedValue(new LibibError('expired', 'logout'));
    const { onLogout } = await renderScreen();

    await waitFor(() => expect(onLogout).toHaveBeenCalled());
  });
});
