import {
  LibibError,
  addItemByBarcode,
  createLibrary,
  createManualEntry,
  exportCollectionCsv,
  getAllItems,
  getItemPage,
  getItems,
  getLibraries,
  login,
  manualEntry,
  sessionWarnings,
  uploadCover,
  type LibibSession,
} from '../src/libib';

interface SentRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

interface FakeResponse {
  status?: number;
  text: string;
  headers?: string;
}

class FakeFormData {
  entries: [string, unknown][] = [];

  append(name: string, value: unknown) {
    this.entries.push([name, value]);
  }
}

let requests: SentRequest[] = [];
let respond: (request: SentRequest) => FakeResponse | Promise<FakeResponse>;

class FakeXMLHttpRequest {
  status = 0;

  responseText = '';

  timeout = 0;

  withCredentials = false;

  onload: (() => void) | null = null;

  onerror: (() => void) | null = null;

  ontimeout: (() => void) | null = null;

  private method = '';

  private url = '';

  private headers: Record<string, string> = {};

  private responseHeaders = '';

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  getAllResponseHeaders() {
    return this.responseHeaders;
  }

  send(body: unknown) {
    const request: SentRequest = {
      method: this.method,
      url: this.url,
      headers: { ...this.headers },
      body,
    };
    requests.push(request);

    Promise.resolve()
      .then(() => respond(request))
      .then((response) => {
        this.status = response.status ?? 200;
        this.responseText = response.text;
        this.responseHeaders = response.headers ?? '';
        this.onload?.();
      })
      .catch(() => {
        this.onerror?.();
      });
  }
}

function fieldsOf(request: SentRequest): Record<string, string> {
  const body = request.body as FakeFormData;
  const fields: Record<string, string> = {};
  for (const [name, value] of body.entries) {
    fields[name] = String(value);
  }
  return fields;
}

function json(body: unknown, status = 200): FakeResponse {
  return { status, text: JSON.stringify(body) };
}

const session: LibibSession = {
  token: 'token-123',
  accountId: 42,
  userId: 7,
  cookie: 'cookie-abc',
};

const BASE = 'https://www.libib.com';

