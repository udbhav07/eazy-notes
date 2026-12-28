// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderViewer, noteIdFromSearch, type ViewerDeps } from '../../../src/viewer/viewer.ts';
import type { Note } from '../../../src/shared/types.ts';

const imageNote: Note = {
  id: 'n1',
  notebookId: 'inbox',
  type: 'image',
  plain: '',
  title: 'Page',
  url: 'https://example.com',
  createdAt: 1,
  sync: 'synced',
};

function deps(note: Note | undefined, blob: Blob | undefined): ViewerDeps {
  return { getNote: () => Promise.resolve(note), getImage: () => Promise.resolve(blob) };
}

afterEach(() => vi.unstubAllGlobals());

describe('noteIdFromSearch', () => {
  it('reads the note id', () => {
    expect(noteIdFromSearch('?note=abc')).toBe('abc');
  });

  it('is undefined when missing or empty', () => {
    expect(noteIdFromSearch('')).toBeUndefined();
    expect(noteIdFromSearch('?note=')).toBeUndefined();
  });
});

describe('renderViewer', () => {
  const stubUrls = (): { revoke: ReturnType<typeof vi.fn> } => {
    const revoke = vi.fn();
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = revoke;
    return { revoke };
  };

  it('shows the image and revokes its URL on request', async () => {
    const { revoke } = stubUrls();
    const root = document.createElement('main');
    const cleanup = await renderViewer(root, 'n1', deps(imageNote, new Blob(['x'])));
    expect(root.querySelector('img')?.getAttribute('src')).toBe('blob:test');
    expect(document.title).toBe('Screenshot – eazy-notes');
    cleanup();
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });

  it.each([
    ['no id', undefined, imageNote, new Blob(['x'])],
    ['unknown note', 'n1', undefined, new Blob(['x'])],
    ['deleted note', 'n1', { ...imageNote, deletedAt: 5 }, new Blob(['x'])],
    ['text note', 'n1', { ...imageNote, type: 'text' as const }, new Blob(['x'])],
    ['missing image', 'n1', imageNote, undefined],
  ])('says the note is gone for %s', async (_name, id, note, blob) => {
    stubUrls();
    const root = document.createElement('main');
    await renderViewer(root, id, deps(note, blob));
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toBe('This note no longer exists');
  });
});
