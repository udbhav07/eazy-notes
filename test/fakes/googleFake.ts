/**
 * In-memory Google Drive + Docs for tests (Architecture §15.2). Serves the endpoints in §7.4 through
 * `fake.fetch`, and `fake.identity` stands in for `chrome.identity`. No test-runner imports, so e2e can reuse it.
 */

type Json = Record<string, unknown>;

export const IMAGE_PLACEHOLDER = '\uFFFC';
/** A single insert past this size fails like the real Docs API (R-23). */
export const MAX_INSERT_CHARS = 1_535_937;
const DOC_MIME = 'application/vnd.google-apps.document';

export interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  appProperties: Record<string, string>;
  trashed: boolean;
  createdTime: string;
  size?: number;
}

interface NamedRange {
  id: string;
  name: string;
  start: number;
  end: number;
}

interface DocState {
  /** Body text; index `i` of the Docs API is `text[i - 1]`. Always ends with the final "\n". */
  text: string;
  revision: number;
  ranges: NamedRange[];
}

export type Fault =
  | {
      kind: 'status';
      status: number;
      reason?: string;
      apiStatus?: string;
      message?: string;
      retryAfter?: number | string;
    }
  /** The write happens, then the reply is lost. */
  | { kind: 'lostReply' }
  /** The request never reaches the server. */
  | { kind: 'offline' }
  | { kind: 'timeout' }
  /** Never answers; rejects when the caller's signal aborts. */
  | { kind: 'hang' };

export interface Match {
  method?: string;
  /** String: substring of the path. */
  path?: string | RegExp;
  /** How many requests the fault hits. Default 1. */
  times?: number;
}

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  token: string | undefined;
}

class HttpError extends Error {
  readonly status: number;
  readonly reason: string;
  readonly gStatus: string;

  constructor(status: number, reason: string, message: string, gStatus = 'INVALID_ARGUMENT') {
    super(message);
    this.status = status;
    this.reason = reason;
    this.gStatus = gStatus;
  }
}

const jsonResponse = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/** Docs replies carry no `errors[]`, so `reason` stays undefined for them, like the real API. */
const errorResponse = (
  e: HttpError,
  headers: Record<string, string> = {},
  withErrors = true,
): Response =>
  jsonResponse(
    e.status,
    {
      error: {
        code: e.status,
        message: e.message,
        status: e.gStatus,
        ...(withErrors && {
          errors: [{ message: e.message, domain: 'global', reason: e.reason }],
        }),
      },
    },
    headers,
  );

const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);

const unescapeQuery = (s: string): string => s.replace(/\\(.)/g, '$1');

export class GoogleFake {
  readonly files = new Map<string, FakeFile>();
  readonly docs = new Map<string, DocState>();
  readonly permissions = new Map<string, { id: string; type: string; role: string }[]>();
  readonly calls: Call[] = [];
  account = { emailAddress: 'user@example.com', permissionId: 'perm-1' };
  /** While true, creating or uploading a file fails with `storageQuotaExceeded`. */
  driveFull = false;
  /** The token Google accepts. */
  token = 'token-1';
  /** What Chrome has cached; `identity.removeCachedAuthToken` refreshes it. */
  cachedToken = 'token-1';
  revoked = false;

  private counter = 0;
  private generated = new Set<string>();
  private denied = new Map<string, string>();
  private faults: { fault: Fault; match: Match; left: number }[] = [];

  // ---------- test controls ----------

  /** Make the next matching requests fail (see `Fault`). */
  inject(fault: Fault, match: Match = {}): void {
    this.faults.push({ fault, match, left: match.times ?? 1 });
  }

  clearFaults(): void {
    this.faults = [];
  }

  /** Google now accepts a new token; the cached one is stale and gets a 401. */
  rotateToken(): void {
    this.token = `token-${++this.counter}-r`;
  }

  trashFile(id: string): void {
    this.file(id).trashed = true;
  }

  /** The app may no longer touch this file (`appNotAuthorizedToFile`, `insufficientFilePermissions`). */
  denyFile(id: string, reason = 'appNotAuthorizedToFile'): void {
    this.denied.set(id, reason);
  }

  /** The user types into the Doc: bumps the revision so a pending `requiredRevisionId` goes stale. */
  userEdit(docId: string, text: string): void {
    const doc = this.doc(docId);
    this.insert(doc, doc.text.length, text);
    doc.revision++;
  }

