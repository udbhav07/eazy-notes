import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { text } from '../../src/shared/copy.ts';

const manifest = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../src/manifest.base.json'), 'utf8'),
) as Record<string, unknown>;

// A snapshot of what the extension may do (Architecture §9.4, NFR-3). Changing a permission
// changes the install warnings and the store listing, so this test must fail first.
describe('manifest permissions', () => {
  it('asks for exactly the §9.4 permissions', () => {
    expect(manifest.permissions).toEqual([
      'storage',
      'unlimitedStorage',
      'contextMenus',
      'activeTab',
      'scripting',
      'downloads',
      'identity',
      'alarms',
      'notifications',
      'clipboardWrite',
      'offscreen',
    ]);
  });

  it('asks for clipboardRead only as an optional permission', () => {
    expect(manifest.optional_permissions).toEqual(['clipboardRead']);
  });

  it('has no host permissions and no content scripts', () => {
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
  });

  it('asks Google only for files it creates', () => {
    expect(manifest.oauth2).toEqual({ scopes: ['https://www.googleapis.com/auth/drive.file'] });
  });
});

describe('manifest commands', () => {
  it('has the four shortcuts with their default keys', () => {
    expect(manifest.commands).toEqual({
      'save-selection': {
        suggested_key: { default: 'Ctrl+Shift+X', mac: 'Command+Shift+X' },
        description: 'Save selected text',
      },
      screenshot: {
        suggested_key: { default: 'Ctrl+Shift+S', mac: 'Command+Shift+S' },
        description: 'Take a screenshot',
      },
      'switch-notebook': {
        suggested_key: { default: 'Ctrl+Shift+Y', mac: 'Command+Shift+Y' },
        description: 'Switch notebook',
      },
      _execute_action: { description: 'Open eazy-notes' },
    });
  });

  it('describes each shortcut with the same words as Settings', () => {
    const commands = manifest.commands as Record<string, { description: string }>;
    expect(commands['save-selection']?.description).toBe(text.shortcutSaveSelection);
    expect(commands.screenshot?.description).toBe(text.shortcutScreenshot);
    expect(commands['switch-notebook']?.description).toBe(text.shortcutSwitchNotebook);
    expect(commands._execute_action?.description).toBe(text.shortcutOpenPopup);
  });
});
