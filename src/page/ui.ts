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
export function toast(text: string, secondLine?: string, visibleMs = 4000): void {
  const VISIBLE_MS = visibleMs;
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

/** What the screenshot layer returns: the dragged rectangle in CSS px and the viewport width (M-12). */
export type OverlayResult = {
  rect: { x: number; y: number; width: number; height: number };
  innerWidth: number;
};

/**
 * Dims the page and lets the user drag a rectangle (PRD M-11, M-13, Architecture §6.3 Screenshot).
 * Resolves `null` on Esc or a drag under 5×5 CSS px. Removes itself and waits two animation
 * frames before resolving, so the capture never contains the layer. Injected with
 * executeScript({ func: overlay }), so it must stay self-contained.
 */
export function overlay(): Promise<OverlayResult | null> {
  const MIN_SIDE_PX = 5;
  const HOST_TAG = 'eazy-notes-overlay';
  const STYLES = `
    :host { all: initial !important; position: fixed !important; inset: 0 !important;
      z-index: 2147483647 !important; display: block !important; }
    .layer { position: fixed; inset: 0; background: rgb(0 0 0 / 40%); cursor: crosshair;
      touch-action: none; user-select: none; }
    .box { position: fixed; border: 1px solid #fff; outline: 1px solid #000; display: none; }
  `;
  const BLOCKED_EVENTS = ['wheel', 'touchmove', 'keydown', 'keyup', 'keypress'];

  // A second layer would dim the first one's capture.
  if (document.querySelector(HOST_TAG)) return Promise.resolve(null);

  // A visible toast would end up in the picture.
  const removeToast = () => {
    const toast = globalThis.eazyNotesToast;
    if (!toast) return;
    toast.timers.forEach((id) => clearTimeout(id));
    toast.host.remove();
    globalThis.eazyNotesToast = undefined;
  };
  removeToast();

  return new Promise((resolve) => {
    const previous = document.activeElement;
    // Focusing the layer clears a text selection in the page; put it back when closing.
    const selection = getSelection();
    const ranges = Array.from({ length: selection?.rangeCount ?? 0 }, (_, i) =>
      selection?.getRangeAt(i).cloneRange(),
    );
    const host = document.createElement(HOST_TAG);
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];
    const layer = document.createElement('div');
    layer.className = 'layer';
    // Focus here so Esc works even when the page's focus was inside an iframe.
    layer.tabIndex = -1;
    const box = document.createElement('div');
    box.className = 'box';
    root.append(layer, box);

    let start: { x: number; y: number } | undefined;
    let rect = { x: 0, y: 0, width: 0, height: 0 };

    const block = (event: Event) => {
      // The page removed the layer itself: stop blocking so it isn't left dead.
      if (!host.isConnected) {
        finish(null);
        return;
      }
      if (event instanceof KeyboardEvent && event.key === 'Escape') {
        finish(null);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const finish = (result: OverlayResult | null) => {
      BLOCKED_EVENTS.forEach((type) => window.removeEventListener(type, block, { capture: true }));
      host.remove();
      removeToast();
      selection?.removeAllRanges();
      ranges.forEach((range) => range && selection?.addRange(range));
      // HTMLElement and SVGElement both have focus(); a bare Element does not.
      (previous as Partial<HTMLElement> | null)?.focus?.({ preventScroll: true });
      // Two frames so the browser has painted the page without the layer.
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(result)));
    };

    const draw = (event: PointerEvent) => {
      if (!start) return;
      rect = {
        x: Math.min(start.x, event.clientX),
        y: Math.min(start.y, event.clientY),
        width: Math.abs(event.clientX - start.x),
        height: Math.abs(event.clientY - start.y),
      };
      box.style.cssText = `display:block;left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px`;
    };

    layer.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      layer.setPointerCapture(event.pointerId);
      start = { x: event.clientX, y: event.clientY };
      draw(event);
    });
    layer.addEventListener('pointermove', draw);
    layer.addEventListener('pointercancel', () => finish(null));
    layer.addEventListener('pointerup', (event) => {
      if (!start) return;
      draw(event);
      const tooSmall = rect.width < MIN_SIDE_PX || rect.height < MIN_SIDE_PX;
      finish(tooSmall ? null : { rect, innerWidth: window.innerWidth });
    });
    layer.addEventListener('contextmenu', (event) => event.preventDefault());
    // Wheel and touch listeners are passive by default, which would let the page scroll.
    BLOCKED_EVENTS.forEach((type) =>
      window.addEventListener(type, block, { capture: true, passive: false }),
    );
    document.documentElement.append(host);
    layer.focus({ preventScroll: true });
  });
}
