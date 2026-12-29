import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as db from '../../../src/shared/db.ts';
import { LIST_BATCH_SIZE, ROW_PREVIEW_CHARS } from '../../../src/shared/constants.ts';
import { type ListSnapshot } from '../../../src/shared/storage.ts';
import type { Note } from '../../../src/shared/types.ts';
import {
  toSnapshotNote,
  watchListSnapshot,
  writeListSnapshot,
} from '../../../src/sw/listSnapshot.ts';

vi.mock('../../../src/shared/db.ts', () => ({
  listFirstPage: vi.fn(),
  getNotebook: vi.fn(),
}));

const note = (overrides: Partial<Note> = {}): Note => ({
  id: 'n1',
  notebookId: 'inbox',
  type: 'text',
  plain: 'hello',
  title: 'Title',
  url: 'https://example.com',
  createdAt: 1,
  sync: 'synced',
  ...overrides,
});

let stored: Record<string, unknown>;
let sessionWrites: ListSnapshot[];
let onStorageChanged: (changes: object, area: string) => void;
let channel: { onmessage: () => void };

beforeEach(() => {
  stored = { activeNotebookId: 'react' };
  sessionWrites = [];
  vi.mocked(db.listFirstPage).mockImplementation((_limit, notebookId) =>
    Promise.resolve(notebookId === undefined ? [note({ id: 'a' })] : [note({ id: 'b' })]),
  );
  vi.mocked(db.getNotebook).mockResolvedValue({
    id: 'react',
    name: 'React',
    nameKey: 'react',
    createdAt: 1,
    lastUsedAt: 1,
  });
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: (key: string) => Promise.resolve({ [key]: stored[key] }) },
      session: {
        set: (items: { listSnapshot: ListSnapshot }) => {
          sessionWrites.push(items.listSnapshot);
          return Promise.resolve();
        },
      },
      onChanged: {
        addListener: (listener: typeof onStorageChanged) => (onStorageChanged = listener),
      },
    },
  });
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      constructor() {
        channel = this as unknown as typeof channel;
      }
    },
  );
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('toSnapshotNote', () => {
  it('keeps only the fields a row renders and cuts the text to the preview', () => {
    const row = toSnapshotNote(
      note({
        plain: 'x'.repeat(ROW_PREVIEW_CHARS + 50),
        markdown: '**x**',
        docId: 'doc',
        contentHash: 'h',
        syncReason: 'google-retry-limit',
      }),
    );
    expect(row.plain).toHaveLength(ROW_PREVIEW_CHARS);
    expect(Object.keys(row).sort()).toEqual(
      [
        'createdAt',
        'id',
        'notebookId',
        'plain',
        'sync',
        'syncReason',
        'title',
        'type',
        'url',
      ].sort(),
    );
  });

  it('leaves syncReason out when the note has none', () => {
    expect('syncReason' in toSnapshotNote(note())).toBe(false);
  });
});

describe('writeListSnapshot', () => {
  it('writes the newest rows of all notebooks and of the active notebook, with its name', async () => {
    await writeListSnapshot();
    expect(db.listFirstPage).toHaveBeenCalledWith(LIST_BATCH_SIZE);
    expect(db.listFirstPage).toHaveBeenCalledWith(LIST_BATCH_SIZE, 'react');
    expect(sessionWrites).toHaveLength(1);
    expect(sessionWrites[0]).toMatchObject({
      notebookId: 'react',
      notebookName: 'React',
      all: [{ id: 'a' }],
      notebook: [{ id: 'b' }],
    });
  });

  it('falls back to the Inbox when no notebook is stored', async () => {
    stored = {};
    vi.mocked(db.getNotebook).mockResolvedValue(undefined);
    await writeListSnapshot();
    expect(sessionWrites[0]).toMatchObject({ notebookId: 'inbox', notebookName: 'Inbox' });
  });
});

describe('watchListSnapshot', () => {
  it('writes at start, then once after a burst of DB writes', async () => {
    watchListSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionWrites).toHaveLength(1);
    channel.onmessage();
    channel.onmessage();
    channel.onmessage();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sessionWrites).toHaveLength(2);
  });

  it('refreshes when the active notebook changes, and ignores other storage writes', async () => {
    watchListSnapshot();
    await vi.advanceTimersByTimeAsync(1000);
    onStorageChanged({ google: {} }, 'local');
    onStorageChanged({ activeNotebookId: {} }, 'session');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sessionWrites).toHaveLength(1);
    onStorageChanged({ activeNotebookId: {} }, 'local');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sessionWrites).toHaveLength(2);
  });

  it('refreshes at least every 2 s while writes keep arriving', async () => {
    watchListSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 30; i++) {
      channel.onmessage();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(sessionWrites.length).toBeGreaterThanOrEqual(2);
  });

  it('never lets an older read overwrite a newer one', async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    vi.mocked(db.listFirstPage).mockImplementationOnce(async () => {
      await slow;
      return [note({ id: 'old' })];
    });
    watchListSnapshot();
    channel.onmessage();
    await vi.advanceTimersByTimeAsync(1000);
    expect(db.listFirstPage).toHaveBeenCalledTimes(2);
    expect(sessionWrites).toHaveLength(0);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionWrites.map((write) => write.all[0]?.id)).toEqual(['old', 'a']);
  });

  it('logs a failed write instead of throwing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(db.listFirstPage).mockRejectedValue(new Error('boom'));
    watchListSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalled();
    expect(sessionWrites).toHaveLength(0);
    vi.mocked(db.listFirstPage).mockResolvedValue([note({ id: 'again' })]);
    channel.onmessage();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sessionWrites).toHaveLength(1);
    error.mockRestore();
  });
});
