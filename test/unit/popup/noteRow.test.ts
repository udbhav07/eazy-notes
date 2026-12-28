// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { noteRow } from '../../../src/popup/components/noteRow.ts';
import type { Note } from '../../../src/shared/types.ts';

const base: Note = {
  id: 'a b',
  notebookId: 'inbox',
  type: 'image',
  plain: '',
  title: 'Page',
  url: 'https://example.com',
  createdAt: 1,
  sync: 'synced',
};

describe('noteRow thumbnail', () => {
  it('wraps the image in a named link to the viewer in a new tab', () => {
    const link = noteRow(base, 2).querySelector('a.thumb-link');
    expect(link?.getAttribute('href')).toBe('viewer.html?note=a%20b');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('aria-label')).toBe('Open screenshot full size');
    expect(link?.querySelector('img')).not.toBeNull();
  });

  it('has no thumbnail link for a text note', () => {
    expect(
      noteRow({ ...base, type: 'text', plain: 'hi' }, 2).querySelector('a.thumb-link'),
    ).toBeNull();
  });
});