beforeEach(() => {
  requests = [];
  respond = () => json({ outcome: 'success' });
  globalThis.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;
  globalThis.FormData = FakeFormData as unknown as typeof FormData;
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('login', () => {
  function serveLogin(overrides: Partial<Record<string, FakeResponse>> = {}) {
    respond = (request): FakeResponse => {
      for (const [path, response] of Object.entries(overrides)) {
        if (response && request.url.endsWith(path)) return response;
      }

      if (request.url.endsWith('/app/login-prefetch/submit')) {
        return json({ outcome: 'success' });
      }
      if (request.url.endsWith('/app/login/submit')) {
        return json({
          outcome: 'success',
          token: 'token-123',
          user_id: 7,
          accounts: { 42: 'RPG Test', 43: 'Second' },
        });
      }
      if (request.url.endsWith('/home/login-pre-fetch/submit')) {
        return json({ outcome: 'success' });
      }
      if (request.url.endsWith('/home/login/submit')) {
        return {
          ...json({ outcome: 'success' }),
          headers: 'set-cookie: PHPSESSID=web-cookie; path=/\r\n',
        };
      }
      return json({ outcome: 'fail' }, 404);
    };
  }

  it('signs in and stores the token, account and web cookie', async () => {
    serveLogin();

    const result = await login('  me@example.com ', 'p@ss word');

    expect(result).toEqual({
      session: {
        token: 'token-123',
        accountId: 42,
        userId: 7,
        cookie: 'web-cookie',
      },
      libraryCount: 2,
    });
    expect(requests.map((request) => request.url)).toEqual([
      `${BASE}/app/login-prefetch/submit`,
      `${BASE}/app/login/submit`,
      `${BASE}/home/login-pre-fetch/submit`,
      `${BASE}/home/login/submit`,
    ]);

    const mobilePrefetch = requests[0].body as string;
    expect(mobilePrefetch).toBe('login-email=me%40example.com');
    const mobileLogin = requests[1].body as string;
    expect(mobileLogin).toBe(
      'login-email=me%40example.com&login-password=p%40ss%20word',
    );

    expect(requests[0].headers).toMatchObject({
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Origin: 'app://libib',
      'X-App-Origin': 'app://libib',
    });
    expect(requests[2].headers).toMatchObject({
      Origin: 'https://www.libib.com',
      Referer: 'https://www.libib.com/login',
    });
  });

  it('falls back to the cookie from the sign-in prefetch', async () => {
    serveLogin({
      '/home/login-pre-fetch/submit': {
        ...json({ outcome: 'success' }),
        headers: 'set-cookie: PHPSESSID=prefetch-cookie; path=/\r\n',
      },
      '/home/login/submit': json({ outcome: 'success' }),
    });

    const result = await login('me@example.com', 'password');
    expect(result.session.cookie).toBe('prefetch-cookie');
  });

  it('rejects an unregistered email at the prefetch step', async () => {
    serveLogin({
      '/app/login-prefetch/submit': json({
        outcome: 'fail',
        error: [{ warning: 'No account for that email.' }],
      }),
    });

    await expect(login('me@example.com', 'password')).rejects.toThrow(
      'No account for that email.',
    );
    expect(requests).toHaveLength(1);
  });

  it('uses a default prefetch error message', async () => {
    serveLogin({ '/app/login-prefetch/submit': json({ outcome: 'fail' }) });

    await expect(login('me@example.com', 'password')).rejects.toThrow(
      'That email is not registered with Libib.',
    );
  });

  it('rejects a bad password', async () => {
    serveLogin({
      '/app/login/submit': json({
        outcome: 'fail',
        error: [{ warning: 'Wrong password.' }],
      }),
    });

    const error = await login('me@example.com', 'nope').catch((cause) => cause);
    expect(error).toBeInstanceOf(LibibError);
    expect(error.message).toBe('Wrong password.');
    expect(error.outcome).toBe('fail');
  });

  it('rejects a response without a token or account', async () => {
    serveLogin({
      '/app/login/submit': json({ outcome: 'success', token: '', accounts: {} }),
    });

    await expect(login('me@example.com', 'password')).rejects.toThrow(
      'Libib signed in, but did not return an account.',
    );
  });

  it('rejects when the web session cannot be established', async () => {
    serveLogin({
      '/home/login/submit': json({ outcome: 'fail' }),
    });

    await expect(login('me@example.com', 'password')).rejects.toThrow(
      'Libib signed in, but the web session could not be established.',
    );
  });

  it('rejects an unreadable response', async () => {
    serveLogin({ '/app/login-prefetch/submit': { text: '<html>oops</html>' } });

    await expect(login('me@example.com', 'password')).rejects.toThrow(
      'Unexpected response from Libib.',
    );
  });
});

describe('postMultipart endpoints', () => {
  it('loads libraries', async () => {
    const libraries = [{ id: 1, title: 'RPG', unique_count: 2 }];
    respond = () => json({ outcome: 'success', libraries });

    await expect(getLibraries(session)).resolves.toEqual(libraries);

    const request = requests[0];
    expect(request.url).toBe(`${BASE}/app/get-libraries/`);
    expect(request.headers).toMatchObject({
      Accept: 'application/json',
      Cookie: 'PHPSESSID=cookie-abc',
    });
    expect(JSON.parse(fieldsOf(request).auth)).toEqual({
      token: 'token-123',
      account_id: 42,
      user_id: 7,
    });
  });

  it('returns an empty array when libraries are missing', async () => {
    respond = () => json({ outcome: 'success' });
    expect(await getLibraries(session)).toEqual([]);
  });

  it('throws the first warning when loading libraries fails', async () => {
    respond = () =>
      json({ outcome: 'fail', error: [{ warning: 'Cannot list collections.' }] });

    await expect(getLibraries(session)).rejects.toThrow('Cannot list collections.');
  });

  it('ends the session on a logout outcome', async () => {
    respond = () => json({ outcome: 'logout' });

    const error = await getLibraries(session).catch((cause) => cause);
    expect(error).toBeInstanceOf(LibibError);
    expect(error.outcome).toBe('logout');
    expect(error.message).toBe('Your Libib session expired. Please sign in again.');
  });

  it('creates a collection with a trimmed title', async () => {
    await createLibrary(session, '  My RPGs  ');

    expect(requests[0].url).toBe(`${BASE}/app/add-collection/`);
    expect(fieldsOf(requests[0])).toMatchObject({
      'add-library-title': 'My RPGs',
      'add-library-language': 'en',
    });
  });

  it('creates a collection with a chosen language', async () => {
    await createLibrary(session, 'Libros', 'es');
    expect(fieldsOf(requests[0])['add-library-language']).toBe('es');
  });

  it('adds an item by barcode with the item type and app version', async () => {
    await addItemByBarcode(session, '9780306406157', 9, 'boardgame');

    expect(requests[0].url).toBe(`${BASE}/app/add-item/`);
    expect(fieldsOf(requests[0])).toMatchObject({
      ean: '9780306406157',
      library_id: '9',
      item_type: 'boardgame',
      app_version: '62000',
    });
  });

  it('defaults added items to books', async () => {
    await addItemByBarcode(session, '9780306406157', 9);
    expect(fieldsOf(requests[0]).item_type).toBe('book');
  });

  it('pages items with the server sort key as a plain value', async () => {
    await getItems(session, 9, 20, 'added');

    expect(requests[0].url).toBe(`${BASE}/app/get-items/`);
    const fields = fieldsOf(requests[0]);
    expect(fields.library_id).toBe('9');
    expect(fields.offset).toBe('20');
    expect(fields.order_by).toBe('added');
  });

  it('reads one item page with its cursor', async () => {
    respond = () =>
      json({
        total: 50,
        limit: 50,
        offset: 50,
        'items-info': [{ id: 1, title: 'A' }],
      });

    const page = await getItemPage(session, 9, 0, 'publish_date');

    expect(page.items).toHaveLength(1);
    expect(page.nextOffset).toBe(50);
    expect(page.limit).toBe(50);
    expect(fieldsOf(requests[0]).order_by).toBe('publish_date');
  });

  it('keeps paging when total is the page size, not the collection size', async () => {
    respond = (request) => {
      const offset = Number(fieldsOf(request).offset);
      const page =
        offset === 0
          ? [{ id: 1, title: 'A' }, { id: 2, title: 'B' }]
          : offset === 2
            ? [{ id: 3, title: 'C' }, { id: 4, title: 'D' }]
            : [];
      return json({
        total: page.length,
        limit: 2,
        offset: offset + 2,
        'items-info': page,
      });
    };
    const progress: { loaded: number; total?: number }[] = [];

    const items = await getAllItems(session, 9, (next) => progress.push(next), {
      expectedTotal: 4,
    });

    expect(items).toHaveLength(4);
    expect(requests.map((request) => fieldsOf(request).offset)).toEqual(['0', '2', '4']);
    expect(progress.at(-1)).toEqual({ loaded: 4, total: 4 });
  });

  it('stops on a short page instead of asking for an empty one', async () => {
    respond = (request) => {
      const offset = Number(fieldsOf(request).offset);
      const page =
        offset === 0
          ? [{ id: 1, title: 'A' }, { id: 2, title: 'B' }]
          : offset === 2
            ? [{ id: 3, title: 'C' }]
            : [];
      return json({
        total: page.length,
        limit: 2,
        offset: offset + 2,
        'items-info': page,
      });
    };

    const items = await getAllItems(session, 9);

    expect(items).toHaveLength(3);
    expect(requests.map((request) => fieldsOf(request).offset)).toEqual(['0', '2']);
  });

  it('advances by the returned cursor when the server skips offsets', async () => {
    respond = (request) => {
      const offset = fieldsOf(request).offset;
      return json({
        total: 1,
        limit: 1,
        offset: offset === '0' ? '50' : '120',
        'items-info':
          offset === '0'
            ? [{ id: 1, title: 'A' }]
            : offset === '50'
              ? [{ id: 51, title: 'B' }]
              : [],
      });
    };

    const items = await getAllItems(session, 9);

    expect(items).toHaveLength(2);
    expect(requests.map((request) => fieldsOf(request).offset)).toEqual(['0', '50', '120']);
  });

  it('stops when the server repeats a page instead of looping', async () => {
    respond = () =>
      json({
        total: 50,
        offset: 50,
        'items-info': [{ id: 1, title: 'A' }],
      });

    const items = await getAllItems(session, 9);

    expect(items).toHaveLength(1);
    expect(requests.map((request) => fieldsOf(request).offset)).toEqual(['0', '50']);
  });

  it('surfaces a failed item page instead of showing an empty shelf', async () => {
    respond = () =>
      json({ outcome: 'fail', error: [{ warning: 'Collection unavailable.' }] });

    await expect(getAllItems(session, 9)).rejects.toThrow('Collection unavailable.');
  });

  it('submits a manual-entry form as JSON', async () => {
    await manualEntry(session, { title: 'A Book' });

    expect(requests[0].url).toBe(`${BASE}/app/manual-entry/`);
    const fields = fieldsOf(requests[0]);
    expect(JSON.parse(fields.form_data)).toEqual({ title: 'A Book' });
    expect(fields).toMatchObject({ app_version: '62000', has_image: '0' });
  });

  it('rejects an HTTP error from a multipart endpoint', async () => {
    respond = () => json({}, 500);
    await expect(getLibraries(session)).rejects.toThrow('Libib returned HTTP 500.');
  });
});

describe('createManualEntry', () => {
  const successFlow = (overrides: Partial<Record<string, FakeResponse>> = {}) => {
    respond = (request): FakeResponse => {
      for (const [path, response] of Object.entries(overrides)) {
        if (response && request.url.endsWith(path)) return response;
      }
      if (request.url.endsWith('/library/change-active-library')) {
        return json({ outcome: 'success' });
      }
      if (request.url.endsWith('/library/manual-entry') && request.method === 'GET') {
        return {
          text: '<form><input type="hidden" name="maisc" value="token-abc" /></form>',
        };
      }
      if (request.url.endsWith('/library/manual-entry/submit')) {
        return json({ outcome: 'success', join_id: 'join-1' });
      }
      return json({}, 404);
    };
  };

  it('selects the collection, fetches the form token and submits a book', async () => {
    successFlow();

    const result = await createManualEntry(session, 9, {
      itemType: 'book',
      barcode: '9780306406157',
      title: '  A Book  ',
      creators: ' An Author ',
      publisher: ' A Publisher ',
      publishDate: '2020-05-02',
      description: 'Description',
      price: '19.99',
      tags: 'RPG, rpg, Fantasy',
      language: 'Spanish',
      group: 'Series',
      notes: 'Notes',
      lengthOf: '320',
    });

    expect(result).toEqual({
      joinId: 'join-1',
      response: { outcome: 'success', join_id: 'join-1' },
    });

    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      `POST ${BASE}/library/change-active-library`,
      `GET ${BASE}/library/manual-entry`,
      `POST ${BASE}/library/manual-entry/submit`,
    ]);

    const fields = fieldsOf(requests[2]);
    expect(fields).toMatchObject({
      'manual-entry-type': 'book',
      'manual-entry-library-select': '9',
      maisc: 'token-abc',
      title: 'A Book',
      creators: 'An Author',
      publisher: 'A Publisher',
      publish_year: '2020',
      publish_month: '05',
      publish_day: '02',
      ean_isbn13: '9780306406157',
      upc_isbn10: '',
      length_of: '320',
      number_of_players: '',
      age_group: '',
      price: '19.99',
      tags: 'rpg, fantasy, spanish',
      group: 'Series',
      notes: 'Notes',
      'manual-entry-submit': 'Submit',
    });
    expect(requests[2].headers).toMatchObject({
      Accept: 'application/json',
      Cookie: 'PHPSESSID=cookie-abc',
    });
  });

  it('sends a board game with game fields and a numeric join id', async () => {
    successFlow({
      '/library/manual-entry/submit': json({ outcome: 'success', join_id: 17 }),
    });

    const result = await createManualEntry(session, 9, {
      itemType: 'boardgame',
      barcode: '012345678905',
      title: 'A Game',
      creators: '',
      publisher: 'Publisher',
      publishDate: '2021',
      players: '2-4',
      playTime: '60 min',
      ageGroup: '10+',
      lengthOf: 'ignored',
    });

    expect(result.joinId).toBe('17');
    const fields = fieldsOf(requests[2]);
    expect(fields).toMatchObject({
      'manual-entry-type': 'boardgame',
      ean_isbn13: '',
      upc_isbn10: '012345678905',
      length_of: '60 min',
      number_of_players: '2-4',
      age_group: '10+',
      publish_year: '2021',
      publish_month: '',
      publish_day: '',
    });
  });

  it('uses explicit ISBN fields and 10-digit barcodes', async () => {
    successFlow();

    await createManualEntry(session, 9, {
      itemType: 'book',
      barcode: '0306406152',
      title: 'A Book',
      creators: '',
      publisher: '',
      publishDate: '',
      isbn13: '9780306406157',
      isbn10: '0306406152',
    });

    const fields = fieldsOf(requests[2]);
    expect(fields.ean_isbn13).toBe('9780306406157');
    expect(fields.upc_isbn10).toBe('0306406152');
    expect(fields.publish_year).toBe('');
  });

  it('accepts a response without a join id', async () => {
    successFlow({ '/library/manual-entry/submit': json({ outcome: 'success' }) });
    const result = await createManualEntry(session, 9, {
      itemType: 'book',
      barcode: '9780306406157',
      title: 'A Book',
      creators: '',
      publisher: '',
      publishDate: '',
    });
    expect(result.joinId).toBeUndefined();
  });

  it('fails when the manual-entry form token is missing', async () => {
    successFlow({ '/library/manual-entry': { text: '<form></form>' } });

    await expect(
      createManualEntry(session, 9, {
        itemType: 'book',
        barcode: '9780306406157',
        title: 'A Book',
        creators: '',
        publisher: '',
        publishDate: '',
      }),
    ).rejects.toThrow('Could not open Libib manual entry. Please sign in again.');
  });

  it('fails when the active collection cannot be selected', async () => {
    successFlow({
      '/library/change-active-library': json({
        outcome: 'fail',
        error: [{ warning: 'Collection not found.' }],
      }),
    });

    await expect(
      createManualEntry(session, 99, {
        itemType: 'book',
        barcode: '9780306406157',
        title: 'A Book',
        creators: '',
        publisher: '',
        publishDate: '',
      }),
    ).rejects.toThrow('Collection not found.');
  });

  it('reports a logout while selecting the collection', async () => {
    successFlow({ '/library/change-active-library': json({ outcome: 'logout' }) });

    const error = await createManualEntry(session, 9, {
      itemType: 'book',
      barcode: '9780306406157',
      title: 'A Book',
      creators: '',
      publisher: '',
      publishDate: '',
    }).catch((cause) => cause);

    expect(error).toMatchObject({ outcome: 'logout' });
  });

  it('throws the warning when creating the item fails', async () => {
    successFlow({
      '/library/manual-entry/submit': json({
        outcome: 'fail',
        error: [{ warning: 'That item already exists.' }],
      }),
    });

    await expect(
      createManualEntry(session, 9, {
        itemType: 'book',
        barcode: '9780306406157',
        title: 'A Book',
        creators: '',
        publisher: '',
        publishDate: '',
      }),
    ).rejects.toThrow('That item already exists.');
  });
});

