import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { switcher, type SwitcherChoice } from '../../../src/page/switcher.ts';
import { toast } from '../../../src/page/ui.ts';
import { text } from '../../../src/shared/copy.ts';

const services = vi.hoisted(() => ({
  saveSelection: vi.fn(),
  saveFromMenu: vi.fn(),
  takeScreenshot: vi.fn(),
  kick: vi.fn(),
  setActive: vi.fn(),
  createNotebook: vi.fn(),
  flashBadge: vi.fn(),
  getNotebook: vi.fn(),
  listNotebooks: vi.fn(),
  setIntent: vi.fn(),
  removeIntent: vi.fn(),
  getActive: vi.fn(),
}));
vi.mock('../../../src/sw/notebooks.ts', () => ({
  setActive: services.setActive,
  createNotebook: services.createNotebook,
}));
vi.mock('../../../src/sw/badge.ts', () => ({ flashBadge: services.flashBadge }));
vi.mock('../../../src/shared/db.ts', () => ({
  getNotebook: services.getNotebook,
  listNotebooks: services.listNotebooks,
}));
vi.mock('../../../src/shared/storage.ts', () => ({
  local: { activeNotebookId: { get: services.getActive } },
  session: { popupIntent: { set: services.setIntent, remove: services.removeIntent } },
}));
vi.mock('../../../src/sw/save.ts', () => ({
  saveSelection: services.saveSelection,
  saveFromMenu: services.saveFromMenu,
}));
vi.mock('../../../src/sw/screenshot.ts', () => ({ takeScreenshot: services.takeScreenshot }));
vi.mock('../../../src/sw/sync/runner.ts', () => ({ kick: services.kick }));

const { onAlarm, onCommand, onMenuClicked, toastNowSaving } =
  await import('../../../src/sw/commands.ts');

const TAB = { id: 7, url: 'https://example.com/' } as chrome.tabs.Tab;
const menuClick = (menuItemId: string): chrome.contextMenus.OnClickData => ({
  menuItemId,
  editable: false,
  pageUrl: TAB.url,
});

const REACT = { id: 'react', name: 'React', nameKey: 'react', createdAt: 1, lastUsedAt: 5 };
const INBOX = { id: 'inbox', name: 'Inbox', nameKey: 'inbox', createdAt: 1, lastUsedAt: 9 };

let popupOpen: boolean;
let openPopupFails: boolean;
let pageAllowsScripts: boolean;
let choice: SwitcherChoice;
let chromeStub: {
  runtime: {
    getContexts: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    getPlatformInfo: ReturnType<typeof vi.fn>;
  };
  action: { openPopup: ReturnType<typeof vi.fn>; setBadgeText: ReturnType<typeof vi.fn> };
  tabs: { query: ReturnType<typeof vi.fn> };
  scripting: { executeScript: ReturnType<typeof vi.fn> };
  extension: { isAllowedFileSchemeAccess: ReturnType<typeof vi.fn> };
};

beforeEach(() => {
  for (const service of Object.values(services)) {
    service.mockReset();
    service.mockResolvedValue(undefined);
  }
  popupOpen = false;
  openPopupFails = false;
  pageAllowsScripts = true;
  choice = null;
  services.listNotebooks.mockResolvedValue([REACT, INBOX]);
  services.getNotebook.mockImplementation((id: string) =>
    Promise.resolve([REACT, INBOX].find((notebook) => notebook.id === id)),
  );
  services.getActive.mockResolvedValue('inbox');
  services.createNotebook.mockResolvedValue({ notebookId: 'new' });
  chromeStub = {
    runtime: {
      getContexts: vi.fn(() => Promise.resolve(popupOpen ? [{}] : [])),
      sendMessage: vi.fn(() => Promise.resolve()),
      getPlatformInfo: vi.fn(() => Promise.resolve({ os: 'linux' })),
    },
    action: {
      openPopup: vi.fn(() =>
        openPopupFails ? Promise.reject(new Error('no popup')) : Promise.resolve(),
      ),
      setBadgeText: vi.fn(() => Promise.resolve()),
    },
    tabs: { query: vi.fn(() => Promise.resolve([{ id: 3 }])) },
    extension: { isAllowedFileSchemeAccess: vi.fn(() => Promise.resolve(false)) },
    scripting: {
      executeScript: vi.fn(({ func }: { func: unknown }) => {
        if (!pageAllowsScripts) return Promise.reject(new Error('cannot script'));
        return Promise.resolve([{ result: func === switcher ? choice : undefined }]);
      }),
    },
  };
  vi.stubGlobal('chrome', chromeStub);
});

