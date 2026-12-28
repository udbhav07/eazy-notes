type ToastState = {
  host: HTMLElement;
  status: HTMLElement;
  lines: string[];
  timers: number[];
};

declare global {
  // Lives in the extension's isolated world, so later injections find the toast; the page can't see it.
  var eazyNotesToast: ToastState | undefined;
}

/**
 * Shows the black save toast bottom right (PRD M-22, Architecture §13 Page safety).
 * Injected with executeScript({ func: toast, args }), so it must stay self-contained:
 * no imports and no references outside its own body.
 */
export function toast(text: string, secondLine?: string): void {
  const VISIBLE_MS = 2000;
  const FADE_MS = 200;
  const HOST_TAG = 'eazy-notes-toast';
  const STYLES = `
    :host {
      all: initial !important;
      position: fixed !important;
      right: 16px !important;
      bottom: 16px !important;
      z-index: 2147483647 !important;
      pointer-events: none !important;
      display: block !important;
    }
    .toast {
      max-width: 360px;
      padding: 10px 14px;
      border-radius: 8px;
      background: #000;
      color: #fff;
      font: 14px/1.4 system-ui, sans-serif;
      overflow-wrap: anywhere;
      box-shadow: 0 2px 8px rgb(0 0 0 / 30%);
      opacity: 1;
      transition: opacity ${FADE_MS}ms ease-out;
    }
    .toast:empty { display: none; }
    .toast.fading { opacity: 0; }
    @media (prefers-reduced-motion: reduce) { .toast { transition: none; } }
  `;

  const fill = (state: ToastState) => {
    state.status.replaceChildren(
      ...state.lines.map((line) => {
        const div = document.createElement('div');
        div.textContent = line;
        return div;
      }),
    );
  };

  const create = (): ToastState => {
    const host = document.createElement(HOST_TAG);
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];
    const status = document.createElement('div');
    status.className = 'toast';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    root.append(status);
    document.documentElement.append(host);
    return { host, status, lines: [], timers: [] };
  };

  const remove = (state: ToastState) => {
    state.timers.forEach((id) => clearTimeout(id));
    state.host.remove();
    if (globalThis.eazyNotesToast === state) globalThis.eazyNotesToast = undefined;
  };

  const current = globalThis.eazyNotesToast;
  const reusable = current?.host.isConnected === true;
  if (current && !reusable) remove(current);
  const state = reusable ? current : create();
  globalThis.eazyNotesToast = state;

  state.lines = secondLine ? [text, secondLine] : [text];
  state.timers.forEach((id) => clearTimeout(id));
  state.status.classList.remove('fading');
  // A live region announces text added after it exists, so a new host is filled on the next frame.
  requestAnimationFrame(() => fill(state));
  state.timers = [
    window.setTimeout(() => state.status.classList.add('fading'), VISIBLE_MS),
    window.setTimeout(() => remove(state), VISIBLE_MS + FADE_MS),
  ];
}
