import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { LibibLibrary, LibibSession } from './libib';

const SESSION_KEY = 'libib.session.v1';
const LIBRARY_KEY = 'libib.library.v1';
const HISTORY_KEY = 'libib.history.v1';

export async function loadSession(): Promise<LibibSession | null> {
  const raw = await SecureStore.getItemAsync(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LibibSession;
  } catch {
    return null;
  }
}

export async function saveSession(session: LibibSession): Promise<void> {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(SESSION_KEY);
}

export async function loadLibrary(): Promise<LibibLibrary | null> {
  const raw = await AsyncStorage.getItem(LIBRARY_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LibibLibrary;
  } catch {
    return null;
  }
}

export async function saveLibrary(library: LibibLibrary): Promise<void> {
  await AsyncStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
}

export async function clearLibrary(): Promise<void> {
  await AsyncStorage.removeItem(LIBRARY_KEY);
}

export type ScanState = 'added' | 'duplicate' | 'not_found' | 'error';

export interface ScanRecord {
  ean: string;
  state: ScanState;
  title?: string;
  message?: string;
  at: number;
}

export async function loadHistory(): Promise<ScanRecord[]> {
  const raw = await AsyncStorage.getItem(HISTORY_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as ScanRecord[];
  } catch {
    return [];
  }
}

export async function addHistory(record: ScanRecord): Promise<void> {
  const existing = await loadHistory();
  const next = [record, ...existing].slice(0, 50);
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next));
}
