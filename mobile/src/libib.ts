import { normalizeTags } from './tags';

const BASE_URL = 'https://www.libib.com';
const APP_VERSION = '62000';
export interface LibibSession {
  token: string;
  accountId: number;
  userId: number;
  cookie?: string;
}

export interface LibibLibrary {
  id: number;
  title: string;
  unique_count: number;
  language?: string;
}

/** Libib item types understood by the mobile and manual-entry endpoints. */
export type LibibItemType = 'book' | 'boardgame';

/**
 * Libib's wire values for item types. The endpoints are undocumented, so this
 * is the single place to change if a board game is rejected under a different
 * value.
 */
const LIBIB_ITEM_TYPE: Record<LibibItemType, string> = {
  book: 'book',
  boardgame: 'boardgame',
};

export interface LibibWarning {
  name?: string;
  warning?: string;
}

export interface LibibResponse {
  outcome?: 'success' | 'duplicate' | 'fail' | 'logout';
  info?: string;
  title?: string;
  error?: LibibWarning[];
  [key: string]: unknown;
}

export class LibibError extends Error {
  readonly outcome?: string;
  readonly warnings: string[];

  constructor(message: string, outcome?: string, warnings: string[] = []) {
    super(message);
    this.name = 'LibibError';
    this.outcome = outcome;
    this.warnings = warnings;
  }
}

function warningText(data: LibibResponse): string[] {
  return (data.error ?? [])
    .map((entry) => entry.warning ?? entry.name ?? '')
    .filter((entry): entry is string => entry.length > 0);
}

function parseJson(text: string): LibibResponse {
  try {
    return JSON.parse(text) as LibibResponse;
  } catch {
    throw new LibibError('Unexpected response from Libib.', undefined, [text.slice(0, 200)]);
  }
}

function safeSetHeader(xhr: XMLHttpRequest, name: string, value: string): void {
  try {
    xhr.setRequestHeader(name, value);
  } catch {
    // Some runtimes reject otherwise-forbidden headers. The native cookie jar
    // and the server's session still handle auth in that case.
  }
}

function xhrForm(
  path: string,
  body: string,
  web = false,
): Promise<{ status: number; text: string; headers: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE_URL}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = 25000;
    safeSetHeader(xhr, 'Content-Type', 'application/x-www-form-urlencoded');
    safeSetHeader(xhr, 'Accept', 'application/json');
    safeSetHeader(xhr, 'Origin', web ? 'https://www.libib.com' : 'app://libib');
    if (web) {
      safeSetHeader(xhr, 'Referer', 'https://www.libib.com/login');
    } else {
      safeSetHeader(xhr, 'X-App-Origin', 'app://libib');
    }

    xhr.onload = () =>
      resolve({
        status: xhr.status,
        text: xhr.responseText,
        headers: xhr.getAllResponseHeaders(),
      });
    xhr.onerror = () => reject(new LibibError('Network request failed. Check your connection.'));
    xhr.ontimeout = () => reject(new LibibError('Libib did not respond in time.'));
    xhr.send(body);
  });
}

function extractSessionCookie(headers: string): string | undefined {
  const match = headers.match(/set-cookie:\s*PHPSESSID=([^;\r\n]+)/i);
  return match?.[1];
}

function authBlob(session: LibibSession): string {
  return JSON.stringify({
    token: session.token,
    account_id: session.accountId,
    user_id: session.userId,
  });
}

async function postMultipart(
  session: LibibSession | undefined,
  path: string,
  fields: Record<string, string | number>,
): Promise<LibibResponse> {
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => {
    form.append(key, String(value));
  });

  const text = await new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE_URL}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = 30000;
    safeSetHeader(xhr, 'Accept', 'application/json');
    safeSetHeader(xhr, 'Origin', 'app://libib');
    safeSetHeader(xhr, 'X-App-Origin', 'app://libib');

    if (session?.cookie) {
      safeSetHeader(xhr, 'Cookie', `PHPSESSID=${session.cookie}`);
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 500) {
        resolve(xhr.responseText);
      } else {
        reject(new LibibError(`Libib returned HTTP ${xhr.status}.`));
      }
    };
    xhr.onerror = () => reject(new LibibError('Network request failed. Check your connection.'));
    xhr.ontimeout = () => reject(new LibibError('Libib did not respond in time.'));
    xhr.send(form);
  });

  const data = parseJson(text);
  console.log('[libib]', path, '->', data.outcome ?? '(no outcome)');

  if (data.outcome === 'logout') {
    throw new LibibError('Your Libib session expired. Please sign in again.', 'logout');
  }

  return data;
}

