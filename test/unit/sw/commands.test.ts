import { beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({
  saveSelection: vi.fn(),
  saveFromMenu: vi.fn(),
  takeScreenshot: vi.fn(),
  kick: vi.fn(),
}));
vi.mock('../../../src/sw/save.ts', () => ({
  saveSelection: services.saveSelection,
  saveFromMenu: services.saveFromMenu,
}));
vi.mock('../../../src/sw/screenshot.ts', () => ({ takeScreenshot: services.takeScreenshot }));
vi.mock('../../../src/sw/sync/runner.ts', () => ({ kick: services.kick }));
vi.mock('../../../src/sw/install.ts', () => ({ SAVE_MENU_ID: 'save-selection' }));

const { onAlarm, onCommand, onMenuClicked } = await import('../../../src/sw/commands.ts');

const TAB = { id: 7, url: 'https://example.com/' } as chrome.tabs.Tab;
const menuClick = (menuItemId: string): chrome.contextMenus.OnClickData => ({
  menuItemId,
  editable: false,
  pageUrl: TAB.url,
});

beforeEach(() => {
  for (const service of Object.values(services)) {
    service.mockReset();
    service.mockResolvedValue(undefined);
  }
});

describe('onCommand', () => {
  it.each([
    ['save-selection', 'saveSelection'],
    ['screenshot', 'takeScreenshot'],
  ] as const)('routes %s with a tab to %s', async (command, service) => {
    await onCommand(command, TAB);
    expect(services[service]).toHaveBeenCalledExactlyOnceWith(TAB);
  });

  it.each(['save-selection', 'screenshot'])(
    'does nothing for %s without a tab',
    async (command) => {
      await expect(onCommand(command, undefined)).resolves.toBeUndefined();
      expect(services.saveSelection).not.toHaveBeenCalled();
      expect(services.takeScreenshot).not.toHaveBeenCalled();
    },
  );

  it('ignores an unknown command', async () => {
    await expect(onCommand('format-disk', TAB)).resolves.toBeUndefined();
    for (const service of Object.values(services)) expect(service).not.toHaveBeenCalled();
  });
});

describe('onMenuClicked', () => {
  it('routes the save menu item to saveFromMenu', async () => {
    const info = menuClick('save-selection');
    await onMenuClicked(info, TAB);
    expect(services.saveFromMenu).toHaveBeenCalledExactlyOnceWith(info, TAB);
  });

  it('ignores another menu item', async () => {
    await onMenuClicked(menuClick('other'), TAB);
    expect(services.saveFromMenu).not.toHaveBeenCalled();
  });

  it('ignores a click with no tab', async () => {
    await onMenuClicked(menuClick('save-selection'), undefined);
    expect(services.saveFromMenu).not.toHaveBeenCalled();
  });
});

describe('onAlarm', () => {
  it('kicks sync on the sync alarm', async () => {
    await onAlarm({ name: 'sync', scheduledTime: 0, persistAcrossSessions: true });
    expect(services.kick).toHaveBeenCalledOnce();
  });

  it('ignores other alarms', async () => {
    await onAlarm({ name: 'sweep', scheduledTime: 0, persistAcrossSessions: true });
    expect(services.kick).not.toHaveBeenCalled();
  });
});
