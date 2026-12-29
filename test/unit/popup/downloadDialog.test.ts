// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openChoiceDialog } from '../../../src/popup/components/choiceDialog.ts';
import {
  docsBlockedReason,
  openDownloadDialog,
} from '../../../src/popup/components/downloadDialog.ts';
import { renderSettings } from '../../../src/popup/views/settings.ts';
import * as db from '../../../src/shared/db.ts';

vi.mock('../../../src/shared/db.ts', () => ({
  getNotebook: vi.fn(),
  listNotebooks: vi.fn(() => Promise.resolve([])),
  listNotes: vi.fn(() => Promise.resolve([])),
}));

let stored: Record<string, unknown>;
const sendMessage = vi.fn();
const uninstallSelf = vi.fn();

beforeEach(() => {
  stored = {};
  sendMessage.mockReset().mockResolvedValue({ ok: true, data: undefined });
  uninstallSelf.mockReset().mockResolvedValue(undefined);
  vi.mocked(db.getNotebook).mockResolvedValue(undefined);
  vi.stubGlobal('__SUPPORT_URL__', '');
  vi.stubGlobal('__PRIVACY_POLICY_URL__', '');
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: (key: string) => Promise.resolve(key in stored ? { [key]: stored[key] } : {}) },
      onChanged: { addListener: () => undefined, removeListener: () => undefined },
    },
    runtime: {
      sendMessage,
      getPlatformInfo: () => Promise.resolve({ os: 'linux' }),
      getManifest: () => ({ commands: {} }),
    },
    commands: { getAll: () => Promise.resolve([]) },
    permissions: { contains: () => Promise.resolve(false) },
    management: { uninstallSelf },
  });
  // jsdom has <dialog> but not its modal methods.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const choices = (): HTMLButtonElement[] =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('dialog button'));
const choice = (label: string): HTMLButtonElement | undefined =>
  choices().find((button) => button.querySelector('.choice-label')?.textContent === label);

describe('openChoiceDialog', () => {
  it('shows the error a choice returns, and closes and refocuses the opener on Cancel', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    openChoiceDialog({
      title: 'Pick',
      opener,
      choices: [{ label: 'Go', run: () => Promise.resolve('No luck') }],
    });
    expect(document.querySelector('dialog')?.getAttribute('aria-labelledby')).toBe(
      'choice-dialog-title',
    );
    choice('Go')?.click();
    await vi.waitFor(() =>
      expect(document.querySelector('dialog [role="alert"]')?.textContent).toBe('No luck'),
    );
    choices()
      .find((button) => button.textContent === 'Cancel')
      ?.click();
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('docsBlockedReason', () => {
  it('needs Google connected, Drive sync on, and a Doc for one notebook', async () => {
    expect(await docsBlockedReason('all')).toBe('Needs Google connected and Drive sync on.');
    stored = { google: { status: 'connected' }, driveSync: false };
    expect(await docsBlockedReason('all')).toBe('Needs Google connected and Drive sync on.');
    stored = { google: { status: 'connected' } };
    expect(await docsBlockedReason('all')).toBeUndefined();
    expect(await docsBlockedReason('inbox')).toBe(
      'Not available: this notebook has no Google Doc yet.',
    );
    vi.mocked(db.getNotebook).mockResolvedValue({
      id: 'inbox',
      name: 'Inbox',
      nameKey: 'inbox',
      createdAt: 1,
      lastUsedAt: 1,
      docId: 'd1',
    });
    expect(await docsBlockedReason('inbox')).toBeUndefined();
  });
});

describe('openDownloadDialog', () => {
  it('offers the local copy, greys out the Docs copy when not connected, and exports', async () => {
    const onStarted = vi.fn();
    const opener = document.createElement('button');
    await openDownloadDialog({ opener, notebook: { id: 'inbox', name: 'Inbox' }, onStarted });
    expect(document.querySelector('dialog h2')?.textContent).toBe('Download Inbox notebook');
    expect(choice('Google Docs copy (.docx)')?.disabled).toBe(true);
    choice('Local copy (.md + images)')?.click();
    await vi.waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    expect(sendMessage).toHaveBeenCalledWith({ type: 'export', notebookId: 'inbox' });
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('exports every notebook as Docs when connected', async () => {
    stored = { google: { status: 'connected' } };
    await openDownloadDialog({ opener: document.body, onStarted: () => undefined });
    expect(document.querySelector('dialog h2')?.textContent).toBe('Download all notebooks');
    choice('Google Docs copy (.docx)')?.click();
    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({ type: 'exportDocs', notebookId: 'all' }),
    );
  });
});

describe('Remove extension', () => {
  async function openRemove(): Promise<void> {
    renderSettings(document.body.appendChild(document.createElement('div')), () => undefined);
    document.querySelector<HTMLButtonElement>('.danger-zone button')?.click();
    await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());
  }

  it('warns how many notes are deleted and downloads them before removing', async () => {
    vi.mocked(db.listNotes).mockResolvedValue([{ id: 'a' }, { id: 'b' }] as never);
    await openRemove();
    expect(document.querySelector('dialog p')?.textContent).toContain('the 2 notes saved');
    choice('Download all notes, then remove')?.click();
    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({
        type: 'export',
        notebookId: 'all',
        uninstall: true,
      }),
    );
    expect(uninstallSelf).not.toHaveBeenCalled();
  });

  it('removes at once through Chrome, which asks to confirm', async () => {
    await openRemove();
    choice('Remove without downloading')?.click();
    await vi.waitFor(() => expect(uninstallSelf).toHaveBeenCalledWith({ showConfirmDialog: true }));
  });
});
