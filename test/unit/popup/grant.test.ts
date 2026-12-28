// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fallbackSwitch } from '../../../src/popup/components/fallbackSwitch.ts';
import { renderGrant } from '../../../src/popup/views/grant.ts';

const close = vi.fn<() => void>();
const postMessage = vi.fn<(message: unknown) => void>();
const request = vi.fn<(permissions: unknown) => Promise<boolean>>();
const remove = vi.fn<(permissions: unknown) => Promise<boolean>>();
let granted: boolean;

beforeEach(() => {
  granted = false;
  request.mockImplementation(() => Promise.resolve(true));
  remove.mockImplementation(() => {
    granted = false;
    return Promise.resolve(true);
  });
  vi.stubGlobal('chrome', {
    runtime: { connect: () => ({ postMessage }) },
    permissions: { request, remove, contains: () => Promise.resolve(granted) },
  });
  window.close = close;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  document.body.replaceChildren();
});

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!found) throw new Error(`No button ${label}`);
  return found;
}

describe('renderGrant', () => {
  it('Allow posts requesting before it asks Chrome, then closes the popup', async () => {
    renderGrant(document.body);
    button('Allow').click();
    expect(postMessage).toHaveBeenCalledWith({ type: 'requesting' });
    expect(request).toHaveBeenCalledWith({ permissions: ['clipboardRead'] });
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('reports a denial when the prompt resolves false', async () => {
    request.mockResolvedValue(false);
    renderGrant(document.body);
    button('Allow').click();
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith({ type: 'denied' }));
  });

  it('Not now posts denied and closes without asking Chrome', () => {
    renderGrant(document.body);
    button('Not now').click();
    expect(postMessage).toHaveBeenCalledWith({ type: 'denied' });
    expect(request).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it('reports denial and closes when the request throws', async () => {
    request.mockRejectedValue(new Error('not a gesture'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderGrant(document.body);
    button('Allow').click();
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
    expect(postMessage).toHaveBeenCalledWith({ type: 'denied' });
  });
});

describe('fallbackSwitch', () => {
  it('shows the permission Chrome holds', async () => {
    granted = true;
    const input = fallbackSwitch().querySelector('input');
    await vi.waitFor(() => expect(input?.checked).toBe(true));
  });

  it('asks for the permission when turned on', () => {
    const input = fallbackSwitch().querySelector('input');
    if (!input) throw new Error('no switch');
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    expect(request).toHaveBeenCalledWith({ permissions: ['clipboardRead'] });
  });

  it('removes the permission when turned off', async () => {
    granted = true;
    const input = fallbackSwitch().querySelector('input');
    if (!input) throw new Error('no switch');
    await vi.waitFor(() => expect(input.checked).toBe(true));
    input.checked = false;
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith({ permissions: ['clipboardRead'] }));
  });

  it('snaps back to what Chrome holds when the user declines the prompt', async () => {
    request.mockResolvedValue(false);
    const input = fallbackSwitch().querySelector('input');
    if (!input) throw new Error('no switch');
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(input.checked).toBe(false));
  });
});