async function webLogin(email: string, password: string): Promise<string | undefined> {
  const encodedEmail = encodeURIComponent(email.trim());

  const prefetch = await xhrForm(
    '/home/login-pre-fetch/submit',
    `login-email=${encodedEmail}`,
    true,
  );
  const prefetchData = parseJson(prefetch.text);
  if (prefetchData.outcome === 'fail') {
    throw new LibibError(
      warningText(prefetchData)[0] ?? 'Libib web sign-in failed.',
      prefetchData.outcome,
      warningText(prefetchData),
    );
  }

  const result = await xhrForm(
    '/home/login/submit',
    `login-email=${encodedEmail}&login-password=${encodeURIComponent(password)}`,
    true,
  );
  const data = parseJson(result.text);
  if (data.outcome !== 'success') {
    throw new LibibError(
      warningText(data)[0] ?? 'Libib signed in, but the web session could not be established.',
      data.outcome,
      warningText(data),
    );
  }

  return extractSessionCookie(result.headers) ?? extractSessionCookie(prefetch.headers);
}

export async function login(
  email: string,
  password: string,
): Promise<{ session: LibibSession; libraryCount: number }> {
  const prefetchBody = `login-email=${encodeURIComponent(email.trim())}`;
  const prefetch = await xhrForm('/app/login-prefetch/submit', prefetchBody);
  const prefetchData = parseJson(prefetch.text);

  if (prefetchData.outcome === 'fail') {
    throw new LibibError(
      warningText(prefetchData)[0] ?? 'That email is not registered with Libib.',
    );
  }

  const loginBody = `${prefetchBody}&login-password=${encodeURIComponent(password)}`;
  const result = await xhrForm('/app/login/submit', loginBody);
  const data = parseJson(result.text);

  if (data.outcome !== 'success') {
    throw new LibibError(
      warningText(data)[0] ?? 'Libib rejected that email and password.',
      data.outcome,
    );
  }

  const token = typeof data.token === 'string' ? data.token : '';
  const userId = typeof data.user_id === 'number' ? data.user_id : 0;
  const accounts = (data.accounts ?? {}) as Record<string, unknown>;
  const accountKeys = Object.keys(accounts);
  const accountId = Number(accountKeys[0] ?? 0);

  if (!token || !accountId) {
    throw new LibibError('Libib signed in, but did not return an account.');
  }

  const webCookie = await webLogin(email, password);

  return {
    session: {
      token,
      accountId,
      userId,
      cookie: webCookie,
    },
    libraryCount: accountKeys.length,
  };
}

export async function getLibraries(session: LibibSession): Promise<LibibLibrary[]> {
  const data = await postMultipart(session, '/app/get-libraries/', {
    auth: authBlob(session),
  });

  if (data.outcome === 'fail') {
    throw new LibibError(warningText(data)[0] ?? 'Could not load your collections.');
  }

  return (data.libraries ?? []) as LibibLibrary[];
}

export async function createLibrary(
  session: LibibSession,
  title: string,
  language = 'en',
): Promise<LibibResponse> {
  return postMultipart(session, '/app/add-collection/', {
    auth: authBlob(session),
    'add-library-title': title.trim(),
    'add-library-language': language,
  });
}

export async function addItemByBarcode(
  session: LibibSession,
  ean: string,
  libraryId: number,
  itemType: LibibItemType = 'book',
): Promise<LibibResponse> {
  return postMultipart(session, '/app/add-item/', {
    auth: authBlob(session),
    ean,
    library_id: String(libraryId),
    item_type: LIBIB_ITEM_TYPE[itemType],
    app_version: APP_VERSION,
  });
}

/** Sort keys the item endpoint accepts as a plain `order_by` value. */
export type LibibItemSort =
  | 'title_sort_key'
  | 'creators_sort_key'
  | 'added'
  | 'publish_date';

