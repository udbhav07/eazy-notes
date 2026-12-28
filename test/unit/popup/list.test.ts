// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { header } from '../../../src/popup/components/header.ts';
import { isOpenableUrl, noteRow, syncState } from '../../../src/popup/components/noteRow.ts';
import {
  countSync,
  emptyText,
  matchesQuery,
  parseChanged,
  visibleNotes,
} from '../../../src/popup/views/list.ts';
import type { Note } from '../../../src/shared/types.ts';

const NOW = 1_000_000_000_000;
const MINUTE_MS = 60_000;

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    notebookId: 'inbox',
    type: 'text',
    plain: 'useEffect runs after render',
    title: 'React docs',
    url: 'https://react.dev/learn',
    createdAt: NOW - 5 * MINUTE_MS,
    sync: 'synced',
    ...overrides,
  };
}

describe('matchesQuery', () => {
  it('ignores case in text, title and address', () => {
    const target = note();
    expect(matchesQuery(target, 'useeffect')).toBe(true);
    expect(matchesQuery(target, 'react docs')).toBe(true);
    expect(matchesQuery(target, 'REACT.DEV')).toBe(true);
    expect(matchesQuery(target, 'vue')).toBe(false);
  });
});

describe('visibleNotes', () => {
  const inbox = note({ id: 'a' });
  const react = note({ id: 'b', notebookId: 'react', sync: 'failed' });
  const waiting = note({ id: 'c', notebookId: 'react', sync: 'pending', plain: 'Hooks' });
  const all = [inbox, react, waiting];

  it('keeps only the active notebook for "active"', () => {
    expect(visibleNotes(all, 'active', 'react', '')).toEqual([react, waiting]);
  });

  it('keeps every notebook for "all"', () => {
    expect(visibleNotes(all, 'all', 'react', '')).toEqual(all);
  });

  it('keeps only failed notes, in any notebook, for "failed"', () => {
    expect(visibleNotes(all, 'failed', 'inbox', '')).toEqual([react]);
  });

  it('searches within the filter and ignores surrounding spaces', () => {
    expect(visibleNotes(all, 'all', 'inbox', '  HOOKS ')).toEqual([waiting]);
    expect(visibleNotes(all, 'active', 'inbox', 'hooks')).toEqual([]);
  });
});

describe('countSync', () => {
  it('counts waiting and failed notes', () => {
    const notes = [note({ sync: 'pending' }), note({ sync: 'failed' }), note({ sync: 'failed' })];
    expect(countSync(notes)).toEqual({ waiting: 1, failed: 2 });
  });
});

describe('emptyText', () => {
  it('shows the user shortcut when nothing is saved yet', () => {
    expect(emptyText('active', '', 'Ctrl+Shift+X', 'other')).toBe(
      'No notes yet. Select text and press Ctrl+Shift+X.',
    );
  });

  it('shows "No notes match" for a search or the Didn\'t sync filter', () => {
    expect(emptyText('all', 'zzz', 'Ctrl+Shift+X', 'other')).toBe('No notes match');
    expect(emptyText('failed', '', 'Ctrl+Shift+X', 'other')).toBe('No notes match');
  });
});

describe('isOpenableUrl', () => {
  it('allows only http, https and file', () => {
    expect(isOpenableUrl('https://a.com')).toBe(true);
    expect(isOpenableUrl('http://a.com')).toBe(true);
    expect(isOpenableUrl('file:///tmp/a.pdf')).toBe(true);
    expect(isOpenableUrl('javascript:alert(1)')).toBe(false);
    expect(isOpenableUrl('chrome://settings')).toBe(false);
    expect(isOpenableUrl('not a url')).toBe(false);
  });
});

describe('syncState', () => {
  it('labels each state', () => {
    expect(syncState(note({ sync: 'synced' }))).toEqual({ icon: '✓', label: 'Synced' });
    expect(syncState(note({ sync: 'pending' }))).toEqual({ icon: '⏳', label: 'Waiting to sync' });
    expect(syncState(note({ sync: 'failed', syncReason: 'google-doc-too-big' }))).toEqual({
      icon: '⚠',
      label: 'Sync failed: The Doc is too big. Retry',
    });
  });
});

