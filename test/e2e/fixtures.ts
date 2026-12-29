import { test as base, chromium, type BrowserContext } from '@playwright/test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BUILD_PATH = resolve(import.meta.dirname, '../../dist/dev');

type ExtensionFixtures = {
  context: BrowserContext;
  extensionId: string;
  /** Opt-in: headless Chrome can't grant the optional clipboardRead permission, so a spec that needs the fallback loads it as a required one. */
  grantClipboardRead: boolean;
};

export const test = base.extend<ExtensionFixtures>({
  grantClipboardRead: [false, { option: true }],
  context: async ({ grantClipboardRead }, use) => {
    // Chrome for Testing refuses unpacked extensions with oauth2; e2e uses a Google fake, so load a copy without it.
    const extensionPath = await mkdtemp(join(tmpdir(), 'eazy-notes-e2e-'));
    try {
      await cp(BUILD_PATH, extensionPath, { recursive: true });
      const manifestPath = join(extensionPath, 'manifest.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
      delete manifest.oauth2;
      if (grantClipboardRead) {
        manifest.permissions = [...(manifest.permissions as string[]), 'clipboardRead'];
      }
      await writeFile(manifestPath, JSON.stringify(manifest));
      // The "chromium" channel uses new headless mode, which can load extensions.
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
      });
      await use(context);
      await context.close();
    } finally {
      await rm(extensionPath, { recursive: true, force: true });
    }
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(new URL(worker.url()).host);
  },
});

export const expect = test.expect;
