import { describe, expect, it } from 'vitest';
import {
  addedTo,
  addedToWithPreview,
  copyKey,
  count,
  errorMessage,
  movedTo,
  noNotesYet,
  notebookNotes,
  preview,
  pressCopyFirst,
  relativeTime,
  shortcutText,
  syncFailed,
  syncFailedAlert,
} from '../../../src/shared/copy.ts';
import type { ErrorCode } from '../../../src/shared/errors.ts';

const ALL_CODES: readonly ErrorCode[] = [
  'nothing-selected',
  'restricted-page',
  'capture-failed',
  'capture-rate-limited',
  'clipboard-denied',
  'clipboard-stale',
  'setup-needed',
  'name-empty',
  'name-too-long',
  'name-spaces',
  'name-taken',
  'inbox-protected',
  'same-notebook',
  'note-not-found',
  'notebook-not-found',
  'undo-expired',
  'google-not-connected',
  'google-reconnect',
  'google-wrong-account',
  'google-drive-full',
  'google-doc-too-big',
  'google-bad-image',
  'google-sharing-blocked',
  'google-retry-limit',
  'offline',
  'export-failed',
  'internal',
];

describe('notebookNotes', () => {
  it.each([
    ['React', 'React notes'],
    ['React notes', 'React notes'],
    ['React Notes', 'React Notes'],
    ['notes', 'notes'],
    ['Footnotes', 'Footnotes notes'],
    ['notes on React', 'notes on React notes'],
  ])('%s → %s', (name, expected) => {
    expect(notebookNotes(name)).toBe(expected);
  });
});

describe('toast text', () => {
  it('never says "notes notes"', () => {
    expect(addedTo('Inbox')).toBe('Added to Inbox notes');
    expect(addedTo('React notes')).toBe('Added to React notes');
    expect(movedTo('React')).toBe('Moved to React notes');
    expect(movedTo('React notes')).toBe('Moved to React notes');
  });

  it('shows the first words of a copy-fallback save', () => {
    expect(addedToWithPreview('React notes', 'useEffect runs after every render')).toBe(
      'Added to React notes: "useEffect runs after…"',
    );
  });
});

describe('preview', () => {
  it('keeps short text whole and collapses whitespace', () => {
    expect(preview('  one\n two  ')).toBe('one two');
    expect(preview('one two three')).toBe('one two three');
  });

  it('cuts after three words', () => {
    expect(preview('one two three four')).toBe('one two three…');
  });

  it('cuts one long word by characters without splitting surrogate pairs', () => {
    const long = '😀'.repeat(50);
    expect(preview(long)).toBe(`${'😀'.repeat(40)}…`);
  });
});

describe('shortcutText', () => {
  it('keeps Chrome text on Windows, Linux and ChromeOS', () => {
    expect(shortcutText('Ctrl+Shift+X', 'other')).toBe('Ctrl+Shift+X');
  });

  it('uses Mac symbols in Apple order on a Mac', () => {
    expect(shortcutText('Ctrl+Shift+X', 'mac')).toBe('⇧⌘X');
    expect(shortcutText('Command+Shift+Y', 'mac')).toBe('⇧⌘Y');
    expect(shortcutText('Alt+MacCtrl+S', 'mac')).toBe('⌃⌥S');
  });

  it('keeps text Chrome already gave in symbols', () => {
    expect(shortcutText('⇧⌘X', 'mac')).toBe('⇧⌘X');
  });

  it('says "Not set" for an unset shortcut', () => {
    expect(shortcutText('', 'mac')).toBe('Not set');
    expect(shortcutText('', 'other')).toBe('Not set');
  });
});

describe('copy key', () => {
  it('is Ctrl+C, or ⌘C on a Mac', () => {
    expect(copyKey('other')).toBe('Ctrl+C');
    expect(copyKey('mac')).toBe('⌘C');
    expect(pressCopyFirst('mac')).toBe(
      'This page hides selected text from extensions. To save it, press ⌘C to copy it, then press the save shortcut again. Or right-click → Save to eazy-notes.',
    );
    expect(errorMessage('clipboard-stale', 'other')).toBe(
      'This page hides selected text from extensions. To save it, press Ctrl+C to copy it, then press the save shortcut again. Or right-click → Save to eazy-notes.',
    );
  });
});

describe('noNotesYet', () => {
  it("names the user's actual save shortcut", () => {
    expect(noNotesYet('Alt+Q', 'other')).toBe('No notes yet. Select text and press Alt+Q.');
    expect(noNotesYet('Ctrl+Shift+X', 'mac')).toBe('No notes yet. Select text and press ⇧⌘X.');
  });

  it('points to right-click when the shortcut is unset', () => {
    expect(noNotesYet('', 'other')).toBe(
      'No notes yet. Select text and right-click → Save to eazy-notes.',
    );
  });
});

describe('errorMessage', () => {
  it.each(ALL_CODES)('has text for %s', (code) => {
    expect(errorMessage(code, 'other').trim()).not.toBe('');
  });

  it('uses the PRD wording for fixed messages', () => {
    expect(errorMessage('nothing-selected', 'other')).toBe(
      'Nothing selected. Highlight some text first, then press the shortcut.',
    );
    expect(errorMessage('name-taken', 'other')).toBe('A notebook with this name already exists');
    expect(errorMessage('capture-rate-limited', 'other')).toBe(
      'Chrome allows about 2 screenshots a second. Wait a moment and try again.',
    );
    expect(errorMessage('google-drive-full', 'other')).toBe(
      'Google Drive is full. Free space, then retry',
    );
    expect(errorMessage('internal', 'other')).toBe(
      'Something went wrong. Try again. If it keeps happening, use Copy debug info in Settings and contact Support.',
    );
  });
});

describe('counts', () => {
  it('pluralises', () => {
    expect(count(0, 'note')).toBe('0 notes');
    expect(count(1, 'note')).toBe('1 note');
    expect(count(2, 'note')).toBe('2 notes');
  });

  it('pluralises the sync alert', () => {
    expect(syncFailedAlert(1)).toBe("1 note didn't sync. Open eazy-notes to retry.");
    expect(syncFailedAlert(3)).toBe("3 notes didn't sync. Open eazy-notes to retry.");
  });
});

describe('syncFailed', () => {
  it('builds the ⚠ row label', () => {
    expect(syncFailed('google-retry-limit')).toBe(
      "Sync failed: Couldn't sync after several tries. Check your internet connection. Retry",
    );
  });
});

describe('relativeTime', () => {
  const now = 10 * 86_400_000;
  it.each([
    [0, 'just now'],
    [59_999, 'just now'],
    [60_000, '1 min ago'],
    [5 * 60_000, '5 min ago'],
    [3_600_000, '1 h ago'],
    [86_400_000 - 1, '23 h ago'],
    [86_400_000, '1 day ago'],
    [3 * 86_400_000, '3 days ago'],
    [-5_000, 'just now'],
  ])('%i ms ago → %s', (elapsed, expected) => {
    expect(relativeTime(now - elapsed, now)).toBe(expected);
  });
});
