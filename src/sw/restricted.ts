// Pages Chrome never lets an extension script (§6.1 step 2). PDFs are not here: decide() handles them.
const RESTRICTED_SCHEMES: readonly string[] = [
  'chrome:',
  'chrome-extension:',
  'edge:',
  'about:',
  'view-source:',
  'chrome-untrusted:',
  'devtools:',
  'chrome-search:',
];
const WEB_STORE_HOST = 'chromewebstore.google.com';
const OLD_WEB_STORE_HOST = 'chrome.google.com';
const OLD_WEB_STORE_PATH = /^\/webstore(\/|$)/;

/**
 * True when the add-on can't reach `url` (Key rules: pages the add-on can't reach).
 * `fileAccess` is the user's "Allow access to file URLs" setting. An unparsable URL is not
 * restricted: the probe runs and an injection failure gives the "!" badge.
 */
export function restricted(url: string, fileAccess: boolean): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, pathname } = new URL(url);
  if (RESTRICTED_SCHEMES.includes(protocol)) return true;
  if (protocol === 'file:') return !fileAccess;
  if (hostname === WEB_STORE_HOST) return true;
  return hostname === OLD_WEB_STORE_HOST && OLD_WEB_STORE_PATH.test(pathname);
}
