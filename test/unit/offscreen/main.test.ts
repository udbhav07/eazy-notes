import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SW_URL = 'chrome-extension://abc/sw.js';
const READ = { target: 'offscreen', type: 'clipboardRead' };

type Listener = (
  message: unknown,
  sender: { id?: string; url?: string },
  sendResponse: (reply: unknown) => void,
) => unknown;

const addListener = vi.fn<(listener: Listener) => void>();
const windowClose = vi.fn();
const execCommand = vi.fn<(command: string) => boolean>();
const area = { value: 'copied', focus: vi.fn(), select: vi.fn(), remove: vi.fn() };
const doc = {
  createElement: () => area,
  body: { append: vi.fn() },
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  execCommand,
};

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
  vi.stubGlobal('document', doc);
  const main = await import('../../../src/offscreen/main.ts');
  return { main, listener: addListener.mock.calls[0]![0] };
}

beforeEach(() => {
  vi.useFakeTimers();
  execCommand.mockImplementation((command) => {
    if (command === 'paste') area.value = 'copied';
    return true;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('handleOffscreenRequest', () => {
  it('reads for the service worker', async () => {
    const { main } = await loadMain();
    expect(main.handleOffscreenRequest(READ, SW_URL, doc as unknown as Document)).toEqual({
      ok: true,
      text: 'copied',
    });
  });

  it('writes for the service worker', async () => {
    const { main } = await loadMain();
    const message = { target: 'offscreen', type: 'clipboardWrite', text: 'abc' };
    expect(main.handleOffscreenRequest(message, SW_URL, doc as unknown as Document)).toEqual({
      ok: true,
      text: '',
    });
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it.each([
    ['popup sender', 'chrome-extension://abc/popup.html'],
    ['web page sender', 'https://example.com/'],
    ['no sender url', undefined],
  ])('rejects a %s without touching the clipboard', async (_name, senderUrl) => {
    const { main } = await loadMain();
    expect(main.handleOffscreenRequest(READ, senderUrl, doc as unknown as Document)).toEqual({
      ok: false,
      code: 'internal',
    });
    expect(execCommand).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown type', { target: 'offscreen', type: 'nope' }],
    ['write without text', { target: 'offscreen', type: 'clipboardWrite' }],
    ['write with a non-string', { target: 'offscreen', type: 'clipboardWrite', text: 5 }],
    ['null', null],
  ])('rejects %s', async (_name, message) => {
    const { main } = await loadMain();
    expect(main.handleOffscreenRequest(message, SW_URL, doc as unknown as Document)).toEqual({
      ok: false,
      code: 'internal',
    });
  });

  it('reports clipboard-denied', async () => {
    const { main } = await loadMain();
    execCommand.mockReturnValue(false);
    expect(main.handleOffscreenRequest(READ, SW_URL, doc as unknown as Document)).toEqual({
      ok: false,
      code: 'clipboard-denied',
    });
  });
});

describe('isForOffscreen', () => {
  it.each([
    [{ target: 'offscreen' }, true],
    [{ target: 'sw' }, false],
    [{ type: 'sweep' }, false],
    [null, false],
    ['offscreen', false],
  ])('%j → %s', async (message, expected) => {
    const { main } = await loadMain();
    expect(main.isForOffscreen(message)).toBe(expected);
  });
});

describe('createIdleCloser', () => {
  it('closes after the idle time with no messages', async () => {
    const { main } = await loadMain();
    const close = vi.fn();
    main.createIdleCloser(close, 60_000);
    vi.advanceTimersByTime(59_999);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('restarts the countdown on touch', async () => {
    const { main } = await loadMain();
    const close = vi.fn();
    const { touch } = main.createIdleCloser(close, 60_000);
    vi.advanceTimersByTime(50_000);
    touch();
    vi.advanceTimersByTime(50_000);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('wiring', () => {
  it('answers the service worker and ignores other targets', async () => {
    const { listener } = await loadMain();
    const respond = vi.fn();
    listener(READ, { id: 'abc', url: SW_URL }, respond);
    expect(respond).toHaveBeenCalledWith({ ok: true, text: 'copied' });
    listener({ target: 'sw' }, { id: 'abc', url: SW_URL }, respond);
    expect(respond).toHaveBeenCalledTimes(1);
  });

  it('rejects a sender from another extension even with the right URL', async () => {
    const { listener } = await loadMain();
    const respond = vi.fn();
    listener(READ, { id: 'other', url: SW_URL }, respond);
    expect(respond).toHaveBeenCalledWith({ ok: false, code: 'internal' });
    expect(execCommand).not.toHaveBeenCalled();
  });

  it('counts each message as activity and closes the window when idle', async () => {
    const { listener } = await loadMain();
    const respond = vi.fn();
    vi.advanceTimersByTime(50_000);
    listener(READ, { id: 'abc', url: SW_URL }, respond);
    vi.advanceTimersByTime(50_000);
    expect(windowClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(windowClose).toHaveBeenCalledTimes(1);
  });

  it('does not count messages for other targets as activity', async () => {
    const { listener } = await loadMain();
    vi.advanceTimersByTime(50_000);
    listener({ target: 'sw' }, { id: 'abc', url: SW_URL }, vi.fn());
    vi.advanceTimersByTime(10_000);
    expect(windowClose).toHaveBeenCalledTimes(1);
  });
});