  /** Body paragraphs, without the newlines. A Doc that "ends empty" has `''` last. */
  paragraphs(docId: string): string[] {
    return this.doc(docId).text.slice(0, -1).split('\n');
  }

  namedRanges(docId: string): { name: string; start: number; end: number }[] {
    return this.doc(docId).ranges.map(({ name, start, end }) => ({ name, start, end }));
  }

  revisionId(docId: string): string {
    return `rev-${this.doc(docId).revision}`;
  }

  /** Text covered by a named range. */
  rangeText(docId: string, name: string): string | undefined {
    const doc = this.doc(docId);
    const r = doc.ranges.find((x) => x.name === name);
    return r && doc.text.slice(r.start - 1, r.end - 1);
  }

  /** Stand-in for `chrome.identity`. */
  readonly identity = {
    getAuthToken: (): Promise<{ token: string }> =>
      this.revoked
        ? Promise.reject(new Error('OAuth2 not granted or revoked.'))
        : Promise.resolve({ token: this.cachedToken }),
    removeCachedAuthToken: ({ token }: { token: string }): Promise<void> => {
      if (token === this.cachedToken) this.cachedToken = this.token;
      return Promise.resolve();
    },
  };

  // ---------- fetch ----------

  readonly fetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(init.headers);
    const raw =
      init.body === undefined || init.body === null ? '' : await new Response(init.body).text();
    const isMultipart = (headers.get('content-type') ?? '').startsWith('multipart/');
    let body: unknown = raw;
    if (!isMultipart && raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        // Form bodies (revoke) stay strings.
      }
    }
    const token = headers.get('authorization')?.replace(/^Bearer /, '');
    this.calls.push({ method, path: url.pathname, query: url.searchParams, body, token });

    const fault = this.takeFault(method, url.pathname);
    if (fault?.kind === 'offline') throw new TypeError('Failed to fetch');
    if (fault?.kind === 'timeout')
      throw new DOMException('The operation timed out.', 'TimeoutError');
    if (fault?.kind === 'hang') {
      return new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error), {
          once: true,
        });
      });
    }
    if (fault?.kind === 'status') {
      const retry: Record<string, string> = {};
      if (fault.retryAfter !== undefined) retry['Retry-After'] = String(fault.retryAfter);
      return errorResponse(
        new HttpError(
          fault.status,
          fault.reason ?? 'backendError',
          fault.message ?? 'Injected fault',
          fault.apiStatus ?? 'UNAVAILABLE',
        ),
        retry,
      );
    }

    let response: Response;
    try {
      if (url.hostname === 'oauth2.googleapis.com') return this.revoke(url, body);
      if (this.revoked || token !== this.token)
        throw new HttpError(401, 'authError', 'Invalid Credentials', 'UNAUTHENTICATED');
      response = this.route(method, url, body, headers);
    } catch (error) {
      if (error instanceof HttpError) {
        return errorResponse(error, {}, !/^\/(docs\/)?v1\/documents\//.test(url.pathname));
      }
      throw error;
    }
    if (fault?.kind === 'lostReply') throw new TypeError('Failed to fetch');
    return response;
  };

  // ---------- internals ----------

  private takeFault(method: string, path: string): Fault | undefined {
    const index = this.faults.findIndex(({ match }) => {
      if (match.method && match.method.toUpperCase() !== method) return false;
      if (match.path === undefined) return true;
      return typeof match.path === 'string' ? path.includes(match.path) : match.path.test(path);
    });
    const entry = this.faults[index];
    if (!entry) return undefined;
    if (--entry.left <= 0) this.faults.splice(index, 1);
    return entry.fault;
  }

  private nextId(prefix: string): string {
    return `${prefix}-${++this.counter}`;
  }

  private file(id: string): FakeFile {
    const reason = this.denied.get(id);
    if (reason)
      throw new HttpError(403, reason, 'The caller does not have permission', 'PERMISSION_DENIED');
    const file = this.files.get(id);
    if (!file) throw new HttpError(404, 'notFound', `File not found: ${id}.`, 'NOT_FOUND');
    return file;
  }

  private doc(id: string): DocState {
    this.file(id);
    const doc = this.docs.get(id);
    if (!doc) throw new HttpError(404, 'notFound', `Requested entity was not found.`, 'NOT_FOUND');
    return doc;
  }

  private createFile(meta: Json, id = this.nextId('file')): FakeFile {
    if (this.driveFull)
      throw new HttpError(
        403,
        'storageQuotaExceeded',
        'The user has exceeded their Drive storage quota',
        'PERMISSION_DENIED',
      );
    const parents = (meta.parents as string[] | undefined) ?? [];
    for (const parent of parents) this.file(parent);
    const file: FakeFile = {
      id,
      name: str(meta.name, 'Untitled'),
      mimeType: str(meta.mimeType, 'application/octet-stream'),
      parents,
      appProperties: { ...((meta.appProperties as Record<string, string> | undefined) ?? {}) },
      trashed: false,
      createdTime: new Date(Date.UTC(2026, 0, 1) + ++this.counter * 1000).toISOString(),
    };
    this.files.set(id, file);
    if (file.mimeType === DOC_MIME) this.docs.set(id, { text: '\n', revision: 1, ranges: [] });
    return file;
  }

  private revoke(url: URL, body: unknown): Response {
    if (url.pathname !== '/revoke')
      return errorResponse(new HttpError(404, 'notFound', 'Not found', 'NOT_FOUND'));
    const token = new URLSearchParams(String(body)).get('token');
    if (token !== this.token)
      return errorResponse(new HttpError(400, 'invalid_token', 'Token expired or revoked'));
    this.revoked = true;
    return jsonResponse(200, {});
  }

  private route(method: string, url: URL, body: unknown, headers: Headers): Response {
    const path = url.pathname.replace(/^\/docs(?=\/v1\/)/, '');
    let m: RegExpMatchArray | null;

    if (method === 'GET' && path === '/drive/v3/about')
      return jsonResponse(200, { user: this.account });
    if (method === 'GET' && path === '/drive/v3/files')
      return this.listFiles(url.searchParams.get('q') ?? '');
    if (method === 'POST' && path === '/drive/v3/files')
      return jsonResponse(200, this.createFile(body as Json));
    if (method === 'GET' && path === '/drive/v3/files/generateIds') {
      const ids = Array.from({ length: Number(url.searchParams.get('count') ?? 1) }, () =>
        this.nextId('gen'),
      );
      ids.forEach((id) => this.generated.add(id));
      return jsonResponse(200, { ids, space: 'drive', kind: 'drive#generatedIds' });
    }
    if (method === 'POST' && path === '/upload/drive/v3/files')
      return this.upload(body as string, headers);
    if ((m = path.match(/^\/drive\/v3\/files\/([^/]+)\/permissions$/)) && method === 'POST') {
      const file = this.file(m[1]!);
      const { type, role } = body as Json;
      const permission = { id: this.nextId('perm'), type: String(type), role: String(role) };
      this.permissions.set(file.id, [...(this.permissions.get(file.id) ?? []), permission]);
      return jsonResponse(200, permission);
    }
    if ((m = path.match(/^\/drive\/v3\/files\/([^/]+)$/))) {
      const file = this.file(m[1]!);
      if (method === 'GET') return jsonResponse(200, file);
      if (method === 'PATCH') {
        const { name } = body as Json;
        if (typeof name === 'string') file.name = name;
        return jsonResponse(200, file);
      }
      if (method === 'DELETE') {
        this.files.delete(file.id);
        this.docs.delete(file.id);
        this.permissions.delete(file.id);
        return new Response(null, { status: 204 });
      }
    }
    if ((m = path.match(/^\/v1\/documents\/([^/:]+)$/)) && method === 'GET')
      return this.getDoc(m[1]!, url.searchParams.get('fields') ?? '');
    if ((m = path.match(/^\/v1\/documents\/([^/:]+):batchUpdate$/)) && method === 'POST')
      return this.batchUpdate(m[1]!, body as Json);
    throw new HttpError(404, 'notFound', `No fake route for ${method} ${path}`, 'NOT_FOUND');
  }

  /** Supports the query shapes of §6.4 Discovery. */
  private listFiles(q: string): Response {
    const str = String.raw`'((?:\\.|[^'\\])*)'`;
    const clauses = [
      {
        re: new RegExp(String.raw`^appProperties has \{key=${str} and value=${str}\}`),
        test: (f: FakeFile, a: string, b: string) =>
          f.appProperties[unescapeQuery(a)] === unescapeQuery(b),
      },
      {
        re: new RegExp(`^name=${str}`),
        test: (f: FakeFile, a: string) => f.name === unescapeQuery(a),
      },
      {
        re: new RegExp(`^mimeType=${str}`),
        test: (f: FakeFile, a: string) => f.mimeType === unescapeQuery(a),
      },
      {
        re: new RegExp(`^${str} in parents`),
        test: (f: FakeFile, a: string) => f.parents.includes(unescapeQuery(a)),
      },
      {
        re: /^trashed=(true|false)/,
        test: (f: FakeFile, a: string) => f.trashed === (a === 'true'),
      },
    ];
    const tests: ((f: FakeFile) => boolean)[] = [];
    let rest = q.trim();
    while (rest) {
      const hit = clauses.map((c) => ({ c, m: rest.match(c.re) })).find((x) => x.m);
      if (!hit?.m) throw new HttpError(400, 'invalid', `Invalid Value: ${q}`);
      const [, a = '', b = ''] = hit.m;
      tests.push((f) => hit.c.test(f, a, b));
      rest = rest.slice(hit.m[0].length);
      if (!rest) break;
      if (!rest.startsWith(' and ')) throw new HttpError(400, 'invalid', `Invalid Value: ${q}`);
      rest = rest.slice(5);
    }
    const files = [...this.files.values()]
      .filter((f) => !this.denied.has(f.id) && tests.every((t) => t(f)))
      .sort((a, b) => a.createdTime.localeCompare(b.createdTime));
    return jsonResponse(200, { files });
  }

  private upload(raw: string, headers: Headers): Response {
    const boundary = /boundary=("?)([^";]+)\1/.exec(headers.get('content-type') ?? '')?.[2];
    if (!boundary) throw new HttpError(400, 'badContent', 'Multipart boundary missing');
    const [, metaPart = '', mediaPart = ''] = raw.split(`--${boundary}`);
    const meta = JSON.parse(
      metaPart
        .split(/\r?\n\r?\n/)
        .slice(1)
        .join('\n\n'),
    ) as Json;
    const id = typeof meta.id === 'string' ? meta.id : undefined;
    if (id !== undefined) {
      if (!this.generated.has(id)) throw new HttpError(400, 'invalid', `ID not generated: ${id}`);
      if (this.files.has(id))
        throw new HttpError(409, 'conflict', 'ID already used', 'ALREADY_EXISTS');
    }
    const file = this.createFile(meta, id);
    file.size = mediaPart
      .split(/\r?\n\r?\n/)
      .slice(1)
      .join('\n\n')
      .replace(/\r?\n$/, '').length;
    return jsonResponse(200, file);
  }

  // ---------- Docs ----------

  private getDoc(id: string, fields: string): Response {
    const doc = this.doc(id);
    const out: Json = { documentId: id, revisionId: `rev-${doc.revision}` };
    if (fields.includes('documentStyle'))
      out.documentStyle = {
        pageSize: { width: { magnitude: 612, unit: 'PT' } },
        marginLeft: { magnitude: 72, unit: 'PT' },
        marginRight: { magnitude: 72, unit: 'PT' },
      };
    if (fields.includes('namedRanges')) {
      const byName: Record<string, Json> = {};
      for (const r of doc.ranges) {
        const entry = (byName[r.name] ??= { name: r.name, namedRanges: [] });
        (entry.namedRanges as Json[]).push({
          namedRangeId: r.id,
          name: r.name,
          ranges: [{ startIndex: r.start, endIndex: r.end }],
        });
      }
      if (doc.ranges.length) out.namedRanges = byName;
    }
    if (fields.includes('body.content')) out.body = { content: this.content(doc) };
    return jsonResponse(200, out);
  }

  private content(doc: DocState): Json[] {
    const content: Json[] = [{ endIndex: 1, sectionBreak: {} }];
    let start = 1;
    for (const line of doc.text.split(/(?<=\n)/)) {
      const elements: Json[] = [];
      let at = start;
      for (const part of line.split(new RegExp(`(${IMAGE_PLACEHOLDER})`)).filter(Boolean)) {
        elements.push(
          part === IMAGE_PLACEHOLDER
            ? {
                startIndex: at,
                endIndex: at + 1,
                inlineObjectElement: { inlineObjectId: `img-${at}` },
              }
            : { startIndex: at, endIndex: at + part.length, textRun: { content: part } },
        );
        at += part.length;
      }
      content.push({ startIndex: start, endIndex: at, paragraph: { elements } });
      start = at;
    }
    return content;
  }

  private batchUpdate(id: string, body: Json): Response {
    const real = this.doc(id);
    const required = (body.writeControl as { requiredRevisionId?: string } | undefined)
      ?.requiredRevisionId;
    if (required !== undefined && required !== `rev-${real.revision}`) {
      throw new HttpError(
        400,
        'invalid',
        `Precondition: The required revision ID (${required}) of the document does not match the latest revision (rev-${real.revision}).`,
      );
    }
    const doc = structuredClone(real);
    const replies: Json[] = [];
    ((body.requests as Json[] | undefined) ?? []).forEach((request, i) => {
      try {
        replies.push(this.apply(doc, request));
      } catch (error) {
        if (error instanceof HttpError)
          throw new HttpError(
            error.status,
            error.reason,
            `Invalid requests[${i}]: ${error.message}`,
            error.gStatus,
          );
        throw error;
      }
    });
    doc.revision++;
    this.docs.set(id, doc);
    return jsonResponse(200, {
      documentId: id,
      replies,
      writeControl: { requiredRevisionId: `rev-${doc.revision}` },
    });
  }

  private apply(doc: DocState, request: Json): Json {
    const [type] = Object.keys(request);
    const args = (request[type ?? ''] ?? {}) as Json;
    const index = (args.location as { index?: number } | undefined)?.index ?? -1;
    switch (type) {
      case 'insertText': {
        const text = String(args.text);
        if (text.length > MAX_INSERT_CHARS)
          throw new HttpError(
            400,
            'failedPrecondition',
            'Precondition check failed.',
            'FAILED_PRECONDITION',
          );
        this.checkIndex(doc, index);
        this.insert(doc, index, text);
        return {};
      }
      case 'insertInlineImage': {
        this.checkIndex(doc, index);
        const fileId =
          /[?&]id=([^&]+)/.exec(String(args.uri))?.[1] ??
          /\/d\/([^/?]+)/.exec(String(args.uri))?.[1];
        const shared =
          fileId !== undefined && this.permissions.get(fileId)?.some((p) => p.type === 'anyone');
        if (!shared)
          throw new HttpError(
            400,
            'invalid',
            'There was a problem retrieving the image. The provided image should be publicly accessible, within size limit, and in supported formats.',
          );
        this.insert(doc, index, IMAGE_PLACEHOLDER);
        return { insertInlineImage: { objectId: `img-${index}` } };
      }
      case 'deleteContentRange': {
        const { startIndex: a, endIndex: b } = args.range as {
          startIndex: number;
          endIndex: number;
        };
        if (!(a >= 1 && a < b && b <= doc.text.length))
          throw new HttpError(
            400,
            'invalid',
            'The range cannot include the final newline or be empty.',
          );
        doc.text = doc.text.slice(0, a - 1) + doc.text.slice(b - 1);
        const pos = (p: number): number => (p <= a ? p : p >= b ? p - (b - a) : a);
        for (const r of doc.ranges) [r.start, r.end] = [pos(r.start), pos(r.end)];
        return {};
      }
      case 'createNamedRange': {
        const { startIndex: a, endIndex: b } = args.range as {
          startIndex: number;
          endIndex: number;
        };
        if (!(a >= 1 && a < b && b <= doc.text.length + 1))
          throw new HttpError(400, 'invalid', 'Invalid range.');
        const range = { id: this.nextId('range'), name: String(args.name), start: a, end: b };
        doc.ranges.push(range);
        return { createNamedRange: { namedRangeId: range.id } };
      }
      case 'deleteNamedRange': {
        const before = doc.ranges.length;
        doc.ranges = doc.ranges.filter((r) =>
          args.name !== undefined ? r.name !== args.name : r.id !== args.namedRangeId,
        );
        if (doc.ranges.length === before)
          throw new HttpError(400, 'invalid', 'Named range not found.');
        return {};
      }
      case 'updateParagraphStyle':
      case 'deleteParagraphBullets':
      case 'updateTextStyle':
        return {};
      default:
        throw new HttpError(400, 'invalid', `Unsupported request ${String(type)}.`);
    }
  }

  private checkIndex(doc: DocState, index: number): void {
    if (!(index >= 1 && index <= doc.text.length))
      throw new HttpError(400, 'invalid', `Index ${index} must be inside the body.`);
  }

  /** Text typed exactly at a range's start or end stays outside it (R-6). */
  private insert(doc: DocState, index: number, text: string): void {
    doc.text = doc.text.slice(0, index - 1) + text + doc.text.slice(index - 1);
    for (const r of doc.ranges) {
      if (index <= r.start) {
        r.start += text.length;
        r.end += text.length;
      } else if (index < r.end) r.end += text.length;
    }
  }
}

export const createGoogleFake = (): GoogleFake => new GoogleFake();
