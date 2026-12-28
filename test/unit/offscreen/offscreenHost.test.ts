import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clipboardRead, clipboardWrite, ensureOffscreen } from '../../../src/sw/offscreenHost.ts';

const getContexts = vi.fn();
const createDocument = vi.fn();
const sendMessage = vi.fn();

beforeEach(() => {
  getContexts.mockResolvedValue([]);
  createDocument.mockResolvedValue(undefined);
  vi.stubGlobal('chrome', {
    runtime: { getContexts, sendMessage },
    offscreen: { createDocument, Reason: { CLIPBOARD: 'CLIPBOARD', BLOBS: 'BLOBS' } },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('ensureOffscreen', () => {
  it('creates one document for concurrent callers', async () => {
    await Promise.all([ensureOffscreen(), ensureOffscreen()]);
    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'offscreen.html', reasons: ['CLIPBOARD', 'BLOBS'] }),
    );
  });

  it('does not create a second document when one is open', async () => {
    getContexts.mockResolvedValue([{}]);
    await ensureOffscreen();
    expect(createDocument).not.toHaveBeenCalled();
  });

  it('treats a single-document race as success', async () => {
    createDocument.mockRejectedValueOnce(
      new Error('Only a single offscreen document may be created.'),
    );
    await expect(ensureOffscreen()).resolves.toBeUndefined();
  });

  it('can retry after a failed creation', async () => {
    createDocument.mockRejectedValueOnce(new Error('boom'));
    await expect(ensureOffscreen()).rejects.toThrow('boom');
    await ensureOffscreen();
    expect(createDocument).toHaveBeenCalledTimes(2);
  });
});

describe('clipboard requests', () => {
  it('reads through the offscreen document', async () => {
    sendMessage.mockResolvedValue({ ok: true, text: 'hi' });
    await expect(clipboardRead()).resolves.toBe('hi');
    expect(sendMessage).toHaveBeenCalledWith({ target: 'offscreen', type: 'clipboardRead' });
  });

  it('writes an empty string', async () => {
    sendMessage.mockResolvedValue({ ok: true, text: '' });
    await clipboardWrite('');
    expect(sendMessage).toHaveBeenCalledWith({
      target: 'offscreen',
      type: 'clipboardWrite',
      text: '',
    });
  });

  it('turns an error reply into an AppError', async () => {
    sendMessage.mockResolvedValue({ ok: false, code: 'clipboard-denied' });
    await expect(clipboardRead()).rejects.toThrow('clipboard-denied');
  });

  it('retries once when delivery fails', async () => {
    sendMessage
      .mockRejectedValueOnce(new Error('closed'))
      .mockResolvedValueOnce({ ok: true, text: 'x' });
    await expect(clipboardRead()).resolves.toBe('x');
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('throws internal when the retry fails too', async () => {
    sendMessage.mockRejectedValue(new Error('closed'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(clipboardRead()).rejects.toThrow('internal');
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('retries once when the port closes without a reply', async () => {
    sendMessage.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ok: true, text: 'y' });
    await expect(clipboardRead()).resolves.toBe('y');
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('throws internal when there is no reply twice', async () => {
    sendMessage.mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(clipboardRead()).rejects.toThrow('internal');
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });
});