describe('uploadCover', () => {
  const file = { uri: 'file:///cover.jpg', name: 'cover.jpg', type: 'image/jpeg' };

  it('uploads the join id and file', async () => {
    respond = () => json({ outcome: 'success' });

    await expect(uploadCover(session, 'join-1', file)).resolves.toEqual({
      outcome: 'success',
    });

    expect(requests[0].url).toBe(`${BASE}/app/upload-cover-image/`);
    expect(requests[0].headers).toMatchObject({
      Origin: 'app://libib',
      'X-App-Origin': 'app://libib',
    });
    const body = requests[0].body as FakeFormData;
    expect(body.entries).toEqual([
      ['auth', expect.any(String)],
      ['join_id', 'join-1'],
      ['file', file],
    ]);
  });

  it('reports a failed upload', async () => {
    respond = () =>
      json({ outcome: 'fail', error: [{ warning: 'Cover rejected.' }] });

    await expect(uploadCover(session, 'join-1', file)).rejects.toThrow(
      'Cover rejected.',
    );
  });

  it('reports an expired session', async () => {
    respond = () => json({ outcome: 'logout' });

    const error = await uploadCover(session, 'join-1', file).catch((cause) => cause);
    expect(error).toMatchObject({ outcome: 'logout' });
  });
});