function injected(func: unknown): unknown[][] {
  return chromeStub.scripting.executeScript.mock.calls
    .map(([details]) => details as { func: unknown; args: unknown[] })
    .filter((details) => details.func === func)
    .map((details) => details.args);
}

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

  it('routes a "Save to ▸ <notebook>" item to saveFromMenu with that notebook', async () => {
    const info = menuClick('save-to:react');
    await onMenuClicked(info, TAB);
    expect(services.saveFromMenu).toHaveBeenCalledExactlyOnceWith(info, TAB, 'react');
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

describe('switch-notebook', () => {
  it('asks an already open popup to show the switcher', async () => {
    popupOpen = true;
    await onCommand('switch-notebook', TAB);
    expect(chromeStub.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({ show: 'switcher' });
    expect(chromeStub.action.openPopup).not.toHaveBeenCalled();
  });

  it('sets the intent and opens the popup otherwise, with no tab needed', async () => {
    await onCommand('switch-notebook', undefined);
    expect(services.setIntent).toHaveBeenCalledExactlyOnceWith({
      view: 'switcher',
      at: expect.any(Number) as number,
    });
    expect(chromeStub.action.openPopup).toHaveBeenCalledOnce();
    expect(chromeStub.scripting.executeScript).not.toHaveBeenCalled();
  });

  describe('when openPopup is refused (R-2)', () => {
    beforeEach(() => {
      openPopupFails = true;
    });

    it('clears the intent and draws the in-page switcher, most recent notebook first', async () => {
      await onCommand('switch-notebook', TAB);
      expect(services.removeIntent).toHaveBeenCalledOnce();
      const [args] = injected(switcher);
      expect(args).toEqual([
        [
          { id: 'inbox', name: 'Inbox' },
          { id: 'react', name: 'React' },
        ],
        'inbox',
        { search: 'Search notebooks', createBefore: 'Create "', createAfter: '"' },
        240_000,
      ]);
    });

    it('makes a picked notebook active and toasts "Now saving to"', async () => {
      choice = { pick: 'react' };
      await onCommand('switch-notebook', TAB);
      expect(services.setActive).toHaveBeenCalledExactlyOnceWith('react');
      expect(injected(toast)).toEqual([['Now saving to React']]);
    });

    it('creates a typed notebook as the active one', async () => {
      choice = { create: 'Rust' };
      services.getNotebook.mockResolvedValue({ ...REACT, id: 'new', name: 'Rust' });
      await onCommand('switch-notebook', TAB);
      expect(services.createNotebook).toHaveBeenCalledExactlyOnceWith('Rust', true);
      expect(injected(toast)).toEqual([['Now saving to Rust']]);
    });

    it('does nothing when the user dismisses it', async () => {
      await onCommand('switch-notebook', TAB);
      expect(services.setActive).not.toHaveBeenCalled();
      expect(injected(toast)).toEqual([]);
    });

    it('shows the error text when creating fails', async () => {
      choice = { create: 'Rust' };
      const { AppError } = await import('../../../src/shared/errors.ts');
      services.createNotebook.mockRejectedValue(new AppError('name-taken'));
      await onCommand('switch-notebook', TAB);
      expect(injected(toast)).toEqual([['A notebook with this name already exists']]);
    });

    it('puts a "!" badge on a page Chrome never lets us script', async () => {
      pageAllowsScripts = false;
      await onCommand('switch-notebook', { id: 7, url: 'chrome://extensions/' } as chrome.tabs.Tab);
      expect(services.flashBadge).toHaveBeenCalledExactlyOnceWith('!', 7, text.clickIconToSwitch);
    });

    it('puts a "!" badge when the page address is unknown and scripting fails', async () => {
      pageAllowsScripts = false;
      await onCommand('switch-notebook', { id: 7 } as chrome.tabs.Tab);
      expect(services.flashBadge).toHaveBeenCalledExactlyOnceWith('!', 7, text.clickIconToSwitch);
    });

    it('treats a rejection on a reachable page as dismissed, with no toast or badge', async () => {
      pageAllowsScripts = false;
      await onCommand('switch-notebook', TAB);
      expect(services.flashBadge).not.toHaveBeenCalled();
      expect(services.setActive).not.toHaveBeenCalled();
    });

    describe('while the in-page switcher waits', () => {
      let answer: (value: SwitcherChoice) => void;

      beforeEach(() => {
        vi.useFakeTimers();
        chromeStub.scripting.executeScript = vi.fn(({ func }: { func: unknown }) =>
          func === switcher
            ? new Promise((resolve) => {
                answer = (result) => resolve([{ result }]);
              })
            : Promise.resolve([{}]),
        );
      });
      afterEach(() => vi.useRealTimers());

      it('pings the service worker every 20 s, and stops once the user answers', async () => {
        const done = onCommand('switch-notebook', TAB);
        await vi.advanceTimersByTimeAsync(0);
        expect(chromeStub.runtime.getPlatformInfo).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(chromeStub.runtime.getPlatformInfo).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(40_000);
        expect(chromeStub.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
        answer(null);
        await done;
        await vi.advanceTimersByTimeAsync(120_000);
        expect(chromeStub.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
      });

      it('stops pinging when the injection fails', async () => {
        chromeStub.scripting.executeScript.mockRejectedValue(new Error('navigated'));
        await onCommand('switch-notebook', TAB);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(chromeStub.runtime.getPlatformInfo).not.toHaveBeenCalled();
      });

      it('survives a failed ping', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        chromeStub.runtime.getPlatformInfo.mockRejectedValue(new Error('gone'));
        const done = onCommand('switch-notebook', TAB);
        await vi.advanceTimersByTimeAsync(20_000);
        answer(null);
        await expect(done).resolves.toBeUndefined();
      });
    });

    it('sets the global "!" badge when there is no tab', async () => {
      await onCommand('switch-notebook', undefined);
      expect(chromeStub.action.setBadgeText).toHaveBeenCalledExactlyOnceWith({ text: '!' });
    });
  });
});

describe('toastNowSaving', () => {
  it('toasts in the tab that had focus', async () => {
    await toastNowSaving('react');
    expect(chromeStub.tabs.query).toHaveBeenCalledExactlyOnceWith({
      active: true,
      lastFocusedWindow: true,
    });
    expect(injected(toast)).toEqual([['Now saving to React']]);
  });

  it('shows the "✓" badge where a toast cannot show', async () => {
    pageAllowsScripts = false;
    await toastNowSaving('react', 4);
    expect(services.flashBadge).toHaveBeenCalledExactlyOnceWith('✓', 4);
  });

  it('does nothing for an unknown notebook', async () => {
    await toastNowSaving('gone');
    expect(chromeStub.scripting.executeScript).not.toHaveBeenCalled();
  });
});
