import { consultationCopy } from "../lib/consultationCopy";
import { isLang } from "../lib/i18n";
import { setupConsultationVoice } from "./consultationVoice";
import { renderConsultationAnswer } from "./consultationAnswer";

type Message = { role: "user" | "assistant"; content: string };
type QuestionPayload = { question: string; locale: string; pagePath: string; history: Message[] };
const sessionStates = ["ready", "login_required", "verification_required", "limit_reached", "unavailable"] as const;
type SessionState = (typeof sessionStates)[number];
const isSessionState = (value: unknown): value is SessionState =>
  sessionStates.some((state) => state === value);

function setupConsultation() {
  const lang = document.documentElement.lang;
  const panel = document.querySelector<HTMLDialogElement>("#consultation-panel");
  const trigger = document.querySelector<HTMLButtonElement>("[data-consultation-trigger]");
  if (!panel || !trigger || !isLang(lang)) return;
  const copy = consultationCopy[lang];
  const title = panel.querySelector<HTMLElement>("#consultation-title")!;
  const scroll = panel.querySelector<HTMLElement>("[data-scroll]")!;
  const thread = panel.querySelector<HTMLElement>("[data-thread]")!;
  const welcome = panel.querySelector<HTMLElement>("[data-welcome]")!;
  const mascot = panel.querySelector<HTMLElement>("[data-mascot]")!;
  const bird = mascot.querySelector<HTMLElement>("[data-cinnamon-state]");
  const portrait = panel.querySelector<HTMLElement>("[data-portrait]")!;
  const smallMascot = panel.querySelector<HTMLElement>("[data-small-mascot]")!;
  const question = panel.querySelector<HTMLTextAreaElement>("[data-question]")!;
  const form = panel.querySelector<HTMLFormElement>("[data-compose]")!;
  const send = panel.querySelector<HTMLButtonElement>("[data-send]")!;
  const status = panel.querySelector<HTMLElement>("[data-status]")!;
  const login = panel.querySelector<HTMLAnchorElement>("[data-login]")!;
  const logout = panel.querySelector<HTMLButtonElement>("[data-logout]")!;
  const retry = panel.querySelector<HTMLButtonElement>("[data-retry]")!;
  const close = panel.querySelector<HTMLButtonElement>("[data-close]")!;
  const suggestions = panel.querySelectorAll<HTMLButtonElement>("[data-suggestion]");
  const regenerate = document.createElement("button");
  regenerate.type = "button";
  regenerate.className = "consultation-action consultation-regenerate";
  regenerate.dataset.regenerate = "";
  regenerate.textContent = copy.regenerate;
  const mobile = matchMedia("(max-width: 680px)");
  const openKey = "polarbird-consultation-open";
  const loginKey = "polarbird-consultation-login";
  const authChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("polarbird-consultation-auth") : null;
  const endpoint = "/api/consultation";
  const encoder = new TextEncoder();
  let state: SessionState | "checking" | "signed_in_unavailable" = "checking";
  let signedIn = false;
  let voiceAvailable = false;
  let voiceDailyLimit: number | null = null;
  let canReconnect = false;
  let sessionTag: string | null = null;
  let expiryTimer = 0;
  let sessionRequest: AbortController | undefined;
  let pendingSession: Promise<boolean> | undefined;
  let notice = "";
  let busy = false;
  let request: AbortController | undefined;
  let speechTimer = 0;
  let history: Message[] = [];
  let latestReply: { row: HTMLElement; payload: QuestionPayload } | undefined;
  const voice = setupConsultationVoice(panel, {
    getReadyTag: () => panel.open && voiceAvailable && !busy && state === "ready" ? sessionTag : null,
    getDailyLimit: () => voiceDailyLimit,
    getSessionTag: () => sessionTag,
    refreshSession: () => readSession(false, true),
    onChange: sync,
  });

  const header = document.querySelector<HTMLElement>(".site-header")!;
  const root = document.documentElement;
  new ResizeObserver(() => {
    root.style.setProperty("--header-height", `${header.offsetHeight}px`);
    fitViewport();
  }).observe(header);

  function fitViewport() {
    if (!panel!.open) return;
    if (!mobile.matches) {
      const bottom = `${Math.max(0, header.getBoundingClientRect().bottom)}px`;
      if (panel!.style.getPropertyValue("--chat-header-bottom") !== bottom) {
        panel!.style.setProperty("--chat-header-bottom", bottom);
      }
      return;
    }
    const viewport = window.visualViewport;
    if (!viewport) return;
    panel!.style.setProperty("--chat-view-height", `${viewport.height}px`);
    panel!.style.setProperty("--chat-view-top", `${viewport.offsetTop}px`);
  }
  window.addEventListener("scroll", fitViewport, { passive: true });
  window.visualViewport?.addEventListener("resize", fitViewport);
  window.visualViewport?.addEventListener("scroll", fitViewport);

  function setBird(value: "idle" | "thinking" | "speaking") {
    clearTimeout(speechTimer);
    if (bird) bird.dataset.cinnamonState = value;
    if (value === "speaking") speechTimer = window.setTimeout(() => setBird("idle"), 2400);
  }

  function sync() {
    const tooLong = encoder.encode(question.value.trim()).length > 2400;
    const canAsk = !busy && !voice.busy && state === "ready" && !!sessionTag;
    send.disabled = !canAsk || tooLong || !question.value.trim();
    regenerate.disabled = !canAsk;
    for (const button of suggestions) button.disabled = busy || voice.busy;
    question.readOnly = busy || voice.busy;
    question.setAttribute("aria-invalid", String(tooLong));
    login.hidden = state !== "login_required" && state !== "verification_required" && !canReconnect;
    logout.hidden = !signedIn && !canReconnect;
    logout.disabled = busy || state === "checking";
    retry.hidden = canReconnect || !["unavailable", "signed_in_unavailable", "limit_reached"].includes(state);
    const message = notice || (tooLong ? copy.tooLong : state === "ready" ? "" : copy[state]);
    if (status.textContent !== message) status.textContent = message;
    voice.sync();
  }

  function resetConversation() {
    voice.cancel();
    request?.abort();
    request = undefined;
    busy = false;
    history = [];
    latestReply = undefined;
    thread.replaceChildren();
    question.value = "";
    portrait.append(mascot);
    welcome.hidden = false;
    notice = "";
    setBird("idle");
    sync();
  }

  function addMessage(item: Message) {
    if (!welcome.hidden) {
      smallMascot.append(mascot);
      welcome.hidden = true;
    }
    const row = document.createElement("div");
    row.className = `consultation-message consultation-${item.role}`;
    const author = document.createElement("strong");
    author.textContent = copy[item.role];
    const body = document.createElement(item.role === "assistant" ? "div" : "p");
    if (item.role === "assistant") {
      body.className = "consultation-answer";
      renderConsultationAnswer(body, item.content);
    } else {
      body.textContent = item.content;
    }
    row.append(author, body);
    thread.append(row);
    return row;
  }

  function readSession(showChecking = true, fresh = false) {
    if (pendingSession && !fresh) return pendingSession;
    const check = checkSession(showChecking);
    pendingSession = check;
    void check.finally(() => { if (pendingSession === check) pendingSession = undefined; });
    return check;
  }

  async function checkSession(showChecking: boolean) {
    sessionRequest?.abort();
    const controller = new AbortController();
    sessionRequest = controller;
    if (showChecking && !busy) {
      state = "checking";
      notice = "";
      sync();
    }
    try {
      const response = await fetch(`${endpoint}/session?locale=${lang}`, {
        cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)])
      });
      const result = await response.json();
      if (controller.signal.aborted) return false;
      const nextTag = typeof result?.sessionTag === "string" && /^[A-Za-z0-9_-]{43}$/.test(result.sessionTag)
        ? result.sessionTag : null;
      if (!nextTag && result?.state === "unavailable") {
        // A temporary session-store failure supplies no identity to compare.
        state = "unavailable";
        voiceAvailable = false;
        voiceDailyLimit = null;
        return false;
      }
      if (sessionTag && sessionTag !== nextTag) resetConversation();
      sessionTag = nextTag;
      voiceAvailable = result?.voiceAvailable === true;
      voiceDailyLimit = voiceAvailable && Number.isSafeInteger(result.voiceDailyLimit) && result.voiceDailyLimit >= 1
        ? result.voiceDailyLimit : null;
      state = isSessionState(result?.state) && (result.state !== "ready" || nextTag) ? result.state : "unavailable";
      signedIn = result?.signedIn === true || state === "ready" || state === "verification_required";
      canReconnect = state === "unavailable" && result?.canReconnect === true && !!nextTag;
      if (state === "unavailable" && signedIn && nextTag && !canReconnect) state = "signed_in_unavailable";
      clearTimeout(expiryTimer);
      if (nextTag && Number.isSafeInteger(result.sessionExpiresAt)) {
        expiryTimer = window.setTimeout(() => void readSession(false), Math.max(1000, result.sessionExpiresAt * 1000 - Date.now()));
      }
      return true;
    } catch {
      if (controller.signal.aborted) return false;
      state = "unavailable";
      return false;
    } finally {
      if (sessionRequest === controller) sessionRequest = undefined;
      sync();
    }
  }

  function rememberOpen(open: boolean) {
    try {
      if (open) sessionStorage.setItem(openKey, "1");
      else sessionStorage.removeItem(openKey);
    } catch { /* Storage is optional. */ }
  }

  function openPanel(focus = true) {
    if (mobile.matches) panel!.showModal();
    else panel!.show();
    root.dataset.chatOpen = "true";
    trigger!.setAttribute("aria-expanded", "true");
    fitViewport();
    if (focus) title.focus({ preventScroll: true });
    rememberOpen(true);
    void readSession();
  }

  function closePanel() {
    voice.cancel();
    panel!.close();
    delete root.dataset.chatOpen;
    trigger!.setAttribute("aria-expanded", "false");
    rememberOpen(false);
    trigger!.focus({ preventScroll: true });
  }

  login.href = `${endpoint}/login?returnTo=${encodeURIComponent(location.pathname)}`;
  login.addEventListener("click", () => {
    try { sessionStorage.setItem(loginKey, "1"); } catch { /* Focus and the request header also check the session. */ }
  });
  window.addEventListener("focus", () => { if (panel.open) void readSession(false); });
  document.addEventListener("visibilitychange", () => {
    if (panel.open && document.visibilityState === "visible") void readSession(false);
  });
  trigger.hidden = false;
  trigger.addEventListener("click", () => panel.open ? closePanel() : openPanel());
  close.addEventListener("click", closePanel);
  panel.addEventListener("cancel", (event) => { event.preventDefault(); closePanel(); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.isComposing && panel.open) {
      event.preventDefault();
      closePanel();
    }
  });
  mobile.addEventListener("change", () => {
    if (!panel.open) return;
    panel.close();
    if (mobile.matches) panel.showModal();
    else panel.show();
    fitViewport();
  });

  retry.addEventListener("click", () => void readSession());
  suggestions.forEach((button, index) => {
    button.addEventListener("click", () => {
      question.value = copy.suggestions[index];
      question.focus({ preventScroll: true });
      sync();
    });
  });
  question.addEventListener("input", sync);
  let compositionEndedAt = -Infinity;
  question.addEventListener("compositionend", (event) => { compositionEndedAt = event.timeStamp; });
  question.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.timeStamp - compositionEndedAt > 30 && !mobile.matches) {
      event.preventDefault();
      if (!send.disabled) form.requestSubmit();
    }
  });

  function makePayload(content: string): QuestionPayload {
    const previous = history.slice(-6);
    while (previous.some((m) => encoder.encode(m.content).length > (m.role === "assistant" ? 8192 : 2400))) {
      previous.splice(0, 2);
    }
    const payload = { question: content, locale: lang, pagePath: location.pathname, history: previous };
    while (previous.length && encoder.encode(JSON.stringify(payload)).length > 32768) previous.splice(0, 2);
    return payload;
  }

  async function ask(regenerating: boolean) {
    if (!sessionTag || (regenerating ? !latestReply || regenerate.disabled : send.disabled)) return;
    const submissionTag = sessionTag;
    const target = regenerating ? latestReply : undefined;
    const payload = target?.payload ?? makePayload(question.value.trim());
    const current: Message = { role: "user", content: payload.question };
    const userRow = target ? null : addMessage(current);
    busy = true;
    notice = target ? copy.regenerating : copy.thinking;
    if (!target) question.value = "";
    sync();
    setBird("thinking");
    if (!target) scroll.scrollTop = scroll.scrollHeight;
    const controller = new AbortController();
    request = controller;
    try {
      const headers = new Headers({ "Content-Type": "application/json", "X-Consultation-Session": submissionTag });
      if (target) headers.set("X-Consultation-Regeneration", crypto.randomUUID());
      const response = await fetch(`${endpoint}/ask`, {
        method: "POST", headers,
        body: JSON.stringify(payload), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)])
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (result?.state === "session_changed" || result?.state === "login_required" || result?.state === "verification_required") {
        forgetSession();
        state = "checking";
        await readSession(true, true);
        return;
      }
      if (!response.ok || typeof result?.answer !== "string" || !result.answer.trim()) {
        if (isSessionState(result?.state) && result.state !== "ready") state = result.state;
        throw new Error(result?.state === "rate_limited" ? "rate_limited" : "error");
      }
      // The account can change while the provider is answering in another tab.
      let checked = await readSession(false, true);
      while (!checked && pendingSession && !controller.signal.aborted) checked = await pendingSession;
      if (controller.signal.aborted || sessionTag !== submissionTag) return;
      if (!checked) throw new Error("session_check");
      const answer: Message = { role: "assistant", content: result.answer };
      if (target) {
        renderConsultationAnswer(target.row.querySelector<HTMLElement>(".consultation-answer")!, answer.content);
        history[history.length - 1] = answer;
      } else {
        const atEnd = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 40;
        const reply = addMessage(answer);
        history.push(current, answer);
        reply.append(regenerate);
        latestReply = { row: reply, payload };
        if (atEnd) scroll.scrollTop += reply.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 12;
      }
      notice = "";
      setBird("speaking");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (userRow) {
        userRow.remove();
        if (!history.length) resetConversation();
        question.value = current.content;
      }
      notice = state !== "ready" ? "" : error instanceof Error && error.message === "rate_limited" ? copy.rate_limited : copy.error;
      setBird("idle");
    } finally {
      if (request === controller) {
        request = undefined;
        busy = false;
      }
      sync();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void ask(false);
  });
  regenerate.addEventListener("click", () => void ask(true));

  function forgetSession() {
    sessionRequest?.abort();
    clearTimeout(expiryTimer);
    sessionTag = null;
    voiceAvailable = false;
    voiceDailyLimit = null;
    canReconnect = false;
    signedIn = false;
    state = "login_required";
    resetConversation();
  }
  authChannel?.addEventListener("message", (event) => {
    if (event.data === "logout") {
      forgetSession();
    } else if (event.data === "login" && (panel.open || sessionTag)) void readSession(false, true);
  });
  logout.addEventListener("click", async () => {
    if (busy) return;
    voice.cancel();
    busy = true;
    sync();
    try {
      const response = await fetch(`${endpoint}/logout`, { method: "POST", signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error();
      forgetSession();
      authChannel?.postMessage("logout");
      if (panel.open) title.focus({ preventScroll: true });
    } catch {
      notice = copy.logoutError;
    } finally {
      busy = false;
      sync();
    }
  });
  window.addEventListener("pagehide", resetConversation);
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    try {
      const previouslyOpen = sessionStorage.getItem(openKey) === "1";
      if (previouslyOpen && !panel.open) return openPanel(false);
      if (!previouslyOpen && panel.open) return closePanel();
    } catch { /* Keep the document's own state if storage is unavailable. */ }
    if (panel.open) void readSession();
  });
  try {
    if (sessionStorage.getItem(loginKey) === "1") {
      sessionStorage.removeItem(loginKey);
      authChannel?.postMessage("login");
    }
    if (sessionStorage.getItem(openKey) === "1") openPanel(false);
  } catch { /* The reader can still open the panel manually. */ }
}

setupConsultation();
