// Stubs with final signatures; T-6.2 and T-6.3 implement them.

/** Handles the popup's `grant` port during the clipboard permission hand-off (§8.3). */
export const onGrantPort: (port: chrome.runtime.Port) => void = () => {};

/** Finishes a pending fallback save once `clipboardRead` is granted (§8.3 step 3). */
export const onPermissionsAdded: (
  permissions: chrome.permissions.Permissions,
) => Promise<void> = () => Promise.resolve();
