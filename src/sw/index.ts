import type { DebugInfo, Reply } from '../shared/messages.ts';

const isFromExtensionPage = (sender: chrome.runtime.MessageSender): boolean =>
  sender.id === chrome.runtime.id && (sender.url ?? '').startsWith(chrome.runtime.getURL(''));

const isDebugInfoRequest = (message: unknown): boolean =>
  typeof message === 'object' &&
  message !== null &&
  (message as { type?: unknown }).type === 'getDebugInfo';

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isFromExtensionPage(sender) || !isDebugInfoRequest(message)) return false;
  const reply: Reply<DebugInfo> = {
    ok: true,
    data: { version: chrome.runtime.getManifest().version },
  };
  sendResponse(reply);
  return false;
});
