import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeFileName } from '../../../src/shared/names.ts';

const getNotebook = vi.hoisted(() => vi.fn());
const listNotebooks = vi.hoisted(() => vi.fn());
const exportDocx = vi.hoisted(() => vi.fn());
vi.mock('../../../src/shared/db.ts', () => ({ getNotebook, listNotebooks }));
vi.mock('../../../src/sw/google/drive.ts', () => ({ exportDocx }));

const sendMessage = vi.fn();
const download = vi.fn();
const setLocal = vi.fn();
const search = vi.fn();
let sessionData: Record<string, unknown> = {};

const { exportDocs, exportNotes, onDownloadChanged } =
  await import('../../../src/sw/offscreenHost.ts');
const { GoogleError } = await import('../../../src/sw/google/client.ts');
let localData: Record<string, unknown> = {};
const uninstallSelf = vi.fn();

beforeEach(() => {
  sessionData = {};
  localData = { google: { status: 'connected' } };
  search.mockResolvedValue([{ state: 'in_progress' }]);
  vi.useFakeTimers({ now: new Date(2026, 0, 15, 12) });
  sendMessage.mockImplementation((request: { type: string }) =>
    Promise.resolve({
      ok: true,
      text: request.type === 'buildExport' || request.type === 'buildDocsExport' ? 'blob:zip' : '',
    }),
  );
  download.mockResolvedValue(7);
  vi.stubGlobal('chrome', {
    runtime: { getContexts: () => Promise.resolve([{}]), sendMessage },
    downloads: { download, search },
    management: { uninstallSelf },
    storage: {
      local: {
        set: setLocal,
        get: (key: string) => Promise.resolve(key in localData ? { [key]: localData[key] } : {}),
      },
      session: {
        get: (key: string) =>
          Promise.resolve(key in sessionData ? { [key]: sessionData[key] } : {}),
        set: (items: Record<string, unknown>) =>
          Promise.resolve(void Object.assign(sessionData, items)),
      },
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const revokes = () =>
  sendMessage.mock.calls.filter(([m]) => (m as { type: string }).type === 'revoke').length;

describe('safeFileName', () => {
  it.each([
    ['a/b\\c:d*e?f"g<h>i|j', 'abcdefghij'],
    ['..hidden', 'hidden'],
    ['trailing  ', 'trailing'],
    ['a\u0000b\nc\u007Fd', 'abcd'],
    ['Reading list', 'Reading list'],
  ])('%s', (input, expected) => {
    expect(safeFileName(input)).toBe(expected);
  });
});

describe('exportNotes', () => {
  it('downloads all notebooks to the dated file name', async () => {
    await exportNotes('all');
    expect(download).toHaveBeenCalledWith({
      url: 'blob:zip',
      filename: 'eazy-notes/eazy-notes-all-2026-01-15.zip',
    });
  });

  it('names a notebook export after the notebook, made safe', async () => {
    getNotebook.mockResolvedValue({ id: 'n', name: 'a/b: c' });
    await exportNotes('n');
    expect((download.mock.calls[0]![0] as { filename: string }).filename).toBe(
      'eazy-notes/eazy-notes-ab c-2026-01-15.zip',
    );
  });

  it('names an export "notebook" when the cleaned name is empty', async () => {
    getNotebook.mockResolvedValue({ id: 'n', name: '...' });
    await exportNotes('n');
    expect((download.mock.calls[0]![0] as { filename: string }).filename).toContain(
      'eazy-notes-notebook-',
    );
  });

  it('fails for an unknown notebook without building', async () => {
    getNotebook.mockResolvedValue(undefined);
    await expect(exportNotes('gone')).rejects.toMatchObject({ code: 'export-failed' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('revokes the blob URL when the download cannot start', async () => {
    download.mockRejectedValue(new Error('no'));
    await expect(exportNotes('all')).rejects.toMatchObject({ code: 'export-failed' });
    expect(revokes()).toBe(1);
  });
});

describe('onDownloadChanged', () => {
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it.each(['complete', 'interrupted'])(
    'revokes the blob URL once the download is %s',
    async (state) => {
      await exportNotes('all');
      onDownloadChanged({ id: 7, state: { current: state } });
      await settle();
      expect(revokes()).toBe(1);
    },
  );

  it('revokes after a one-notebook export too', async () => {
    getNotebook.mockResolvedValue({ id: 'n', name: 'N' });
    await exportNotes('n');
    onDownloadChanged({ id: 7, state: { current: 'complete' } });
    await settle();
    expect(revokes()).toBe(1);
  });

  it('still finishes after the service worker restarted mid-download', async () => {
    await exportNotes('all');
    vi.resetModules();
    const restarted = await import('../../../src/sw/offscreenHost.ts');
    restarted.onDownloadChanged({ id: 7, state: { current: 'complete' } });
    await settle();
    expect(revokes()).toBe(1);
    expect(sendMessage).toHaveBeenLastCalledWith({
      target: 'offscreen',
      type: 'revoke',
      url: 'blob:zip',
    });
  });

  it('finishes at once when the download is already over by the time it is recorded', async () => {
    search.mockResolvedValue([{ state: 'complete' }]);
    await exportNotes('all');
    await settle();
    expect(revokes()).toBe(1);
  });

  it('ignores other downloads and in-progress updates', async () => {
    await exportNotes('all');
    onDownloadChanged({ id: 99, state: { current: 'complete' } });
    onDownloadChanged({ id: 7, state: { current: 'in_progress' } });
    onDownloadChanged({ id: 7 });
    await settle();
    expect(revokes()).toBe(0);
  });
});

describe('download, then remove', () => {
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it('asks Chrome to remove the extension once the all-notebooks download completes', async () => {
    await exportNotes('all', true);
    expect(uninstallSelf).not.toHaveBeenCalled();
    onDownloadChanged({ id: 7, state: { current: 'complete' } });
    await settle();
    expect(uninstallSelf).toHaveBeenCalledExactlyOnceWith({ showConfirmDialog: true });
  });

  it('keeps the extension when the download is interrupted', async () => {
    await exportNotes('all', true);
    onDownloadChanged({ id: 7, state: { current: 'interrupted' } });
    await settle();
    expect(uninstallSelf).not.toHaveBeenCalled();
  });
});

describe('exportDocs', () => {
  const docsRequest = () =>
    sendMessage.mock.calls
      .map(([m]) => m as { type: string; files?: { name: string; base64: string }[] })
      .find((m) => m.type === 'buildDocsExport');

  it("downloads one notebook's Doc as .docx", async () => {
    getNotebook.mockResolvedValue({ id: 'n', name: 'React', docId: 'd1' });
    exportDocx.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    await exportDocs('n');
    expect(exportDocx).toHaveBeenCalledExactlyOnceWith('d1');
    expect(docsRequest()?.files).toEqual([{ name: 'React.docx', base64: 'AQID' }]);
    expect(download).toHaveBeenCalledWith({
      url: 'blob:zip',
      filename: 'eazy-notes/React-2026-01-15.docx',
    });
  });

  it('zips every notebook that has a Doc for all', async () => {
    listNotebooks.mockResolvedValue([
      { id: 'a', name: 'Inbox', docId: 'd1' },
      { id: 'b', name: 'New' },
      { id: 'c', name: 'Work', docId: 'd3' },
    ]);
    exportDocx.mockResolvedValue(new Uint8Array([9]).buffer);
    await exportDocs('all');
    expect(docsRequest()?.files?.map((file) => file.name)).toEqual(['Inbox.docx', 'Work.docx']);
    expect(download).toHaveBeenCalledWith({
      url: 'blob:zip',
      filename: 'eazy-notes/eazy-notes-all-google-docs-2026-01-15.zip',
    });
  });

  it.each([
    ['Google is not connected', { google: { status: 'disconnected' } }],
    ['Drive sync is off', { google: { status: 'connected' }, driveSync: false }],
  ])('is unavailable when %s', async (_, stored) => {
    localData = stored;
    getNotebook.mockResolvedValue({ id: 'n', name: 'React', docId: 'd1' });
    await expect(exportDocs('n')).rejects.toMatchObject({ code: 'docs-unavailable' });
    expect(exportDocx).not.toHaveBeenCalled();
  });

  it('is unavailable for a notebook without a Doc', async () => {
    getNotebook.mockResolvedValue({ id: 'n', name: 'React' });
    await expect(exportDocs('n')).rejects.toMatchObject({ code: 'docs-unavailable' });
  });

  it("says a Doc is too big when Google won't convert it", async () => {
    getNotebook.mockResolvedValue({ id: 'n', name: 'React', docId: 'd1' });
    exportDocx.mockRejectedValue(new GoogleError(403, 'exportSizeLimitExceeded', 'too big'));
    await expect(exportDocs('n')).rejects.toMatchObject({ code: 'docs-too-big' });
    expect(download).not.toHaveBeenCalled();
  });
});
