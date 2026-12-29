import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getNotebook = vi.hoisted(() => vi.fn());
vi.mock('../../../src/shared/db.ts', () => ({ getNotebook }));

const sendMessage = vi.fn();
const download = vi.fn();
const setLastExport = vi.fn();
const search = vi.fn();
let sessionData: Record<string, unknown> = {};

const { exportNotes, onDownloadChanged, safeFileName } =
  await import('../../../src/sw/offscreenHost.ts');

beforeEach(() => {
  sessionData = {};
  search.mockResolvedValue([{ state: 'in_progress' }]);
  vi.useFakeTimers({ now: new Date(2026, 0, 15, 12) });
  sendMessage.mockImplementation((request: { type: string }) =>
    Promise.resolve({ ok: true, text: request.type === 'buildExport' ? 'blob:zip' : '' }),
  );
  download.mockResolvedValue(7);
  vi.stubGlobal('chrome', {
    runtime: { getContexts: () => Promise.resolve([{}]), sendMessage },
    downloads: { download, search },
    storage: {
      local: { set: setLastExport },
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

  it('revokes and sets lastExportAt when an all-notebooks download completes', async () => {
    await exportNotes('all');
    onDownloadChanged({ id: 7, state: { current: 'complete' } });
    await settle();
    expect(revokes()).toBe(1);
    expect(setLastExport).toHaveBeenCalledWith({ lastExportAt: Date.now() });
  });

  it('revokes but keeps lastExportAt when the download is interrupted', async () => {
    await exportNotes('all');
    onDownloadChanged({ id: 7, state: { current: 'interrupted' } });
    await settle();
    expect(revokes()).toBe(1);
    expect(setLastExport).not.toHaveBeenCalled();
  });

  it('keeps lastExportAt for a one-notebook export', async () => {
    getNotebook.mockResolvedValue({ id: 'n', name: 'N' });
    await exportNotes('n');
    onDownloadChanged({ id: 7, state: { current: 'complete' } });
    await settle();
    expect(revokes()).toBe(1);
    expect(setLastExport).not.toHaveBeenCalled();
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
    expect(setLastExport).toHaveBeenCalledWith({ lastExportAt: Date.now() });
  });

  it('finishes at once when the download is already over by the time it is recorded', async () => {
    search.mockResolvedValue([{ state: 'complete' }]);
    await exportNotes('all');
    await settle();
    expect(revokes()).toBe(1);
    expect(setLastExport).toHaveBeenCalled();
  });

  it('does not report a failure when finishing an already-ended download fails', async () => {
    search.mockResolvedValue([{ state: 'complete' }]);
    setLastExport.mockRejectedValue(new Error('quota'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(exportNotes('all')).resolves.toBeUndefined();
    expect(revokes()).toBe(1);
  });

  it('still revokes when saving lastExportAt fails', async () => {
    setLastExport.mockRejectedValue(new Error('quota'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await exportNotes('all');
    onDownloadChanged({ id: 7, state: { current: 'complete' } });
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
