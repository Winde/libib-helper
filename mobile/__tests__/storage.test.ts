import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  addHistory,
  clearLibrary,
  clearSession,
  loadAdapterConfig,
  loadApiKeys,
  loadHistory,
  loadLibrary,
  loadSession,
  saveAdapterConfig,
  saveApiKeys,
  saveLibrary,
  saveSession,
  type ScanRecord,
} from '../src/storage';
import type { LibibLibrary, LibibSession } from '../src/libib';

const secureStore = SecureStore as unknown as { __reset: () => void };

const session: LibibSession = {
  token: 'token-123',
  accountId: 42,
  userId: 7,
  cookie: 'cookie-abc',
};

const library: LibibLibrary = {
  id: 9,
  title: 'RPG Test',
  unique_count: 12,
  language: 'en',
};

beforeEach(async () => {
  await AsyncStorage.clear();
  secureStore.__reset();
  jest.clearAllMocks();
});

describe('session storage', () => {
  it('returns null when nothing is stored', async () => {
    expect(await loadSession()).toBeNull();
  });

  it('saves and restores a session through SecureStore', async () => {
    await saveSession(session);
    expect(await loadSession()).toEqual(session);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'libib.session.v1',
      JSON.stringify(session),
    );
  });

  it('clears the session', async () => {
    await saveSession(session);
    await clearSession();
    expect(await loadSession()).toBeNull();
  });

  it('returns null for corrupt session data', async () => {
    await SecureStore.setItemAsync('libib.session.v1', '{not json');
    expect(await loadSession()).toBeNull();
  });
});

describe('library storage', () => {
  it('returns null when nothing is stored', async () => {
    expect(await loadLibrary()).toBeNull();
  });

  it('saves and restores a library through AsyncStorage', async () => {
    await saveLibrary(library);
    expect(await loadLibrary()).toEqual(library);
  });

  it('clears the library', async () => {
    await saveLibrary(library);
    await clearLibrary();
    expect(await loadLibrary()).toBeNull();
  });

  it('returns null for corrupt library data', async () => {
    await AsyncStorage.setItem('libib.library.v1', 'not json');
    expect(await loadLibrary()).toBeNull();
  });
});

describe('scan history', () => {
  function record(index: number): ScanRecord {
    return {
      ean: String(9780000000000 + index),
      state: index % 2 === 0 ? 'added' : 'duplicate',
      title: `Book ${index}`,
      message: 'message',
      at: index,
    };
  }

  it('returns an empty list when nothing is stored', async () => {
    expect(await loadHistory()).toEqual([]);
  });

  it('adds the newest record first', async () => {
    await addHistory(record(1));
    await addHistory(record(2));

    expect((await loadHistory()).map((entry) => entry.title)).toEqual([
      'Book 2',
      'Book 1',
    ]);
  });

  it('keeps only the latest 50 records', async () => {
    for (let index = 0; index < 55; index += 1) {
      await addHistory(record(index));
    }

    const history = await loadHistory();
    expect(history).toHaveLength(50);
    expect(history[0].title).toBe('Book 54');
    expect(history[49].title).toBe('Book 5');
  });

  it('returns an empty list for corrupt history data', async () => {
    await AsyncStorage.setItem('libib.history.v1', '{broken');
    expect(await loadHistory()).toEqual([]);
  });
});

describe('adapter configuration', () => {
  it('returns an empty configuration when nothing is stored', async () => {
    expect(await loadAdapterConfig()).toEqual({ version: 1, byLibrary: {} });
  });

  it('saves and restores per-library adapter order', async () => {
    const config = {
      version: 1 as const,
      byLibrary: { '1': ['tabletop'], '2': ['rpg', 'tabletop'] },
    };

    await saveAdapterConfig(config);
    expect(await loadAdapterConfig()).toEqual(config);
  });

  it('fills in missing sections from an older/corrupt shape', async () => {
    await AsyncStorage.setItem('libib.adapters.v1', JSON.stringify({ version: 1 }));
    expect(await loadAdapterConfig()).toEqual({ version: 1, byLibrary: {} });
  });

  it('returns the empty configuration for invalid JSON', async () => {
    await AsyncStorage.setItem('libib.adapters.v1', 'not json');
    expect(await loadAdapterConfig()).toEqual({ version: 1, byLibrary: {} });
  });
});

describe('API key storage', () => {
  it('returns an empty object when nothing is stored', async () => {
    expect(await loadApiKeys()).toEqual({});
  });

  it('saves and restores both keys through SecureStore', async () => {
    const keys = { bggToken: 'bgg-token', gameUpcKey: 'game-key' };

    await saveApiKeys(keys);

    expect(await loadApiKeys()).toEqual(keys);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'libib.api-keys.v1',
      JSON.stringify(keys),
    );
  });

  it('stores only the keys that are set', async () => {
    await saveApiKeys({ bggToken: 'bgg-token' });

    expect(await loadApiKeys()).toEqual({ bggToken: 'bgg-token' });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'libib.api-keys.v1',
      JSON.stringify({ bggToken: 'bgg-token' }),
    );
  });

  it('deletes the stored value when no keys remain', async () => {
    await saveApiKeys({ bggToken: 'bgg-token' });
    await saveApiKeys({});

    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('libib.api-keys.v1');
    expect(await loadApiKeys()).toEqual({});
  });

  it('ignores non-string values and corrupt JSON', async () => {
    await SecureStore.setItemAsync(
      'libib.api-keys.v1',
      JSON.stringify({ bggToken: 123, gameUpcKey: 'ok' }),
    );
    expect(await loadApiKeys()).toEqual({ bggToken: undefined, gameUpcKey: 'ok' });

    await SecureStore.setItemAsync('libib.api-keys.v1', '{broken');
    expect(await loadApiKeys()).toEqual({});
  });
});