describe('sessionWarnings', () => {
  it('returns warnings from a LibibError', () => {
    expect(sessionWarnings(new LibibError('failed', 'fail', ['one', 'two']))).toEqual([
      'one',
      'two',
    ]);
  });

  it('returns an empty list for other errors', () => {
    expect(sessionWarnings(new Error('other'))).toEqual([]);
    expect(sessionWarnings('string')).toEqual([]);
  });
});

describe('exportCollectionCsv', () => {
  it('reads the form token from settings and posts the collection id', async () => {
    respond = (request): FakeResponse => {
      if (request.method === 'GET') {
        return {
          text: '<form><input type="hidden" name="maisc" value="token-1"></form>',
        };
      }
      return {
        text: 'id,title\nabc,Alpha\n',
        headers:
          'Content-Type: text/csv;charset=UTF-8\r\n' +
          'Content-Disposition: attachment;filename="library_20261207.csv"',
      };
    };

    await expect(exportCollectionCsv(session, 9)).resolves.toEqual({
      csv: 'id,title\nabc,Alpha\n',
      filename: 'library_20261207.csv',
    });

    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({
      method: 'GET',
      url: `${BASE}/settings`,
      headers: { Cookie: 'PHPSESSID=cookie-abc' },
    });
    expect(requests[1]).toMatchObject({
      method: 'POST',
      url: `${BASE}/settings/export-library/submit`,
      headers: {
        Cookie: 'PHPSESSID=cookie-abc',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
    expect(requests[1].body).toBe(
      'maisc=token-1&settings-export-library-submit=Export&settings-library-export-id=9',
    );
  });

  it('needs the web session cookie captured at login', async () => {
    await expect(
      exportCollectionCsv({ ...session, cookie: undefined }, 9),
    ).rejects.toThrow('web session');
    expect(requests).toHaveLength(0);
  });

  it('reports a settings page without the export token as an expired session', async () => {
    respond = () => ({ text: '<html>Please sign in</html>' });

    const error = await exportCollectionCsv(session, 9).catch((cause) => cause);
    expect(error).toBeInstanceOf(LibibError);
    expect(error).toMatchObject({ outcome: 'logout' });
    expect(requests).toHaveLength(1);
  });

  it('rejects a response that is not a CSV', async () => {
    respond = (request): FakeResponse =>
      request.method === 'GET'
        ? { text: '<input name="maisc" value="token-1">' }
        : { text: '<html>login</html>', headers: 'Content-Type: text/html' };

    await expect(exportCollectionCsv(session, 9)).rejects.toThrow('did not return a CSV');
  });
});