export async function getItems(
  session: LibibSession,
  libraryId: number,
  offset = 0,
  orderBy: LibibItemSort = 'title_sort_key',
): Promise<LibibResponse> {
  return postMultipart(session, '/app/get-items/', {
    auth: authBlob(session),
    library_id: String(libraryId),
    offset: String(offset),
    order_by: orderBy,
  });
}

export interface ItemPage {
  items: unknown[];
  /** Libib reports the current page's item count as `total`, not the collection total. */
  pageTotal?: number;
  /** The cursor Libib returns for the next request. */
  nextOffset?: number;
  /** The server's page size, usually 50. */
  limit?: number;
}

export interface ItemPageProgress {
  loaded: number;
  /** Optional expected collection size, supplied by the caller. */
  total?: number;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** The undocumented endpoint has used `items-info`; keep tolerant aliases. */
export function readItemPage(data: LibibResponse): ItemPage {
  const items =
    [data['items-info'], data.items, data['items-info-data']].find(Array.isArray) ?? [];

  return {
    items,
    pageTotal: numberOf(data.total ?? data['total-items'] ?? data.total_count),
    nextOffset: numberOf(data.offset),
    limit: numberOf(data.limit),
  };
}

/** Reads one page of a collection and turns a Libib failure into an error. */
export async function getItemPage(
  session: LibibSession,
  libraryId: number,
  offset = 0,
  orderBy: LibibItemSort = 'title_sort_key',
): Promise<ItemPage> {
  const data = await getItems(session, libraryId, offset, orderBy);
  if (data.outcome === 'fail') {
    throw new LibibError(
      warningText(data)[0] ?? 'Could not load this collection.',
      data.outcome,
      warningText(data),
    );
  }
  return readItemPage(data);
}

/**
 * Reads every page of a collection. Libib's `total` is the current page's
 * count, so it cannot be used to stop: pages are followed by the `offset`
 * cursor the server returns, or by the number of items when no cursor is
 * present, until an empty or repeated page.
 */
export async function getAllItems(
  session: LibibSession,
  libraryId: number,
  onProgress?: (progress: ItemPageProgress) => void,
  options: { maxItems?: number; expectedTotal?: number; orderBy?: LibibItemSort } = {},
): Promise<unknown[]> {
  const maxItems = options.maxItems ?? 5000;
  const expectedTotal =
    typeof options.expectedTotal === 'number' && options.expectedTotal > 0
      ? options.expectedTotal
      : undefined;
  const all: unknown[] = [];
  let offset = 0;
  let previousSignature = '';

  for (let page = 0; page < 200 && all.length < maxItems; page += 1) {
    const { items, nextOffset, limit } = await getItemPage(
      session,
      libraryId,
      offset,
      options.orderBy ?? 'title_sort_key',
    );
    if (!items.length) break;

    const signature = JSON.stringify(items);
    if (signature === previousSignature) break;
    previousSignature = signature;

    all.push(...items);
    onProgress?.({
      loaded: Math.min(all.length, maxItems),
      total: expectedTotal,
    });

    // A short page means the collection ended, so skip the extra empty request.
    if (limit !== undefined && limit > 0 && items.length < limit) break;

    const next = nextOffset !== undefined && nextOffset > offset ? nextOffset : offset + items.length;
    if (next <= offset) break;
    offset = next;
  }

  return all.slice(0, maxItems);
}

export interface CollectionCsvExport {
  csv: string;
  filename?: string;
}

function htmlInputValue(html: string, name: string): string | undefined {
  const tag = html.match(new RegExp(`<input\\b[^>]*name=["']${name}["'][^>]*>`, 'i'))?.[0];
  return tag?.match(/\bvalue=["']([^"']*)["']/i)?.[1];
}

function responseHeader(headers: string, name: string): string | undefined {
  const match = headers.match(new RegExp(`^${name}:\\s*(.+)$`, 'mi'));
  return match?.[1]?.trim();
}

/**
 * Downloads one collection's CSV through the website's Settings export form.
 * The mobile endpoints have no export call; this reuses the web session cookie
 * captured at login and the form's `maisc` token. Callers should treat any
 * failure as "Libib unavailable" and fall back to the local cache.
 */
export async function exportCollectionCsv(
  session: LibibSession,
  libraryId: number,
): Promise<CollectionCsvExport> {
  if (!session.cookie) {
    throw new LibibError('Export needs a Libib web session. Please sign in again.');
  }

  const settings = await xhrRequest({
    method: 'GET',
    path: '/settings',
    session,
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      Origin: BASE_URL,
      Referer: `${BASE_URL}/settings`,
    },
  });

