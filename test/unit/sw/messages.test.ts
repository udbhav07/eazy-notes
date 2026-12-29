import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../src/shared/errors.ts';
import type { Message } from '../../../src/shared/messages.ts';

const services = vi.hoisted(() => ({
  setActive: vi.fn(),
  createNotebook: vi.fn(),
  renameNotebook: vi.fn(),
  deleteNotebook: vi.fn(),
  moveNote: vi.fn(),
  deleteNote: vi.fn(),
  undoDelete: vi.fn(),
  sweep: vi.fn(),
  kick: vi.fn(),
  retryNote: vi.fn(),
  retryNow: vi.fn(),
  dismissNotice: vi.fn(),
  connectGoogle: vi.fn(),
  disconnectGoogle: vi.fn(),
  exportNotes: vi.fn(),
  exportDocs: vi.fn(),
  setDriveSync: vi.fn(),
  getDebugInfo: vi.fn(),
  toastNowSaving: vi.fn(),
}));

vi.mock('../../../src/sw/notebooks.ts', () => ({
  setActive: services.setActive,
  createNotebook: services.createNotebook,
  renameNotebook: services.renameNotebook,
  deleteNotebook: services.deleteNotebook,
  moveNote: services.moveNote,
  deleteNote: services.deleteNote,
  undoDelete: services.undoDelete,
  sweep: services.sweep,
}));
vi.mock('../../../src/sw/sync/runner.ts', () => ({
  kick: services.kick,
  retryNote: services.retryNote,
  retryNow: services.retryNow,
  setDriveSync: services.setDriveSync,
}));
vi.mock('../../../src/sw/sync/ops.ts', () => ({ dismissNotice: services.dismissNotice }));
vi.mock('../../../src/sw/google/auth.ts', () => ({
  connectGoogle: services.connectGoogle,
  disconnectGoogle: services.disconnectGoogle,
}));
vi.mock('../../../src/sw/offscreenHost.ts', () => ({
  exportNotes: services.exportNotes,
  exportDocs: services.exportDocs,
}));
vi.mock('../../../src/sw/commands.ts', () => ({ toastNowSaving: services.toastNowSaving }));
vi.mock('../../../src/sw/alerts.ts', () => ({ getDebugInfo: services.getDebugInfo }));

const { handleMessage, isFromExtensionPage, onRuntimeMessage } =
  await import('../../../src/sw/messages.ts');

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${EXTENSION_ID}/`;
const POPUP: chrome.runtime.MessageSender = { id: EXTENSION_ID, url: `${ORIGIN}popup.html` };

let os: string;

beforeEach(() => {
  os = 'linux';
  vi.stubGlobal('chrome', {
    runtime: {
      id: EXTENSION_ID,
      getURL: (path: string) => `${ORIGIN}${path}`,
      getPlatformInfo: () => Promise.resolve({ os }),
    },
  });
  for (const service of Object.values(services)) {
    service.mockReset();
    service.mockResolvedValue(undefined);
  }
  services.createNotebook.mockResolvedValue({ notebookId: 'nb9' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isFromExtensionPage', () => {
  it.each([
    ['the popup', POPUP],
    ['the welcome page in a tab', { id: EXTENSION_ID, url: `${ORIGIN}welcome.html`, tab: {} }],
    ['the image viewer', { id: EXTENSION_ID, url: `${ORIGIN}viewer.html?note=1` }],
  ])('accepts %s', (_name, sender) => {
    expect(isFromExtensionPage(sender as chrome.runtime.MessageSender)).toBe(true);
  });

  it.each([
    ['a page script (our ID, web page URL)', { id: EXTENSION_ID, url: 'https://evil.example/' }],
    [
      'a page script on a look-alike URL',
      { id: EXTENSION_ID, url: `https://evil.example/${ORIGIN}popup.html` },
    ],
    ['another extension', { id: 'z'.repeat(32), url: `chrome-extension://${'z'.repeat(32)}/` }],
    ['another extension claiming our URL', { id: 'z'.repeat(32), url: `${ORIGIN}popup.html` }],
    ['a sender with no URL', { id: EXTENSION_ID }],
    ['a sender with no ID', { url: `${ORIGIN}popup.html` }],
  ])('rejects %s', (_name, sender) => {
    expect(isFromExtensionPage(sender as chrome.runtime.MessageSender)).toBe(false);
  });
});

describe('"Now saving to" toast', () => {
  it('follows setActive', async () => {
    await handleMessage({ type: 'setActive', notebookId: 'nb1' }, POPUP);
    expect(services.toastNowSaving).toHaveBeenCalledExactlyOnceWith('nb1');
  });

  it('follows createNotebook only when it becomes the active notebook', async () => {
    await handleMessage({ type: 'createNotebook', name: 'React' }, POPUP);
    expect(services.toastNowSaving).not.toHaveBeenCalled();
    await handleMessage({ type: 'createNotebook', name: 'React', makeActive: true }, POPUP);
    expect(services.toastNowSaving).toHaveBeenCalledExactlyOnceWith('nb9');
  });

  it('does not toast when the service fails', async () => {
    services.setActive.mockRejectedValue(new AppError('notebook-not-found'));
    const reply = await handleMessage({ type: 'setActive', notebookId: 'gone' }, POPUP);
    expect(reply.ok).toBe(false);
    expect(services.toastNowSaving).not.toHaveBeenCalled();
  });

  it('still succeeds when the toast fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.toastNowSaving.mockRejectedValue(new Error('tab gone'));
    const reply = await handleMessage({ type: 'setActive', notebookId: 'nb1' }, POPUP);
    expect(reply.ok).toBe(true);
  });
});

