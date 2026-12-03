export function setupConsultationResize(handle: HTMLElement) {
  const root = document.documentElement;
  const panel = handle.closest("dialog")!;
  const mobile = window.matchMedia("(max-width: 680px)");
  const storageKey = "polarbird-consultation-width";
  let preferredRatio: number | undefined;
  let drag: { pointerId: number; startX: number; startWidth: number } | undefined;

  try {
    const stored = Number(sessionStorage.getItem(storageKey));
    if (stored > 0 && stored < 1) preferredRatio = stored;
  } catch { /* The panel can be resized without storage. */ }

  function limits() {
    const viewport = root.clientWidth;
    const rem = Number.parseFloat(getComputedStyle(root).fontSize);
    const article = Math.min(viewport / 2, 37.5 * rem);
    const max = Math.floor(Math.min(viewport * 0.65, viewport - article));
    const min = Math.min(Math.round(20 * rem), max);
    return { viewport, min, max };
  }

  function update(target?: number) {
    const { viewport, min, max } = limits();
    const desired = target ?? (preferredRatio ?? 1 / 3) * viewport;
    const width = Math.round(Math.max(min, Math.min(max, desired)));
    root.style.setProperty("--chat-width", `${width}px`);
    handle.setAttribute("aria-valuemin", String(min));
    handle.setAttribute("aria-valuemax", String(max));
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuetext", `${width} px`);
    return width;
  }

  function remember(width: number) {
    preferredRatio = width / root.clientWidth;
    try { sessionStorage.setItem(storageKey, String(preferredRatio)); }
    catch { /* The current document retains the chosen width. */ }
  }

  function finish(keep: boolean) {
    if (!drag) return;
    const { pointerId } = drag;
    drag = undefined;
    delete handle.dataset.dragging;
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    if (keep) remember(Math.round(panel.getBoundingClientRect().width));
    else update();
  }

  handle.addEventListener("pointerdown", (event) => {
    if (mobile.matches || !event.isPrimary || event.button !== 0 || drag) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, startWidth: panel.getBoundingClientRect().width };
    handle.dataset.dragging = "";
  });
  handle.addEventListener("pointermove", (event) => {
    if (drag?.pointerId === event.pointerId) update(drag.startWidth + drag.startX - event.clientX);
  });
  handle.addEventListener("pointerup", (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    update(drag.startWidth + drag.startX - event.clientX);
    finish(true);
  });
  for (const action of ["pointercancel", "lostpointercapture"] as const) {
    handle.addEventListener(action, (event) => {
      if (drag?.pointerId === event.pointerId) finish(false);
    });
  }
  handle.addEventListener("keydown", (event) => {
    if (drag) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
      return;
    }
    const { min, max, viewport } = limits();
    const step = viewport * 0.035;
    const width = panel.getBoundingClientRect().width;
    const sizes: Record<string, number> = { ArrowLeft: width + step, ArrowRight: width - step, Home: min, End: max };
    if (!Object.hasOwn(sizes, event.key)) return;
    event.preventDefault();
    remember(update(sizes[event.key]));
  });
  window.addEventListener("resize", () => { finish(false); update(); });
  window.addEventListener("blur", () => finish(false));
  panel.addEventListener("close", () => finish(false));
  update();
}
