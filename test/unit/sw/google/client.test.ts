import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleFake, type GoogleFake } from '../../../fakes/googleFake.ts';
import {
  DOCS_API,
  DRIVE_API,
  DRIVE_UPLOAD_API,
  GoogleError,
  NetworkError,
  googleRequest,
} from '../../../../src/sw/google/client.ts';
import * as rateLimit from '../../../../src/sw/google/rateLimit.ts';

vi.mock('../../../../src/sw/google/rateLimit.ts', () => ({
  acquire: vi.fn(() => Promise.resolve()),
  holdAll: vi.fn(),
}));

let fake: GoogleFake;

beforeEach(() => {
  fake = createGoogleFake();
  vi.stubGlobal('fetch', fake.fetch);
  vi.stubGlobal('chrome', { identity: fake.identity });
  vi.spyOn(fake.identity, 'getAuthToken');
  vi.spyOn(fake.identity, 'removeCachedAuthToken');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(rateLimit.acquire).mockClear();
  vi.mocked(rateLimit.holdAll).mockClear();
});

const caught = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (e: unknown) => e,
  );

describe('googleRequest', () => {
  it('sends a bearer token fetched for that call and parses the JSON reply', async () => {
    const about = await googleRequest(`GET`, `${DRIVE_API}/about?fields=user`);
    await googleRequest('GET', `${DRIVE_API}/about?fields=user`);
    expect(about).toEqual({ user: fake.account });
    expect(fake.identity.getAuthToken).toHaveBeenCalledTimes(2);
    expect(fake.identity.getAuthToken).toHaveBeenCalledWith({ interactive: false });
    expect(fake.calls[0]?.token).toBe('token-1');
  });

  it('uses a 25 s timeout signal', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    await googleRequest('GET', `${DRIVE_API}/about`);
    expect(spy).toHaveBeenCalledWith(25_000);
  });

  it('rate limits reads for GET and writes otherwise, unless told', async () => {
    await googleRequest('GET', `${DRIVE_API}/about`);
    await googleRequest('POST', `${DRIVE_API}/files`, { json: { name: 'a' } });
    await googleRequest('POST', `${DRIVE_API}/files`, { json: { name: 'b' }, kind: 'read' });
    expect(vi.mocked(rateLimit.acquire).mock.calls.map(([k]) => k)).toEqual([
      'read',
      'write',
      'read',
    ]);
  });

  it('returns undefined for an empty 204 reply', async () => {
    const file = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'x' },
    });
    expect(await googleRequest('DELETE', `${DRIVE_API}/files/${file.id}`)).toBeUndefined();
  });

  describe('401', () => {
    it('removes the cached token and retries once with a fresh one', async () => {
      fake.rotateToken();
      await googleRequest('GET', `${DRIVE_API}/about`);
      expect(fake.identity.removeCachedAuthToken).toHaveBeenCalledWith({ token: 'token-1' });
      expect(fake.calls.map((c) => c.token)).toEqual(['token-1', fake.token]);
    });

    it('gives up after the second 401', async () => {
      fake.inject({ kind: 'status', status: 401, reason: 'authError' }, { times: 2 });
      const error = await caught(googleRequest('GET', `${DRIVE_API}/about`));
      expect(error).toBeInstanceOf(GoogleError);
      expect((error as GoogleError).status).toBe(401);
      expect(fake.calls).toHaveLength(2);
    });

    it('reports a missing or revoked grant as 401 authRequired without calling Google', async () => {
      fake.revoked = true;
      const error = (await caught(googleRequest('GET', `${DRIVE_API}/about`))) as GoogleError;
      expect(error).toMatchObject({ status: 401, reason: 'authRequired' });
      expect(fake.calls).toHaveLength(0);
    });

    it('reports offline when the token cannot be fetched offline', async () => {
      vi.stubGlobal('navigator', { onLine: false });
      fake.revoked = true;
      expect(await caught(googleRequest('GET', `${DRIVE_API}/about`))).toMatchObject({
        kind: 'offline',
      });
    });
  });

  describe('Google errors', () => {
    it('parses status, reason and message', async () => {
      fake.driveFull = true;
      const error = (await caught(
        googleRequest('POST', `${DRIVE_API}/files`, { json: { name: 'x' } }),
      )) as GoogleError;
      expect(error).toBeInstanceOf(GoogleError);
      expect(error).toMatchObject({ status: 403, reason: 'storageQuotaExceeded' });
      expect(error.message).toContain('quota');
      expect(error.retryAfter).toBeUndefined();
    });

    it('reads Retry-After seconds on a 429 and slows later calls', async () => {
      fake.inject({ kind: 'status', status: 429, reason: 'rateLimitExceeded', retryAfter: 7 });
      const error = (await caught(googleRequest('GET', `${DRIVE_API}/about`))) as GoogleError;
      expect(error).toMatchObject({ status: 429, reason: 'rateLimitExceeded', retryAfter: 7 });
      expect(rateLimit.holdAll).toHaveBeenCalledWith(7000);
    });

    it('reads a Retry-After HTTP date', async () => {
      vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z'), toFake: ['Date'] });
      fake.inject({ kind: 'status', status: 429, retryAfter: 'Thu, 01 Jan 2026 00:00:30 GMT' });
      const error = (await caught(googleRequest('GET', `${DRIVE_API}/about`))) as GoogleError;
      vi.useRealTimers();
      expect(error.retryAfter).toBe(30);
    });

    it('keeps error.status as apiStatus, separate from reason, and survives a non-JSON body', async () => {
      vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>', { status: 502 })));
      const html = (await caught(googleRequest('GET', `${DRIVE_API}/about`))) as GoogleError;
      expect(html).toMatchObject({ status: 502, reason: undefined });
      vi.stubGlobal('fetch', () =>
        Promise.resolve(
          new Response(
            JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'm' } }),
            { status: 503 },
          ),
        ),
      );
      expect(await caught(googleRequest('GET', `${DRIVE_API}/about`))).toMatchObject({
        status: 503,
        reason: undefined,
        apiStatus: 'UNAVAILABLE',
      });
    });

    it('surfaces a stale revision as 400 with the "does not match the latest revision" text', async () => {
      const doc = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
        json: { name: 'd', mimeType: 'application/vnd.google-apps.document' },
      });
      const error = (await caught(
        googleRequest('POST', `${DOCS_API}/documents/${doc.id}:batchUpdate`, {
          json: { requests: [], writeControl: { requiredRevisionId: 'rev-0' } },
        }),
      )) as GoogleError;
      expect(error.status).toBe(400);
      expect(error.reason).toBeUndefined();
      expect(error.apiStatus).toBe('INVALID_ARGUMENT');
      expect(error.message).toContain('does not match the latest revision');
    });
  });

  describe('network failures', () => {
    it('counts a malformed 200 body as a Google error, not a connection error', async () => {
      vi.stubGlobal('fetch', () => Promise.resolve(new Response('{', { status: 200 })));
      const error = await caught(googleRequest('GET', `${DRIVE_API}/about`));
      expect(error).toBeInstanceOf(GoogleError);
      expect(error).toMatchObject({ status: 200 });
    });

    it('does not turn a removeCachedAuthToken failure into a network error', async () => {
      fake.rotateToken();
      vi.spyOn(fake.identity, 'removeCachedAuthToken').mockRejectedValue(new Error('boom'));
      const error = await caught(googleRequest('GET', `${DRIVE_API}/about`));
      expect(error).not.toBeInstanceOf(NetworkError);
    });

    it('keeps apiStatus from an injected fault', async () => {
      fake.inject({ kind: 'status', status: 503, apiStatus: 'UNAVAILABLE' });
      expect(await caught(googleRequest('GET', `${DRIVE_API}/about`))).toMatchObject({
        apiStatus: 'UNAVAILABLE',
      });
    });

    it('maps a rejected fetch to a connection error', async () => {
      fake.inject({ kind: 'offline' });
      expect(await caught(googleRequest('GET', `${DRIVE_API}/about`))).toMatchObject({
        name: 'NetworkError',
        kind: 'connection',
      });
    });

    it('maps a rejected fetch to offline when navigator says so', async () => {
      vi.stubGlobal('navigator', { onLine: false });
      fake.inject({ kind: 'offline' });
      expect(await caught(googleRequest('GET', `${DRIVE_API}/about`))).toMatchObject({
        kind: 'offline',
      });
    });

    it('maps a timeout', async () => {
      fake.inject({ kind: 'timeout' });
      expect(await caught(googleRequest('GET', `${DRIVE_API}/about`))).toMatchObject({
        kind: 'timeout',
      });
    });

    it('aborts a hanging request when the timeout signal fires', async () => {
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.timeout.call(AbortSignal, 5));
      fake.inject({ kind: 'hang' });
      const error = await caught(googleRequest('GET', `${DRIVE_API}/about`));
      expect(error).toBeInstanceOf(NetworkError);
      expect(error).toMatchObject({ kind: 'timeout' });
    });

    it('a lost reply still applied the write', async () => {
      fake.inject({ kind: 'lostReply' });
      const error = await caught(
        googleRequest('POST', `${DRIVE_API}/files`, { json: { name: 'kept' } }),
      );
      expect(error).toBeInstanceOf(NetworkError);
      expect([...fake.files.values()].map((f) => f.name)).toEqual(['kept']);
    });
  });
});

