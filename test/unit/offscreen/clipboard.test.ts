import { describe, expect, it, vi } from 'vitest';
import { readClipboard, writeClipboard } from '../../../src/offscreen/clipboard.ts';

type FakeArea = { value: string; focus: () => void; select: () => void; remove: () => void };

function fakeDoc(execCommand: (command: string, area: FakeArea) => boolean) {
  const listeners = new Map<string, (event: unknown) => void>();
  const area: FakeArea = { value: '', focus: vi.fn(), select: vi.fn(), remove: vi.fn() };
  const doc = {
    createElement: () => area,
    body: { append: vi.fn() },
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    execCommand: (command: string) => {
      const ok = execCommand(command, area);
      if (command === 'copy') listeners.get('copy')?.(copyEvent);
      return ok;
    },
  };
  const copyEvent = { clipboardData: { setData: vi.fn() }, preventDefault: vi.fn() };
  return { doc: doc as unknown as Document, area, listeners, copyEvent };
}

describe('readClipboard', () => {
  it('returns the pasted text and removes the textarea', () => {
    const { doc, area } = fakeDoc((_c, a) => ((a.value = 'hello'), true));
    expect(readClipboard(doc)).toBe('hello');
    expect(area.remove).toHaveBeenCalled();
  });

  it('throws clipboard-denied when paste is refused', () => {
    const { doc, area } = fakeDoc(() => false);
    expect(() => readClipboard(doc)).toThrow('clipboard-denied');
    expect(area.remove).toHaveBeenCalled();
  });
});

describe('writeClipboard', () => {
  it.each(['text', ''])('writes %j through the copy event and unhooks it', (text) => {
    const { doc, listeners, copyEvent } = fakeDoc(() => true);
    writeClipboard(doc, text);
    expect(copyEvent.clipboardData.setData).toHaveBeenCalledWith('text/plain', text);
    expect(copyEvent.preventDefault).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it('throws clipboard-denied when copy is refused', () => {
    const { doc, listeners } = fakeDoc(() => false);
    expect(() => writeClipboard(doc, 'x')).toThrow('clipboard-denied');
    expect(listeners.size).toBe(0);
  });
});