describe('noteRow', () => {
  it('renders snippet, source link, relative time and the sync label', () => {
    const row = noteRow(note(), NOW);
    expect(row.querySelector('.snippet')?.textContent).toBe('useEffect runs after render');
    const link = row.querySelector('a');
    expect(link?.textContent).toBe('React docs');
    expect(link?.getAttribute('href')).toBe('https://react.dev/learn');
    expect(link?.target).toBe('_blank');
    expect(row.querySelector('time')?.textContent).toBe('5 min ago');
    expect(row.querySelector('.label')?.textContent).toBe('Synced');
  });

  it('shows text, never markup, from a hostile note', () => {
    const row = noteRow(note({ plain: '<img src=x onerror=alert(1)>', title: '<b>t</b>' }), NOW);
    expect(row.querySelector('.snippet img')).toBeNull();
    expect(row.querySelector('.snippet')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(row.querySelector('.source')?.textContent).toBe('<b>t</b>');
  });

  it('does not link a non-web address and falls back to the address without a title', () => {
    const row = noteRow(note({ url: 'chrome://extensions', title: '' }), NOW);
    expect(row.querySelector('a')).toBeNull();
    expect(row.querySelector('.source')?.textContent).toBe('chrome://extensions');
  });

  it('cuts a very long snippet', () => {
    const row = noteRow(note({ plain: 'x'.repeat(1000) }), NOW);
    expect(row.querySelector('.snippet')?.textContent).toHaveLength(300);
  });

  it('renders an image note as a labelled picture', () => {
    const row = noteRow(note({ type: 'image', plain: '' }), NOW);
    expect(row.querySelector('img')?.alt).toBe('Screenshot');
    expect(row.querySelector('.snippet')).toBeNull();
  });
});

describe('header', () => {
  it('joins the notebook with the counts and makes the failed count a button', () => {
    const onFailed = vi.fn();
    const onSettings = vi.fn();
    const onNotebook = vi.fn();
    const { element, update } = header({ onSettings, onFailed, onNotebook });
    update({ notebookName: 'React', waiting: 3, failed: 1 });
    expect(element.querySelector('.status-line')?.textContent).toBe(
      "React · 3 waiting · 1 didn't sync",
    );
    element.querySelector<HTMLButtonElement>('.link-button')?.click();
    expect(onFailed).toHaveBeenCalledOnce();
    element.querySelector<HTMLButtonElement>('[aria-label="Settings"]')?.click();
    expect(onSettings).toHaveBeenCalledOnce();
    element.querySelector<HTMLButtonElement>('.notebook-button')?.click();
    expect(onNotebook).toHaveBeenCalledOnce();
  });

  it('keeps keyboard focus on the notebook button across updates', () => {
    const { element, update } = header({
      onSettings: vi.fn(),
      onFailed: vi.fn(),
      onNotebook: vi.fn(),
    });
    document.body.append(element);
    update({ notebookName: 'Inbox', waiting: 0, failed: 0 });
    const button = element.querySelector<HTMLButtonElement>('.notebook-button');
    button?.focus();
    update({ notebookName: 'React', waiting: 2, failed: 1 });
    expect(document.activeElement).toBe(button);
    expect(button?.textContent).toBe('React');
    element.remove();
  });

  it('shows only the notebook when nothing is waiting or failed', () => {
    const { element, update } = header({
      onSettings: vi.fn(),
      onFailed: vi.fn(),
      onNotebook: vi.fn(),
    });
    update({ notebookName: 'Inbox', waiting: 0, failed: 0 });
    expect(element.querySelector('.status-line')?.textContent).toBe('Inbox');
    expect(element.querySelector<HTMLElement>('.link-button')?.hidden).toBe(true);
  });
});

describe('parseChanged', () => {
  it('reads a list of note IDs', () => {
    expect(parseChanged({ changed: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(parseChanged({ changed: [] })).toEqual([]);
  });

  it('treats "all" and anything unexpected as a full refresh', () => {
    expect(parseChanged({ changed: 'all' })).toBe('all');
    expect(parseChanged({ changed: [1] })).toBe('all');
    expect(parseChanged(null)).toBe('all');
    expect(parseChanged('x')).toBe('all');
  });
});