describe('handleMessage routing', () => {
  it.each<[Message, keyof typeof services, unknown[]]>([
    [{ type: 'setActive', notebookId: 'nb1' }, 'setActive', ['nb1']],
    [{ type: 'createNotebook', name: 'React' }, 'createNotebook', ['React', false]],
    [
      { type: 'createNotebook', name: 'React', makeActive: true },
      'createNotebook',
      ['React', true],
    ],
    [{ type: 'renameNotebook', notebookId: 'nb1', name: 'Vue' }, 'renameNotebook', ['nb1', 'Vue']],
    [{ type: 'deleteNotebook', notebookId: 'nb1' }, 'deleteNotebook', ['nb1']],
    [
      { type: 'moveNote', noteId: 'n1', notebookId: 'nb1' },
      'moveNote',
      ['n1', { notebookId: 'nb1' }],
    ],
    [
      { type: 'moveNote', noteId: 'n1', newNotebookName: 'React' },
      'moveNote',
      ['n1', { newNotebookName: 'React' }],
    ],
    [{ type: 'deleteNote', noteId: 'n1' }, 'deleteNote', ['n1']],
    [{ type: 'undoDelete', noteId: 'n1' }, 'undoDelete', ['n1']],
    [{ type: 'retryNote', noteId: 'n1' }, 'retryNote', ['n1']],
    [{ type: 'retryNow' }, 'retryNow', []],
    [{ type: 'dismissNotice', noticeId: 'x1' }, 'dismissNotice', ['x1']],
    [{ type: 'sweep' }, 'sweep', []],
    [{ type: 'connectGoogle' }, 'connectGoogle', []],
    [{ type: 'disconnectGoogle' }, 'disconnectGoogle', []],
    [{ type: 'export', notebookId: 'all' }, 'exportNotes', ['all', false]],
    [{ type: 'export', notebookId: 'all', uninstall: true }, 'exportNotes', ['all', true]],
    [{ type: 'exportDocs', notebookId: 'nb1' }, 'exportDocs', ['nb1']],
    [{ type: 'setDriveSync', on: false }, 'setDriveSync', [false]],
    [{ type: 'getDebugInfo' }, 'getDebugInfo', []],
  ])('routes %j to %s', async (message, service, args) => {
    const reply = await handleMessage(message, POPUP);
    expect(reply.ok).toBe(true);
    expect(services[service]).toHaveBeenCalledExactlyOnceWith(...args);
  });

  it("returns the service's data", async () => {
    services.createNotebook.mockResolvedValue({ notebookId: 'nb9' });
    expect(await handleMessage({ type: 'createNotebook', name: 'React' }, POPUP)).toEqual({
      ok: true,
      data: { notebookId: 'nb9' },
    });
  });

  it('kicks sync after a sweep', async () => {
    await handleMessage({ type: 'sweep' }, POPUP);
    expect(services.kick).toHaveBeenCalledOnce();
  });
});

describe('handleMessage errors', () => {
  const internal = {
    ok: false,
    error: {
      code: 'internal',
      message:
        'Something went wrong. Try again. If it keeps happening, use Copy debug info in Settings and contact Support.',
      retryable: false,
    },
  };

  it('answers a page script with an error and calls no service', async () => {
    const reply = await handleMessage(
      { type: 'deleteNotebook', notebookId: 'nb1' },
      { id: EXTENSION_ID, url: 'https://evil.example/' },
    );
    expect(reply).toEqual(internal);
    expect(services.deleteNotebook).not.toHaveBeenCalled();
  });

  it('answers a foreign extension with an error', async () => {
    const reply = await handleMessage(
      { type: 'getDebugInfo' },
      { id: 'z'.repeat(32), url: `chrome-extension://${'z'.repeat(32)}/` },
    );
    expect(reply).toEqual(internal);
    expect(services.getDebugInfo).not.toHaveBeenCalled();
  });

  it('answers an unknown message type with an error', async () => {
    expect(await handleMessage({ type: 'dropDatabase' }, POPUP)).toEqual(internal);
  });

  it('answers an invalid payload with an error', async () => {
    expect(await handleMessage({ type: 'deleteNote' }, POPUP)).toEqual(internal);
    expect(services.deleteNote).not.toHaveBeenCalled();
  });

  it('turns an AppError into its code and text', async () => {
    services.createNotebook.mockRejectedValue(new AppError('name-taken'));
    expect(await handleMessage({ type: 'createNotebook', name: 'React' }, POPUP)).toEqual({
      ok: false,
      error: {
        code: 'name-taken',
        message: 'A notebook with this name already exists',
        retryable: false,
      },
    });
  });

  it('keeps retryable and uses Mac text on a Mac', async () => {
    os = 'mac';
    services.retryNow.mockRejectedValue(new AppError('clipboard-stale', true));
    expect(await handleMessage({ type: 'retryNow' }, POPUP)).toEqual({
      ok: false,
      error: {
        code: 'clipboard-stale',
        message:
          'This page hides selected text from extensions. To save it, press ⌘C to copy it, then press the save shortcut again. Or right-click → Save to eazy-notes.',
        retryable: true,
      },
    });
  });

  it('turns an unexpected exception into internal and logs it', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    services.deleteNote.mockRejectedValue(new TypeError('boom'));
    expect(await handleMessage({ type: 'deleteNote', noteId: 'n1' }, POPUP)).toEqual(internal);
    expect(consoleError).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });
});

describe('onRuntimeMessage', () => {
  it('keeps the channel open and sends the reply', async () => {
    services.getDebugInfo.mockResolvedValue({ version: '1.2.3' });
    const reply = await new Promise((resolve) => {
      expect(onRuntimeMessage({ type: 'getDebugInfo' }, POPUP, resolve)).toBe(true);
    });
    expect(reply).toEqual({ ok: true, data: { version: '1.2.3' } });
  });
});
