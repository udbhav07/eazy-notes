import { unzipSync, strFromU8 } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, Notebook } from '../../../src/shared/types.ts';

const db = vi.hoisted(() => ({
  listNotebooks: vi.fn(),
  listNotes: vi.fn(),
  listNotesInNotebook: vi.fn(),
  getImage: vi.fn(),
}));
vi.mock('../../../src/shared/db.ts', () => db);

const { buildDocsUrl, buildZip } = await import('../../../src/offscreen/export.ts');

const T0 = new Date(2026, 0, 15, 12).getTime();
const book = (id: string, name: string): Notebook =>
  ({ id, name, nameKey: name.toLowerCase() }) as Notebook;
const note = (id: string, overrides: Partial<Note> = {}): Note => ({
  id,
  notebookId: 'inbox',
  type: 'text',
  plain: `text ${id}`,
  title: `Title ${id}`,
  url: `https://example.com/${id}`,
  createdAt: T0,
  sync: 'synced',
  ...overrides,
});

describe('buildZip', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.listNotebooks.mockResolvedValue([book('inbox', 'Inbox')]);
  });

  it('holds <notebook>.md and every image, stored uncompressed', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4, 5, 6, 7, 8]);
    db.listNotes.mockResolvedValue([note('i1', { type: 'image' }), note('t1')]);
    db.getImage.mockResolvedValue(new Blob([png]));
    const zip = new Uint8Array(await (await buildZip('all')).arrayBuffer());
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(['Inbox.md', 'images/i1.png']);
    expect(Array.from(files['images/i1.png']!)).toEqual(Array.from(png));
    expect(strFromU8(files['Inbox.md']!)).toContain('![Screenshot](images/i1.png)');
    // Store-only: the PNG bytes appear verbatim in the archive.
    expect(zip.length).toBeGreaterThan(png.length);
    expect(Buffer.from(zip).includes(Buffer.from(png))).toBe(true);
  });

  it('gives each notebook with notes its own file, with safe unique names', async () => {
    db.listNotebooks.mockResolvedValue([
      book('inbox', 'Inbox'),
      book('a', 'Side/Notes'),
      book('b', 'SideNotes'),
      book('empty', 'Empty'),
    ]);
    db.listNotes.mockResolvedValue([
      note('t1'),
      note('t2', { notebookId: 'a', plain: 'in a' }),
      note('t3', { notebookId: 'b', plain: 'in b' }),
    ]);
    const files = unzipSync(new Uint8Array(await (await buildZip('all')).arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(['Inbox.md', 'SideNotes (2).md', 'SideNotes.md']);
    expect(strFromU8(files['SideNotes.md']!)).toContain('in a');
    expect(strFromU8(files['SideNotes (2).md']!)).toContain('in b');
    expect(strFromU8(files['SideNotes.md']!)).not.toContain('# Inbox');
  });

  it('reads one notebook for a notebook ID', async () => {
    db.listNotesInNotebook.mockResolvedValue([note('t1')]);
    await buildZip('nb1');
    expect(db.listNotesInNotebook).toHaveBeenCalledWith('nb1');
    expect(db.listNotes).not.toHaveBeenCalled();
  });
});

describe('buildDocsUrl', () => {
  const docx = (bytes: number[]) => Buffer.from(bytes).toString('base64');
  const blobs: Blob[] = [];

  beforeEach(() => {
    blobs.length = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return 'blob:x';
    });
  });

  it('gives one Doc as a .docx blob', async () => {
    expect(buildDocsUrl([{ name: 'Inbox.docx', base64: docx([1, 2, 3]) }])).toBe('blob:x');
    expect(blobs[0]?.type).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(Array.from(new Uint8Array(await blobs[0]!.arrayBuffer()))).toEqual([1, 2, 3]);
  });

  it('zips several Docs', async () => {
    buildDocsUrl([
      { name: 'Inbox.docx', base64: docx([1]) },
      { name: 'Work.docx', base64: docx([2]) },
    ]);
    const files = unzipSync(new Uint8Array(await blobs[0]!.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['Inbox.docx', 'Work.docx']);
    expect(Array.from(files['Work.docx']!)).toEqual([2]);
  });
});