  const maisc = htmlInputValue(settings.text, 'maisc');
  if (!maisc) {
    throw new LibibError('Could not open Libib settings. Please sign in again.', 'logout');
  }

  const body = [
    `maisc=${encodeURIComponent(maisc)}`,
    'settings-export-library-submit=Export',
    `settings-library-export-id=${libraryId}`,
  ].join('&');

  const result = await xhrRequest({
    method: 'POST',
    path: '/settings/export-library/submit',
    session,
    headers: {
      Accept: 'text/csv,text/html;q=0.9,*/*;q=0.8',
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: BASE_URL,
      Referer: `${BASE_URL}/settings`,
    },
    body,
    timeoutMs: 60000,
  });

  const contentType = responseHeader(result.headers, 'Content-Type') ?? '';
  if (!/text\/csv/i.test(contentType)) {
    throw new LibibError('Libib did not return a CSV file. The session may have expired.');
  }

  const disposition = responseHeader(result.headers, 'Content-Disposition') ?? '';
  const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1];

  return { csv: result.text, filename };
}

export async function manualEntry(
  session: LibibSession,
  formData: Record<string, unknown>,
): Promise<LibibResponse> {
  return postMultipart(session, '/app/manual-entry/', {
    auth: authBlob(session),
    form_data: JSON.stringify(formData),
    app_version: APP_VERSION,
    has_image: '0',
  });
}

interface XhrRequestOptions {
  method: 'GET' | 'POST';
  path: string;
  session?: LibibSession;
  headers?: Record<string, string>;
  body?: string | FormData;
  timeoutMs?: number;
}

function xhrRequest(
  options: XhrRequestOptions,
): Promise<{ status: number; text: string; headers: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(options.method, `${BASE_URL}${options.path}`);
    xhr.withCredentials = true;
    xhr.timeout = options.timeoutMs ?? 30000;

    safeSetHeader(xhr, 'Accept', options.headers?.Accept ?? 'application/json');
    if (options.session?.cookie) {
      safeSetHeader(xhr, 'Cookie', `PHPSESSID=${options.session.cookie}`);
    }
    Object.entries(options.headers ?? {}).forEach(([name, value]) => {
      if (name !== 'Accept') safeSetHeader(xhr, name, value);
    });

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 500) {
        resolve({ status: xhr.status, text: xhr.responseText, headers: xhr.getAllResponseHeaders() });
      } else {
        reject(new LibibError(`Libib returned HTTP ${xhr.status}.`));
      }
    };
    xhr.onerror = () => reject(new LibibError('Network request failed. Check your connection.'));
    xhr.ontimeout = () => reject(new LibibError('Libib did not respond in time.'));
    xhr.send(options.body ?? null);
  });
}

async function fetchManualEntryToken(session: LibibSession): Promise<string> {
  const result = await xhrRequest({
    method: 'GET',
    path: '/library/manual-entry',
    session,
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      Origin: 'https://www.libib.com',
      Referer: 'https://www.libib.com/library/manual-entry',
    },
  });

  const match = result.text.match(/name="maisc"[^>]*value="([^"]+)"/i);
  if (!match) {
    throw new LibibError('Could not open Libib manual entry. Please sign in again.');
  }
  return match[1];
}

async function setActiveLibrary(session: LibibSession, libraryId: number): Promise<void> {
  const form = new FormData();
  form.append('library_id', String(libraryId));

  const result = await xhrRequest({
    method: 'POST',
    path: '/library/change-active-library',
    session,
    headers: {
      Accept: 'application/json',
      Origin: 'https://www.libib.com',
      Referer: 'https://www.libib.com/library/manual-entry',
    },
    body: form,
  });

  const data = parseJson(result.text);
  if (data.outcome === 'logout') {
    throw new LibibError('Your Libib session expired. Please sign in again.', 'logout');
  }
  if (data.outcome === 'fail') {
    throw new LibibError(
      warningText(data)[0] ?? 'Could not select that collection in Libib.',
      'fail',
      warningText(data),
    );
  }
}