describe('Google fake, every endpoint in Architecture §7.4', () => {
  const folderQuery = (q: string): string => `${DRIVE_API}/files?q=${encodeURIComponent(q)}`;
  const DOC = 'application/vnd.google-apps.document';
  const FOLDER = 'application/vnd.google-apps.folder';

  it('finds folders and Docs by appProperties, name, parent, escaped quotes and trashed', async () => {
    const folder = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'eazy-notes', mimeType: FOLDER, appProperties: { eazyNotes: 'root' } },
    });
    const doc = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: "Bob's \\ notes", mimeType: DOC, parents: [folder.id] },
    });
    const list = async (q: string): Promise<string[]> =>
      (await googleRequest<{ files: { id: string }[] }>('GET', folderQuery(q))).files.map(
        (f) => f.id,
      );

    expect(
      await list(`appProperties has {key='eazyNotes' and value='root'} and trashed=false`),
    ).toEqual([folder.id]);
    expect(await list(`name='eazy-notes' and mimeType='${FOLDER}' and trashed=false`)).toEqual([
      folder.id,
    ]);
    expect(
      await list(
        `name='Bob\\'s \\\\ notes' and '${folder.id}' in parents and mimeType='${DOC}' and trashed=false`,
      ),
    ).toEqual([doc.id]);
    expect(await list(`name='other' and trashed=false`)).toEqual([]);

    fake.trashFile(doc.id);
    expect(await list(`name='Bob\\'s \\\\ notes' and trashed=false`)).toEqual([]);
    expect(await googleRequest('GET', `${DRIVE_API}/files/${doc.id}?fields=trashed`)).toMatchObject(
      { trashed: true },
    );
  });

  it('oldest createdTime comes first', async () => {
    const a = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'same', mimeType: DOC },
    });
    const b = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'same', mimeType: DOC },
    });
    const { files } = await googleRequest<{ files: { id: string }[] }>(
      'GET',
      folderQuery(`name='same' and trashed=false`),
    );
    expect(files.map((f) => f.id)).toEqual([a.id, b.id]);
  });

  it('serves account, rename and delete', async () => {
    const file = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'old', mimeType: DOC },
    });
    await googleRequest('PATCH', `${DRIVE_API}/files/${file.id}`, { json: { name: 'new' } });
    expect(fake.files.get(file.id)?.name).toBe('new');
    expect(
      await googleRequest('GET', `${DRIVE_API}/about?fields=user(emailAddress,permissionId)`),
    ).toEqual({ user: fake.account });
    await googleRequest('DELETE', `${DRIVE_API}/files/${file.id}`);
    expect(await caught(googleRequest('GET', `${DRIVE_API}/files/${file.id}`))).toMatchObject({
      status: 404,
      reason: 'notFound',
    });
  });

  it('appends notes to a Doc: layout, named ranges, revisions and conflicts', async () => {
    const doc = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'd', mimeType: DOC },
    });
    const url = `${DOCS_API}/documents/${doc.id}`;
    const write = (
      requests: unknown[],
      rev: string,
    ): Promise<{ writeControl: { requiredRevisionId: string } }> =>
      googleRequest('POST', `${url}:batchUpdate`, {
        json: { requests, writeControl: { requiredRevisionId: rev } },
      });

    expect(fake.paragraphs(doc.id)).toEqual(['']);
    const first = await googleRequest<{ revisionId: string }>('GET', `${url}?fields=revisionId`);
    const reply = await write(
      [
        { insertText: { location: { index: 1 }, text: 'one\n' } },
        {
          updateParagraphStyle: {
            range: { startIndex: 1, endIndex: 5 },
            paragraphStyle: { namedStyleType: 'NORMAL_TEXT' },
            fields: '*',
          },
        },
        { createNamedRange: { name: 'en_a_1', range: { startIndex: 1, endIndex: 4 } } },
      ],
      first.revisionId,
    );
    expect(fake.paragraphs(doc.id)).toEqual(['one', '']);
    expect(fake.rangeText(doc.id, 'en_a_1')).toBe('one');
    expect(
      (await googleRequest<{ revisionId: string }>('GET', `${url}?fields=revisionId`)).revisionId,
    ).toBe(reply.writeControl.requiredRevisionId);

    // ends empty: "\n" + text + "\n" at E-1 (index 5)
    await write(
      [
        { insertText: { location: { index: 5 }, text: '\ntwo\n' } },
        { createNamedRange: { name: 'en_b_2', range: { startIndex: 6, endIndex: 9 } } },
      ],
      reply.writeControl.requiredRevisionId,
    );
    expect(fake.paragraphs(doc.id)).toEqual(['one', '', 'two', '']);

    const full = await googleRequest<{
      body: {
        content: {
          startIndex?: number;
          endIndex: number;
          paragraph?: { elements: { textRun?: { content: string } }[] };
        }[];
      };
      namedRanges: Record<string, unknown>;
      documentStyle: unknown;
    }>(
      'GET',
      `${url}?fields=revisionId,documentStyle,body.content(startIndex,endIndex),namedRanges`,
    );
    expect(full.body.content.at(-1)?.endIndex).toBe(11);
    expect(full.body.content[1]?.paragraph?.elements[0]?.textRun?.content).toBe('one\n');
    expect(Object.keys(full.namedRanges).sort()).toEqual(['en_a_1', 'en_b_2']);
    expect(full.documentStyle).toBeDefined();

    // a user edit makes the held revision stale; remove the first note and its separator
    const held = (await googleRequest<{ revisionId: string }>('GET', `${url}?fields=revisionId`))
      .revisionId;
    fake.userEdit(doc.id, '!');
    const stale = (await caught(write([], held))) as GoogleError;
    expect(stale.message).toContain('does not match the latest revision');
    await write(
      [
        { deleteContentRange: { range: { startIndex: 1, endIndex: 6 } } },
        { deleteNamedRange: { name: 'en_a_1' } },
      ],
      fake.revisionId(doc.id),
    );
    expect(fake.paragraphs(doc.id)).toEqual(['two', '!']);
    expect(fake.namedRanges(doc.id)).toEqual([{ name: 'en_b_2', start: 1, end: 4 }]);
    // the final newline can't be deleted
    expect(
      await caught(
        write(
          [{ deleteContentRange: { range: { startIndex: 1, endIndex: 7 } } }],
          fake.revisionId(doc.id),
        ),
      ),
    ).toBeInstanceOf(GoogleError);
  });

  it('keeps text typed at a range edge outside the range (R-6)', async () => {
    const doc = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'd', mimeType: DOC },
    });
    const url = `${DOCS_API}/documents/${doc.id}:batchUpdate`;
    await googleRequest('POST', url, {
      json: {
        requests: [
          { insertText: { location: { index: 1 }, text: 'abc\n' } },
          { createNamedRange: { name: 'r', range: { startIndex: 1, endIndex: 4 } } },
        ],
      },
    });
    await googleRequest('POST', url, {
      json: {
        requests: [
          { insertText: { location: { index: 1 }, text: 'X' } },
          { insertText: { location: { index: 5 }, text: 'Y' } },
        ],
      },
    });
    expect(fake.rangeText(doc.id, 'r')).toBe('abc');
  });

  it('rejects a trashed-Doc-agnostic write, a denied file, a missing Doc, and an oversized insert', async () => {
    const doc = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'd', mimeType: DOC },
    });
    const url = `${DOCS_API}/documents/${doc.id}`;
    fake.trashFile(doc.id);
    await googleRequest('POST', `${url}:batchUpdate`, {
      json: { requests: [{ insertText: { location: { index: 1 }, text: 'still writable' } }] },
    });
    expect(fake.paragraphs(doc.id)).toEqual(['still writable']);

    const big = await caught(
      googleRequest('POST', `${url}:batchUpdate`, {
        json: {
          requests: [{ insertText: { location: { index: 1 }, text: 'x'.repeat(1_550_000) } }],
        },
      }),
    );
    expect(big).toMatchObject({
      status: 400,
      reason: undefined,
      apiStatus: 'FAILED_PRECONDITION',
    });

    fake.denyFile(doc.id);
    expect(await caught(googleRequest('GET', `${url}?fields=revisionId`))).toMatchObject({
      status: 403,
      apiStatus: 'PERMISSION_DENIED',
    });
    expect(
      await caught(googleRequest('GET', `${DOCS_API}/documents/nope?fields=revisionId`)),
    ).toMatchObject({ status: 404 });
  });

  it('screenshot flow: generateIds, multipart upload, share, insert image, delete; the alt=media URL is refused', async () => {
    const folder = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'screenshots', mimeType: FOLDER },
    });
    const doc = await googleRequest<{ id: string }>('POST', `${DRIVE_API}/files`, {
      json: { name: 'd', mimeType: DOC },
    });
    const { ids } = await googleRequest<{ ids: string[] }>(
      'GET',
      `${DRIVE_API}/files/generateIds?count=1&space=drive`,
    );
    const id = ids[0] as string;
    const boundary = 'BOUND';
    const multipart = (meta: object): string =>
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: image/png\r\n\r\nPNGDATA\r\n--${boundary}--`;
    const upload = (meta: object): Promise<{ id: string }> =>
      googleRequest('POST', `${DRIVE_UPLOAD_API}/files?uploadType=multipart`, {
        body: multipart(meta),
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      });

    expect(
      await caught(upload({ id: 'made-up', name: 'a.png', parents: [folder.id] })),
    ).toMatchObject({ status: 400 });
    expect(
      await upload({ id, name: 'a.png', parents: [folder.id], mimeType: 'image/png' }),
    ).toMatchObject({ id });
    expect(fake.files.get(id)).toMatchObject({ name: 'a.png', parents: [folder.id], size: 7 });
    expect(await caught(upload({ id, name: 'again.png' }))).toMatchObject({ status: 409 });

    const insert = (uri: string): Promise<unknown> =>
      googleRequest('POST', `${DOCS_API}/documents/${doc.id}:batchUpdate`, {
        json: { requests: [{ insertInlineImage: { location: { index: 1 }, uri } }] },
      });
    const ucUrl = `https://drive.google.com/uc?export=download&id=${id}`;
    expect(await caught(insert(ucUrl))).toMatchObject({ status: 400 });

    await googleRequest('POST', `${DRIVE_API}/files/${id}/permissions`, {
      json: { type: 'anyone', role: 'reader' },
    });
    expect(await caught(insert(`${DRIVE_API}/files/${id}?alt=media`))).toMatchObject({
      status: 400,
    });
    await insert(ucUrl);
    await googleRequest('DELETE', `${DRIVE_API}/files/${id}`);
    expect(fake.files.has(id)).toBe(false);
    expect(fake.paragraphs(doc.id)[0]).toBe('\uFFFC');
  });

  it('revoke: token in the form body, then the old token gets 401', async () => {
    const revoke = (token: string): Promise<Response> =>
      fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      });
    expect((await revoke('wrong')).status).toBe(400);
    expect((await revoke(fake.token)).status).toBe(200);
    expect(
      (await fetch(`${DRIVE_API}/about`, { headers: { Authorization: `Bearer ${fake.token}` } }))
        .status,
    ).toBe(401);
  });

  it('faults: 429 with Retry-After, quota, times, and path/method matching', async () => {
    fake.inject(
      { kind: 'status', status: 429, retryAfter: 3 },
      { method: 'POST', path: /\/files$/, times: 2 },
    );
    await googleRequest('GET', `${DRIVE_API}/about`);
    for (let i = 0; i < 2; i++)
      expect(await caught(googleRequest('POST', `${DRIVE_API}/files`, { json: {} }))).toMatchObject(
        { status: 429, retryAfter: 3 },
      );
    await googleRequest('POST', `${DRIVE_API}/files`, { json: {} });
    fake.inject({ kind: 'status', status: 500 }, { path: 'about' });
    fake.clearFaults();
    await googleRequest('GET', `${DRIVE_API}/about`);
  });
});
