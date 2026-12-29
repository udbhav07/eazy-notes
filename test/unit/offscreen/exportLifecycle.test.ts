import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SW_URL = 'chrome-extension://abc/sw.js';
const BUILD = { target: 'offscreen', type: 'buildExport', notebookId: 'all' };

const buildExportUrl = vi.hoisted(() => vi.fn());
vi.mock('../../../src/offscreen/export.ts', () => ({ buildExportUrl }));

type Listener = (
  message: unknown,
  sender: { id?: string; url?: string },
  respond: (reply: unknown) => void,
) => unknown;
const addListener = vi.fn<(listener: Listener) => void>();
const windowClose = vi.fn();
const revokeObjectURL = vi.fn();

// Only the runtime surface an offscreen document really has: id, getURL, onMessage.
async function loadMain() {
  vi.resetModules();
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'abc',
      getURL: (path: string) => `chrome-extension://abc/${path}`,
      onMessage: { addListener },
    },
  });
  vi.stubGlobal('window', { close: windowClose });
  vi.stubGlobal('document', {});
  URL.revokeObjectURL = revokeObjectURL;
  const main = await import('../../../src/offscreen/main.ts');
  return { main, listener: addListener.mock.calls[0]![0] };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('export requests', () => {
  it('answers with the blob URL and keeps the document open until it is revoked', async () => {
    buildExportUrl.mockResolvedValue('blob:one');
    const { listener } = await loadMain();
    const respond = vi.fn();
    expect(listener(BUILD, { id: 'abc', url: SW_URL }, respond)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(respond).toHaveBeenCalledWith({ ok: true, text: 'blob:one' });

    vi.advanceTimersByTime(180_000);
    expect(windowClose).not.toHaveBeenCalled();

    listener(
      { target: 'offscreen', type: 'revoke', url: 'blob:one' },
      { id: 'abc', url: SW_URL },
      respond,
    );
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:one');
    vi.advanceTimersByTime(60_000);
    expect(windowClose).toHaveBeenCalledTimes(1);
  });

  it('does not close while a zip is still being built', async () => {
    let finish: (url: string) => void = () => undefined;
    buildExportUrl.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));
    const { listener, main } = await loadMain();
    listener(BUILD, { id: 'abc', url: SW_URL }, vi.fn());
    vi.advanceTimersByTime(120_000);
    expect(windowClose).not.toHaveBeenCalled();
    expect(main.exportInFlight()).toBe(true);
    finish('blob:two');
    await vi.advanceTimersByTimeAsync(0);
    expect(main.exportInFlight()).toBe(true);
  });

  it('reports a failed build and then lets the document close', async () => {
    buildExportUrl.mockRejectedValue(new Error('boom'));
    const { listener, main } = await loadMain();
    const respond = vi.fn();
    listener(BUILD, { id: 'abc', url: SW_URL }, respond);
    await vi.advanceTimersByTimeAsync(0);
    expect(respond).toHaveBeenCalledWith({ ok: false, code: 'internal' });
    expect(main.exportInFlight()).toBe(false);
  });

  it.each([
    ['popup sender', 'chrome-extension://abc/popup.html'],
    ['no sender url', undefined],
  ])('rejects a %s without building', async (_name, url) => {
    const { listener } = await loadMain();
    const respond = vi.fn();
    listener(BUILD, { id: 'abc', url }, respond);
    await vi.advanceTimersByTimeAsync(0);
    expect(respond).toHaveBeenCalledWith({ ok: false, code: 'internal' });
    expect(buildExportUrl).not.toHaveBeenCalled();
  });
});
