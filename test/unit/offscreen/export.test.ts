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

const { buildMarkdown, buildZip, escapeMarkdown, keepWebLinks } =
  await import('../../../src/offscreen/export.ts');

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

describe('escapeMarkdown', () => {
  it('escapes Markdown characters and keeps line breaks', () => {
    expect(escapeMarkdown('a*b_c [x](y)\nnext # 1.')).toBe(
      'a\\*b\\_c \\[x\\]\\(y\\)  \nnext \\# 1\\.',
    );
  });
});

describe('keepWebLinks', () => {
  it.each([
    ['[a](https://x.com/p)', '[a](https://x.com/p)'],
    ['[a](http://x.com)', '[a](http://x.com)'],
    ['![i](https://x.com/i.png)', '![i](https://x.com/i.png)'],
    ['[a](javascript:alert(1))', 'a)'],
    ['[a](data:text/html,hi)', 'a'],
    ['[a](chrome://settings)', 'a'],
    ['[a](../up)', 'a'],
    ['[a](<javascript:x>)', 'a'],
    ['[a]( javascript:x "title")', 'a'],
    ['![i](file:///etc/passwd)', 'i'],
    ['[a [b]](javascript:x)', 'a [b]'],
    ['<javascript:alert(1)>', 'javascript:alert(1)'],
    ['<https://x.com>', '<https://x.com>'],
    ['[r]: javascript:alert(1)', ''],
    ['text\n   [r]: <data:text/html,x> "t"\nmore', 'text\n\nmore'],
    ['[r]: https://x.com', '[r]: https://x.com'],
    ['\\[x\\](javascript:y)', '\\[x\\](javascript:y)'],
    ['[a\\]b](javascript:x)', 'a\\]b'],
    ['[a [b [c]]](javascript:x)', '[a [b [c]]]\\(javascript:x)'],
    ['[o [m [i](https://y)]](javascript:x)', '[o [m [i](https://y)]]\\(javascript:x)'],
    ['<a href="javascript:x">t</a>', '&lt;a href="javascript:x">t</a>'],
    ['<a href="https://x.com">t</a>', '<a href="https://x.com">t</a>'],
    ['\\\\[a](javascript:x)', '\\\\a'],
  ])('%s', (input, expected) => {
    expect(keepWebLinks(input)).toBe(expected);
  });
});

describe('buildMarkdown', () => {
  it('groups by notebook, then page, in time order, and skips empty notebooks', () => {
    const md = buildMarkdown(
      [book('inbox', 'Inbox'), book('b', 'Empty'), book('c', 'Read')],
      [
        note('2', { createdAt: T0 + 2, url: 'https://a.com/', title: 'A' }),
        note('1', { createdAt: T0 + 1, url: 'https://b.com/', title: 'B' }),
        note('3', { createdAt: T0 + 3, url: 'https://b.com/', title: 'B' }),
        note('4', { notebookId: 'c' }),
      ],
      new Set(),
    );
    expect(md.indexOf('# Inbox')).toBeLessThan(md.indexOf('# Read'));
    expect(md).not.toContain('Empty');
    expect(md.indexOf('## B')).toBeLessThan(md.indexOf('## A'));
    expect(md.indexOf('text 1')).toBeLessThan(md.indexOf('text 3'));
    expect(md).toContain('<https://b.com/>  \n2026-01-15');
  });

  it('uses stored markdown as-is and escapes plain text otherwise', () => {
    const md = buildMarkdown(
      [book('inbox', 'Inbox')],
      [
        note('1', { plain: 'x', markdown: '**bold** [l](https://e.com)' }),
        note('2', { plain: '*p*' }),
      ],
      new Set(),
    );
    expect(md).toContain('**bold** [l](https://e.com)');
    expect(md).toContain('\\*p\\*');
  });

  it('links an image by relative path only when its file exists, and escapes a non-web address', () => {
    const md = buildMarkdown(
      [book('inbox', 'Inbox')],
      [
        note('i1', { type: 'image', url: 'javascript:x' }),
        note('i2', { type: 'image', url: 'javascript:x' }),
      ],
      new Set(['i1']),
    );
    expect(md).toContain('![Screenshot](images/i1.png)');
    expect(md).not.toContain('i2');
    expect(md).not.toContain('<javascript');
  });
});

describe('buildZip', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.listNotebooks.mockResolvedValue([book('inbox', 'Inbox')]);
  });

  it('holds notes.md and every image, stored uncompressed', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4, 5, 6, 7, 8]);
    db.listNotes.mockResolvedValue([note('i1', { type: 'image' }), note('t1')]);
    db.getImage.mockResolvedValue(new Blob([png]));
    const zip = new Uint8Array(await (await buildZip('all')).arrayBuffer());
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(['images/i1.png', 'notes.md']);
    expect(Array.from(files['images/i1.png']!)).toEqual(Array.from(png));
    expect(strFromU8(files['notes.md']!)).toContain('![Screenshot](images/i1.png)');
    // Store-only: the PNG bytes appear verbatim in the archive.
    expect(zip.length).toBeGreaterThan(png.length);
    expect(Buffer.from(zip).includes(Buffer.from(png))).toBe(true);
  });

  it('reads one notebook for a notebook ID', async () => {
    db.listNotesInNotebook.mockResolvedValue([note('t1')]);
    await buildZip('nb1');
    expect(db.listNotesInNotebook).toHaveBeenCalledWith('nb1');
    expect(db.listNotes).not.toHaveBeenCalled();
  });
});
