// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Command = { name: string; shortcut: string };

const COMMANDS: Command[] = [
  { name: 'save-selection', shortcut: 'Ctrl+Shift+X' },
  { name: 'screenshot', shortcut: 'Ctrl+Shift+S' },
  { name: 'switch-notebook', shortcut: 'Ctrl+Shift+Y' },
  { name: '_execute_action', shortcut: '' },
];

const create = vi.fn(() => Promise.resolve());

function stub(options: {
  commands?: Command[];
  suggested?: string[];
  onToolbar?: boolean;
  support?: string;
  privacy?: string;
}): void {
  const suggested = options.suggested ?? ['save-selection', 'screenshot', 'switch-notebook'];
  vi.stubGlobal('__SUPPORT_URL__', options.support ?? '');
  vi.stubGlobal('__PRIVACY_POLICY_URL__', options.privacy ?? '');
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: () => Promise.resolve({}) },
      onChanged: { addListener: () => undefined, removeListener: () => undefined },
    },
    permissions: { contains: () => Promise.resolve(false) },
    commands: { getAll: () => Promise.resolve(options.commands ?? COMMANDS) },
    action: { getUserSettings: () => Promise.resolve({ isOnToolbar: options.onToolbar ?? false }) },
    tabs: { create },
    runtime: {
      getPlatformInfo: () => Promise.resolve({ os: 'linux' }),
      getManifest: () => ({
        commands: Object.fromEntries(
          suggested.map((name) => [name, { suggested_key: { default: 'Ctrl+Shift+Q' } }]),
        ),
      }),
    },
  });
}

async function open(options: Parameters<typeof stub>[0] = {}): Promise<void> {
  stub(options);
  vi.resetModules();
  await import('../../../src/welcome/welcome.ts');
  await vi.waitFor(() => expect(document.querySelectorAll('#shortcuts li')).toHaveLength(3));
}

beforeEach(() => {
  const html = readFileSync('src/welcome/welcome.html', 'utf8');
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...parsed.body.childNodes);
  create.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const pin = (): HTMLElement => document.getElementById('pin') as HTMLElement;

describe('welcome page', () => {
  it('shows the pin hint while the icon is not on the toolbar', async () => {
    await open({ onToolbar: false });
    await vi.waitFor(() => expect(pin().hidden).toBe(false));
    expect(pin().textContent).toContain('Pin eazy-notes');
  });

  it('hides the pin hint once the icon is pinned', async () => {
    await open({ onToolbar: true });
    await Promise.resolve();
    expect(pin().hidden).toBe(true);
  });

  it('shows only the three shortcuts, with their keys', async () => {
    await open();
    const rows = [...document.querySelectorAll('#shortcuts li')].map((row) => row.textContent);
    expect(rows).toEqual([
      'Save selected text: Ctrl+Shift+X',
      'Take a screenshot: Ctrl+Shift+S',
      'Switch notebook: Ctrl+Shift+Y',
    ]);
  });

  it('warns on the row and highlights the link when a suggested key was lost', async () => {
    await open({
      commands: [
        { name: 'save-selection', shortcut: '' },
        { name: 'screenshot', shortcut: 'Ctrl+Shift+S' },
        { name: 'switch-notebook', shortcut: 'Ctrl+Shift+Y' },
      ],
    });
    const rows = document.querySelectorAll('#shortcuts li');
    expect(rows[0]?.textContent).toContain('used by another extension');
    expect(rows[1]?.textContent).not.toContain('another extension');
    const link = document.getElementById('change-shortcuts') as HTMLElement;
    await vi.waitFor(() => expect(link.classList.contains('attention')).toBe(true));
    expect(link.getAttribute('aria-describedby')).toBe('shortcuts-warning');
    expect((document.getElementById('shortcuts-warning') as HTMLElement).hidden).toBe(false);
  });

  it('does not warn about an empty shortcut that never had a suggested key', async () => {
    await open({
      commands: [
        { name: 'save-selection', shortcut: '' },
        { name: 'screenshot', shortcut: 'Ctrl+Shift+S' },
        { name: 'switch-notebook', shortcut: 'Ctrl+Shift+Y' },
      ],
      suggested: ['screenshot', 'switch-notebook'],
    });
    expect(document.querySelector('#shortcuts')?.textContent).toContain('Not set');
    expect(document.querySelector('#shortcuts')?.textContent).not.toContain('another extension');
    expect(document.getElementById('change-shortcuts')?.classList.contains('attention')).toBe(
      false,
    );
    expect((document.getElementById('shortcuts-warning') as HTMLElement).hidden).toBe(true);
  });

  it('renders the support and privacy links only when their URLs are set', async () => {
    await open();
    expect(document.querySelectorAll('#links a')).toHaveLength(0);
    document.getElementById('links')?.replaceChildren();
    await open({ support: 'https://example.com/help', privacy: 'https://example.com/privacy' });
    const hrefs = [...document.querySelectorAll<HTMLAnchorElement>('#links a')].map((a) => a.href);
    expect(hrefs).toEqual(['https://example.com/help', 'https://example.com/privacy']);
  });

  it('opens the Chrome shortcuts page from Change shortcuts', async () => {
    await open();
    document.getElementById('change-shortcuts')?.click();
    expect(create).toHaveBeenCalledExactlyOnceWith({ url: 'chrome://extensions/shortcuts' });
  });
});
