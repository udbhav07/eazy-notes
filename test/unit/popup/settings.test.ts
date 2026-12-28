// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderConfirm } from '../../../src/popup/views/confirm.ts';
import {
  renderSettings,
  renderShortcuts,
  sortNotebooks,
} from '../../../src/popup/views/settings.ts';
import * as db from '../../../src/shared/db.ts';
import type { Notebook } from '../../../src/shared/types.ts';

vi.mock('../../../src/shared/db.ts', () => ({ listNotebooks: vi.fn() }));

type Command = { name: string; shortcut: string; description: string };

function stubChrome(commands: Command[], declaredKeys: Record<string, string | undefined>): void {
  vi.stubGlobal('__SUPPORT_URL__', '');
  vi.stubGlobal('__PRIVACY_POLICY_URL__', '');
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: () => Promise.resolve({}) },
      onChanged: { addListener: () => undefined, removeListener: () => undefined },
    },
    commands: { getAll: () => Promise.resolve(commands) },
    runtime: {
      getPlatformInfo: () => Promise.resolve({ os: 'linux' }),
      getManifest: () => ({
        commands: Object.fromEntries(
          Object.entries(declaredKeys).map(([name, key]) => [
            name,
            key ? { suggested_key: { default: key } } : {},
          ]),
        ),
      }),
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('renderShortcuts', () => {
  it('shows the key when one is set', async () => {
    stubChrome([{ name: 'screenshot', shortcut: 'Ctrl+Shift+S', description: '' }], {
      screenshot: 'Ctrl+Shift+S',
    });
    const list = document.createElement('ul');
    await renderShortcuts(list);
    expect(list.textContent).toContain('Take a screenshot: Ctrl+Shift+S');
    expect(list.textContent).not.toContain('another extension');
  });

  it('explains an unset key when the command ships with a suggested key', async () => {
    stubChrome([{ name: 'save-selection', shortcut: '', description: '' }], {
      'save-selection': 'Ctrl+Shift+X',
    });
    const list = document.createElement('ul');
    await renderShortcuts(list);
    expect(list.textContent).toContain('Not set');
    expect(list.textContent).toContain('used by another extension');
  });

  it('shows plain "Not set" for a command with no suggested key', async () => {
    stubChrome([{ name: '_execute_action', shortcut: '', description: '' }], {
      _execute_action: undefined,
    });
    const list = document.createElement('ul');
    await renderShortcuts(list);
    expect(list.textContent).toContain('Open eazy-notes: Not set');
    expect(list.textContent).not.toContain('another extension');
  });

  it('gives each row a Change button', async () => {
    stubChrome(
      [
        { name: 'a', shortcut: '', description: 'A' },
        { name: 'b', shortcut: '', description: 'B' },
      ],
      {},
    );
    const list = document.createElement('ul');
    await renderShortcuts(list);
    expect(list.querySelectorAll('button')).toHaveLength(2);
  });
});

describe('sortNotebooks', () => {
  const book = (id: string, createdAt: number): Notebook => ({
    id,
    name: id,
    nameKey: id,
    createdAt,
    lastUsedAt: createdAt,
  });

  it('puts Inbox first, then the rest by creation time', () => {
    const sorted = sortNotebooks([book('vue', 30), book('inbox', 50), book('react', 10)]);
    expect(sorted.map((notebook) => notebook.id)).toEqual(['inbox', 'react', 'vue']);
  });
});

describe('renderConfirm', () => {
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  const buttons = (root: HTMLElement): HTMLButtonElement[] => [...root.querySelectorAll('button')];

  it('offers only Cancel without options', () => {
    const root = document.createElement('div');
    const onBack = vi.fn();
    renderConfirm(root, onBack);
    expect(buttons(root).map((b) => b.textContent)).toEqual(['Cancel']);
    buttons(root)[0]?.click();
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('goes back after a successful delete', async () => {
    const root = document.createElement('div');
    const onBack = vi.fn();
    renderConfirm(root, onBack, { name: 'React', onConfirm: () => Promise.resolve(undefined) });
    expect(root.textContent).toContain('Delete "React"?');
    buttons(root)[0]?.click();
    await flush();
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('shows the error and re-enables Delete when the delete fails', async () => {
    const root = document.createElement('div');
    const onBack = vi.fn();
    renderConfirm(root, onBack, { name: 'React', onConfirm: () => Promise.resolve('Nope') });
    const remove = buttons(root)[0];
    remove?.click();
    expect(remove?.disabled).toBe(true);
    await flush();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('Nope');
    expect(remove?.disabled).toBe(false);
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('renderSettings refresh', () => {
  const book = (id: string, createdAt: number): Notebook => ({
    id,
    name: id,
    nameKey: id,
    createdAt,
    lastUsedAt: createdAt,
  });
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  it('keeps focus on the same row control when the rows are rebuilt', async () => {
    stubChrome([], {});
    const listNotebooks = vi.mocked(db.listNotebooks);
    listNotebooks.mockResolvedValue([book('inbox', 0), book('react', 1)]);
    const root = document.createElement('div');
    document.body.append(root);
    const handle = renderSettings(root, vi.fn());
    await flush();
    const target = (): HTMLElement | null =>
      root.querySelector('[data-notebook-id="react"] [data-action="delete"]');
    target()?.focus();
    expect(document.activeElement).toBe(target());

    listNotebooks.mockResolvedValue([book('inbox', 0), book('react', 1), book('vue', 2)]);
    handle.refresh('all');
    await flush();
    expect(root.querySelectorAll('[data-notebook-id]')).toHaveLength(3);
    expect(document.activeElement).toBe(target());
  });

  it('ignores a note-only change', async () => {
    stubChrome([], {});
    const listNotebooks = vi.mocked(db.listNotebooks);
    listNotebooks.mockResolvedValue([book('inbox', 0)]);
    const root = document.createElement('div');
    const handle = renderSettings(root, vi.fn());
    await flush();
    listNotebooks.mockClear();
    handle.refresh(['n1']);
    await flush();
    expect(listNotebooks).not.toHaveBeenCalled();
  });
});