export interface ManualEntryDraft {
  itemType: LibibItemType;
  barcode: string;
  title: string;
  creators: string;
  publisher: string;
  publishDate: string;
  isbn13?: string;
  isbn10?: string;
  description?: string;
  price?: string;
  tags?: string;
  language?: string;
  group?: string;
  notes?: string;
  lengthOf?: string;
  players?: string;
  playTime?: string;
  ageGroup?: string;
}

export async function createManualEntry(
  session: LibibSession,
  libraryId: number,
  draft: ManualEntryDraft,
): Promise<{ joinId?: string; response: LibibResponse }> {
  await setActiveLibrary(session, libraryId);
  const maisc = await fetchManualEntryToken(session);
  const [year = '', month = '', day = ''] = draft.publishDate.split('-');
  const tags = normalizeTags([...(draft.tags ?? '').split(','), draft.language ?? '']);
  const isGame = draft.itemType === 'boardgame';

  // Board games usually carry a UPC-A (12 digits) or EAN-13; books carry an
  // ISBN. Libib stores the non-ISBN values in the same two identifier fields.
  const isbn13 =
    draft.isbn13 || (draft.barcode.length === 13 ? draft.barcode : '');
  const upcOrIsbn10 =
    draft.isbn10 ||
    (draft.barcode.length === 12 || draft.barcode.length === 10 ? draft.barcode : '');

  const fields: Record<string, string> = {
    'manual-entry-type': LIBIB_ITEM_TYPE[draft.itemType],
    'manual-entry-library-select': String(libraryId),
    maisc,
    title: draft.title.trim(),
    creators: draft.creators.trim(),
    description: draft.description ?? '',
    publisher: draft.publisher.trim(),
    publish_year: year,
    publish_month: month,
    publish_day: day,
    ean_isbn13: isbn13,
    upc_isbn10: upcOrIsbn10,
    length_of: isGame ? draft.playTime ?? '' : draft.lengthOf ?? '',
    number_of_players: draft.players ?? '',
    age_group: draft.ageGroup ?? '',
    price: draft.price ?? '',
    tags: tags.join(', '),
    group: draft.group ?? '',
    notes: draft.notes ?? '',
    'manual-entry-submit': 'Submit',
  };

  const form = new FormData();
  Object.entries(fields).forEach(([name, value]) => form.append(name, value));

  const result = await xhrRequest({
    method: 'POST',
    path: '/library/manual-entry/submit',
    session,
    headers: {
      Accept: 'application/json',
      Origin: 'https://www.libib.com',
      Referer: 'https://www.libib.com/library/manual-entry',
    },
    body: form,
    timeoutMs: 60000,
  });

  const data = parseJson(result.text);
  if (data.outcome === 'logout') {
    throw new LibibError('Your Libib session expired. Please sign in again.', 'logout');
  }
  if (data.outcome === 'fail') {
    throw new LibibError(warningText(data)[0] ?? 'Libib could not create this item.', 'fail', warningText(data));
  }

  const rawJoin = data.join_id;
  const joinId =
    typeof rawJoin === 'string' ? rawJoin : typeof rawJoin === 'number' ? String(rawJoin) : undefined;

  return { joinId, response: data };
}

export interface CoverFile {
  uri: string;
  name: string;
  type: string;
}

export async function uploadCover(
  session: LibibSession,
  joinId: string,
  file: CoverFile,
): Promise<LibibResponse> {
  const form = new FormData();
  form.append('auth', authBlob(session));
  form.append('join_id', joinId);
  form.append('file', {
    uri: file.uri,
    name: file.name,
    type: file.type,
  } as unknown as Blob);

  const result = await xhrRequest({
    method: 'POST',
    path: '/app/upload-cover-image/',
    session,
    headers: {
      Accept: 'application/json',
      Origin: 'app://libib',
      'X-App-Origin': 'app://libib',
    },
    body: form,
    timeoutMs: 60000,
  });

  const data = parseJson(result.text);
  if (data.outcome === 'logout') {
    throw new LibibError('Your Libib session expired. Please sign in again.', 'logout');
  }
  if (data.outcome === 'fail') {
    throw new LibibError(warningText(data)[0] ?? 'Libib could not upload the cover.', 'fail', warningText(data));
  }
  return data;
}

export function sessionWarnings(error: unknown): string[] {
  return error instanceof LibibError ? error.warnings : [];
}
