import { consultationCopy } from "../lib/consultationCopy";
import { maxQuestionBytes, maxRequestBytes } from "../lib/consultation-limits.mjs";
import { isLang } from "../lib/i18n";
import { setupConsultationVoice, type AllowanceResetDates } from "./consultationVoice";
import { renderConsultationAnswer } from "./consultationAnswer";

type Message = { role: "user" | "assistant"; content: string };
type QuestionPayload = { question: string; locale: string; pagePath: string; sectionId?: string; history: Message[] };
type AllowanceNotice = { text: string; resetDate?: { label: string; iso: string; at: number } };
const sessionStates = ["ready", "login_required", "verification_required", "limit_reached", "account_limit_reached", "unavailable"] as const;
type SessionState = (typeof sessionStates)[number];
const isSessionState = (value: unknown): value is SessionState =>
  sessionStates.some((state) => state === value);

function setupConsultation() {
  const lang = document.documentElement.lang;
  const panel = document.querySelector<HTMLDialogElement>("#consultation-panel");
  const trigger = document.querySelector<HTMLButtonElement>("[data-consultation-trigger]");
  if (!panel || !trigger || !isLang(lang) || typeof panel.show !== "function" || typeof panel.showModal !== "function") return;
  const readerTrigger = document.querySelector<HTMLButtonElement>("[data-consultation-open]");
  const triggers = readerTrigger ? [trigger, readerTrigger] : [trigger];
  let returnFocus = trigger;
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
  const foot = panel.querySelector<HTMLElement>("[data-foot]")!;
  const status = panel.querySelector<HTMLElement>("[data-status]")!;
  const quotaSpeaker = panel.querySelector<HTMLElement>("[data-quota-speaker]")!;
  const signIn = panel.querySelector<HTMLElement>("[data-signin]")!;
  const signInStatus = panel.querySelector<HTMLElement>("[data-signin-status]")!;
  const signInMessageText = panel.querySelector<HTMLElement>("[data-signin-message]")!;
  const login = panel.querySelector<HTMLAnchorElement>("[data-login]")!;
  const logout = panel.querySelector<HTMLButtonElement>("[data-logout]")!;
  const retry = panel.querySelector<HTMLButtonElement>("[data-retry]")!;
  const close = panel.querySelector<HTMLButtonElement>("[data-close]")!;
  const exampleList = panel.querySelector<HTMLElement>("[data-example-list]")!;
  const suggestions = panel.querySelectorAll<HTMLButtonElement>("[data-suggestion]");
  const regenerate = document.createElement("button");
  regenerate.type = "button";
  regenerate.className = "consultation-action consultation-regenerate";
  regenerate.dataset.regenerate = "";
  regenerate.textContent = copy.regenerate;
  regenerate.setAttribute("aria-describedby", "consultation-data-use");
  const mobile = matchMedia("(max-width: 680px)");
  const openKey = "polarbird-consultation-open";
  const loginKey = "polarbird-consultation-login";
  const authChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("polarbird-consultation-auth") : null;
  const endpoint = "/api/consultation";
  const encoder = new TextEncoder();
  let state: SessionState | "checking" | "signed_in_unavailable" = "checking";
  let signedIn = false;
  let verified = false;
  let voiceAvailable = false;
  let canReconnect = false;
  let sessionTag: string | null = null;
  let sessionExpiresAt: number | undefined;
  let expiryTimer = 0;
  let allowanceTimer = 0;
  let accountResetAt: number | undefined;
  let sharedResetAt: number | undefined;
  let allowanceNotice: AllowanceNotice | undefined;
  let declinedAction: "send" | "regenerate" | undefined;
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
    getSessionTag: () => sessionTag,
    refreshSession: () => readSession(false, true),
    showVoiceAvailability: () => state === "ready",
    showAllowanceFailure,
    onChange: sync,
  });

  const header = document.querySelector<HTMLElement>(".site-header")!;
  const reportHeadings = Array.from(document.querySelectorAll<HTMLElement>(
    ".report-reader #report-body > :is(h2, h3)[id^='heading-']"
  )).filter(heading => /^heading-[\p{Letter}\p{Number}-]+$/u.test(heading.id));
  let readingSection: string | undefined;
  let explicitHeading = reportHeadingForHash(location.hash);
  let readerScrolling = false;
  const panelHead = panel.querySelector<HTMLElement>(".consultation-head")!;
  const root = document.documentElement;
  new ResizeObserver(() => {
    root.style.setProperty("--header-height", `${header.offsetHeight}px`);
    fitViewport();
  }).observe(header);
  const panelResize = new ResizeObserver(fitPanelScroll);
  for (const part of [panel, panelHead, foot]) panelResize.observe(part);

  function chatScroller() {
    return panel!.hasAttribute("data-single-scroll") ? panel! : scroll;
  }

  function fitPanelScroll() {
    if (!panel!.open) return;
    const available = panel!.clientHeight - panelHead.offsetHeight - (foot.hidden ? 0 : foot.offsetHeight);
    const singleScroll = available < 160;
    if (panel!.hasAttribute("data-single-scroll") === singleScroll) return;
    const previousScroller = chatScroller();
    const top = previousScroller.scrollTop;
    previousScroller.scrollTop = 0;
    panel!.toggleAttribute("data-single-scroll", singleScroll);
    chatScroller().scrollTop = top;
  }

  function scrollToMessage(row: HTMLElement) {
    const viewport = chatScroller();
    const inset = viewport === panel ? panelHead.offsetHeight : 0;
    viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - inset - 12;
  }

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
  function reportHeadingForHash(hash: string) {
    if (!hash.startsWith("#heading-")) return;
    try {
      const id = decodeURIComponent(hash.slice(1));
      return reportHeadings.find(heading => heading.id === id);
    } catch { return; }
  }

  function visibleAbove(heading: HTMLElement, top: number, bottom: number) {
    const bounds = heading.getBoundingClientRect();
    return bounds.height > 0 && bounds.bottom > top && bounds.top < bottom;
  }

  function visibleReportSection() {
    if (!reportHeadings.length) return;
    const top = Math.max(0, header.getBoundingClientRect().bottom);
    const middle = (top + window.innerHeight) / 2;
    return reportHeadings.find(heading => visibleAbove(heading, top, middle))?.id;
  }

  if (reportHeadings.length) {
    const selectAnchor = (hash: string) => {
      explicitHeading = reportHeadingForHash(hash);
      readingSection = undefined;
      readerScrolling = false;
    };
    window.addEventListener("hashchange", () => selectAnchor(location.hash));
    // Selecting the same anchor again doesn't fire hashchange.
    document.addEventListener("click", event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href^='#']") : null;
      if (link && !panel.contains(link)) selectAnchor(link.hash);
    });

    // Focus, drawer reflow and initial fragment navigation also scroll the
    // window. Only a reader scrolling the page can supersede an explicit chapter.
    const startPageScroll = (event: Event) => {
      if (panel.open && (mobile.matches || (event.target instanceof Node && panel.contains(event.target)))) return;
      readerScrolling = true;
    };
    document.addEventListener("wheel", event => {
      if (event.deltaY && !event.ctrlKey) startPageScroll(event);
    }, { passive: true });
    document.addEventListener("touchmove", startPageScroll, { passive: true });
    document.addEventListener("keydown", event => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) startPageScroll(event);
    });
    document.addEventListener("pointerdown", event => {
      readerScrolling = false;
      if (event.button === 1 || event.clientX >= root.clientWidth) startPageScroll(event);
    });
    window.addEventListener("scrollend", () => { readerScrolling = false; });
  }
  window.addEventListener("scroll", () => {
    fitViewport();
    if (!readerScrolling || (panel.open && mobile.matches)) return;
    const top = Math.max(0, header.getBoundingClientRect().bottom);
    if (explicitHeading && !visibleAbove(explicitHeading, top, window.innerHeight)) explicitHeading = undefined;
    readingSection = visibleReportSection();
  }, { passive: true });
  window.visualViewport?.addEventListener("resize", fitViewport);
  window.visualViewport?.addEventListener("scroll", fitViewport);

  function setBird(value: "idle" | "thinking" | "speaking") {
    clearTimeout(speechTimer);
    if (bird) bird.dataset.cinnamonState = value;
    if (value === "speaking") speechTimer = window.setTimeout(() => setBird("idle"), 2400);
  }

  function readResetAt(value: unknown) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 253402300799) return value;
  }

  function withResetDate(template: string, resetAt: number | undefined): AllowanceNotice {
    if (resetAt === undefined) return { text: copy.unavailable };
    const instant = new Date(resetAt * 1000);
    const date = new Intl.DateTimeFormat(lang, {
      month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      timeZone: lang === "ja" ? "Asia/Tokyo" : "UTC",
    }).format(instant) + (lang === "ja" ? "（日本時間）" : " UTC");
    return { text: template.replace("{date}", date), resetDate: { label: date, iso: instant.toISOString(), at: resetAt } };
  }

  function withSharedResetDate(message: string, resetAt: number | undefined, retryHint = ""): AllowanceNotice {
    if (resetAt === undefined || resetAt * 1000 <= Date.now()) return { text: message };
    const template = [message, retryHint, copy.sharedResetSchedule].filter(Boolean).join(lang === "ja" ? "" : " ");
    return withResetDate(template, resetAt);
  }

  function scheduleAllowanceRefresh() {
    clearTimeout(allowanceTimer);
    const tag = sessionTag;
    if (!tag || sessionExpiresAt === undefined) return;
    const now = Date.now();
    const next = Math.min(...[accountResetAt, sharedResetAt, allowanceNotice?.resetDate?.at]
      .filter((at): at is number => at !== undefined && at * 1000 > now));
    if (next >= sessionExpiresAt) return;
    allowanceTimer = window.setTimeout(() => {
      if (sessionTag !== tag || !panel!.open) return;
      if (allowanceNotice?.resetDate?.at === next) allowanceNotice = undefined;
      void readSession(false, true);
    }, next * 1000 - now);
  }

  function showAllowanceFailure(reason: string, dates: AllowanceResetDates, accountMessage: string, sharedMessage: string, retryHint = "") {
    const resetAt = readResetAt(dates.accountResetAt);
    // A reply from the previous month can arrive after a session refresh saw the new allowance.
    if ((reason === "account_limit_reached" || reason === "account_request_too_large") &&
        resetAt && accountResetAt && resetAt < accountResetAt) {
      declinedAction = undefined;
      return false;
    }
    if (reason === "account_limit_reached") {
      state = reason;
      accountResetAt = resetAt;
      voiceAvailable = false;
      allowanceNotice = undefined;
    } else if (reason === "account_request_too_large") {
      const localizedHint = retryHint && lang !== "ja" ? retryHint + " " : retryHint;
      allowanceNotice = withResetDate(accountMessage.replace("{retryHint}", localizedHint), resetAt);
    } else if (reason === "limit_reached") {
      allowanceNotice = withSharedResetDate(sharedMessage, readResetAt(dates.sharedResetAt), retryHint);
    } else {
      return false;
    }
    notice = "";
    scheduleAllowanceRefresh();
    sync();
    return true;
  }

  function sync() {
    if (voice.busy) {
      allowanceNotice = undefined;
      declinedAction = undefined;
    }
    const draft = question.value.trim();
    const tooLong = draft.length > maxQuestionBytes / 3 && encoder.encode(draft).length > maxQuestionBytes;
    const canAsk = verified && !busy && !voice.busy && state === "ready";
    const showExampleControls = state === "ready" && verified && !question.value;
    const showSignIn = state === "login_required" || state === "verification_required" || canReconnect;
    send.disabled = !canAsk || tooLong || !draft || declinedAction === "send";
    regenerate.disabled = !canAsk || declinedAction === "regenerate";
    exampleList.hidden = showExampleControls;
    for (const button of suggestions) {
      button.hidden = !showExampleControls;
      button.disabled = !canAsk;
    }
    question.readOnly = busy || !verified;
    form.hidden = !verified;
    question.setAttribute("aria-invalid", String(tooLong));
    signIn.hidden = verified && !showSignIn;
    login.hidden = !showSignIn;
    foot.hidden = showSignIn;
    logout.hidden = !signedIn && !canReconnect;
    logout.disabled = busy || state === "checking";
    const fullAllowance = state === "limit_reached" || state === "account_limit_reached";
    const canRecheck = fullAllowance || (state === "ready" && !!allowanceNotice);
    retry.hidden = canReconnect || !(canRecheck || state === "unavailable" || state === "signed_in_unavailable");
    retry.textContent = canRecheck ? copy.recheck : copy.retry;
    const serviceStatus = canReconnect ? copy.loginUnavailable : state === "ready" ? "" : copy[state];
    const quota: AllowanceNotice | undefined = state === "account_limit_reached" ? withResetDate(copy.account_limit_reached, accountResetAt)
      : state === "limit_reached" ? withSharedResetDate(copy.limit_reached, sharedResetAt) : state === "ready" ? allowanceNotice : undefined;
    const quotaMessage = quota?.text ?? "";
    const message = notice || quotaMessage || (tooLong ? copy.tooLong : serviceStatus);
    const footMessage = showSignIn ? "" : message;
    const signInMessage = showSignIn ? message : "";
    if (status.textContent !== footMessage) {
      if (quota?.resetDate && footMessage === quota.text) {
        const time = document.createElement("time");
        time.dateTime = quota.resetDate.iso;
        time.textContent = quota.resetDate.label;
        const [before, after] = footMessage.split(quota.resetDate.label);
        status.replaceChildren(before, time, after);
      } else {
        status.textContent = footMessage;
      }
    }
    quotaSpeaker.hidden = !quotaMessage || footMessage !== quotaMessage;
    signInStatus.classList.toggle("consultation-verification", state === "verification_required" && signInMessage === copy.verification_required);
    if (signInMessageText.textContent !== signInMessage) signInMessageText.textContent = signInMessage;
    voice.sync();
  }

  function resetConversation(message = "") {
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
    notice = message;
    allowanceNotice = undefined;
    declinedAction = undefined;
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
    if (notice === copy.loginInterrupted) notice = "";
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
      // Without an explicit sign-out or a valid session identity, keep the
      // current draft while the site reconnects.
      if (!response.ok || !isSessionState(result?.state) || (!nextTag && result.state !== "login_required")) {
        return sessionUnavailable();
      }
      if (sessionTag && sessionTag !== nextTag) resetConversation(!nextTag && verified ? copy.sessionEnded : "");
      if (nextTag && sessionTag !== nextTag) notice = "";
      sessionTag = nextTag;
      voiceAvailable = result?.voiceAvailable === true;
      const nextAccountResetAt = readResetAt(result.accountResetAt);
      const nextSharedResetAt = result.state === "limit_reached" ? readResetAt(result.sharedResetAt) : undefined;
      if (accountResetAt !== nextAccountResetAt || sharedResetAt !== nextSharedResetAt || state !== result.state) {
        allowanceNotice = undefined;
        declinedAction = undefined;
        if (!busy && (result.state === "limit_reached" || result.state === "account_limit_reached")) notice = "";
      }
      accountResetAt = nextAccountResetAt;
      sharedResetAt = nextSharedResetAt;
      state = result.state;
      signedIn = result?.signedIn === true || state === "ready" || state === "verification_required";
      canReconnect = state === "unavailable" && result?.canReconnect === true;
      verified = !!nextTag && signedIn && state !== "verification_required" && !canReconnect;
      if (state === "unavailable" && verified) state = "signed_in_unavailable";
      clearTimeout(expiryTimer);
      sessionExpiresAt = readResetAt(result.sessionExpiresAt);
      scheduleAllowanceRefresh();
      if (nextTag && sessionExpiresAt !== undefined) {
        expiryTimer = window.setTimeout(() => {
          if (sessionTag !== nextTag) return;
          forgetSession(verified ? copy.sessionEnded : "");
          void readSession(false, true);
        }, Math.max(0, sessionExpiresAt * 1000 - Date.now()));
      }
      return true;
    } catch {
      if (controller.signal.aborted) return false;
      return sessionUnavailable();
    } finally {
      if (sessionRequest === controller) sessionRequest = undefined;
      sync();
    }
  }

  function sessionUnavailable() {
    state = verified ? "signed_in_unavailable" : "unavailable";
    voiceAvailable = false;
    canReconnect = false;
    return false;
  }

  function rememberOpen(open: boolean) {
    try {
      if (open) sessionStorage.setItem(openKey, "1");
      else sessionStorage.removeItem(openKey);
    } catch { /* Storage is optional. */ }
  }

  function openPanel(focus = true) {
    readingSection = visibleReportSection();
    readerScrolling = false;
    if (mobile.matches) panel!.showModal();
    else panel!.show();
    root.dataset.chatOpen = "true";
    triggers.forEach(button => button.setAttribute("aria-expanded", "true"));
    fitViewport();
    fitPanelScroll();
    if (focus) title.focus({ preventScroll: true });
    rememberOpen(true);
    return readSession();
  }

  function closePanel() {
    readerScrolling = false;
    voice.cancel();
    panel!.close();
    delete root.dataset.chatOpen;
    triggers.forEach(button => button.setAttribute("aria-expanded", "false"));
    rememberOpen(false);
    returnFocus.focus({ preventScroll: true });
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
  for (const button of triggers) {
    button.addEventListener("click", () => {
      returnFocus = button;
      if (panel.open) closePanel();
      else void openPanel();
    });
  }
  readerTrigger?.closest("[data-consultation-entry]")?.removeAttribute("hidden");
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
    sync();
  });

  retry.addEventListener("click", () => {
    declinedAction = undefined;
    allowanceNotice = undefined;
    void readSession();
  });
  suggestions.forEach((button, index) => {
    button.addEventListener("click", () => {
      if (button.hidden || button.disabled || question.value) return;
      question.value = copy.suggestions[index];
      question.focus({ preventScroll: true });
      sync();
    });
  });
  question.addEventListener("input", () => {
    allowanceNotice = undefined;
    declinedAction = undefined;
    sync();
  });

  function makePayload(content: string): QuestionPayload {
    const previous = history.slice(-6);
    const sectionId = explicitHeading?.id ?? readingSection;
    const payload = { question: content, locale: lang, pagePath: location.pathname, sectionId, history: previous };
    while (previous.length && encoder.encode(JSON.stringify(payload)).length > maxRequestBytes) previous.splice(0, 2);
    return payload;
  }

  async function ask(regenerating: boolean) {
    if (!sessionTag || (regenerating ? !latestReply || regenerate.disabled : send.disabled)) return;
    const submissionTag = sessionTag;
    const target = regenerating ? latestReply : undefined;
    const draft = question.value;
    const payload = target?.payload ?? makePayload(draft.trim());
    const current: Message = { role: "user", content: payload.question };
    const userRow = target ? null : addMessage(current);
    busy = true;
    allowanceNotice = undefined;
    declinedAction = undefined;
    notice = target ? copy.regenerating : copy.thinking;
    if (!target) question.value = "";
    sync();
    setBird("thinking");
    const sendingViewport = chatScroller();
    if (userRow) {
      if (sendingViewport === panel) scrollToMessage(userRow);
      else sendingViewport.scrollTop = sendingViewport.scrollHeight;
    }
    const sendingPosition = sendingViewport.scrollTop;
    const controller = new AbortController();
    let rejectedResetDates: AllowanceResetDates = {};
    request = controller;
    try {
      const headers = new Headers({ "Content-Type": "application/json", "X-Consultation-Session": submissionTag });
      headers.set(target ? "X-Consultation-Regeneration" : "X-Consultation-Request", crypto.randomUUID());
      const response = await fetch(`${endpoint}/ask`, {
        method: "POST", headers,
        body: JSON.stringify(payload), signal: controller.signal
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (result?.state === "session_changed" || result?.state === "login_required" || result?.state === "verification_required") {
        forgetSession(result.state === "login_required" ? copy.sessionEnded : "");
        await readSession(false, true);
        return;
      }
      if (!response.ok || typeof result?.answer !== "string" || !result.answer.trim()) {
        const reason = result?.state;
        rejectedResetDates = result ?? {};
        throw new Error(["input_too_long", "rate_limited", "limit_reached", "account_limit_reached", "account_request_too_large"].includes(reason) ? reason : "error");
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
        const viewport = chatScroller();
        const atEnd = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 40;
        const stillAtQuestion = viewport === panel && viewport === sendingViewport &&
          Math.abs(viewport.scrollTop - sendingPosition) < 40;
        const reply = addMessage(answer);
        history.push(current, answer);
        reply.append(regenerate);
        latestReply = { row: reply, payload };
        if (atEnd || stillAtQuestion) scrollToMessage(reply);
      }
      notice = "";
      setBird("speaking");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (userRow) {
        userRow.remove();
        if (!history.length) resetConversation();
        question.value = draft;
      }
      setBird("idle");
      if (state === "ready") {
        const reason = error instanceof Error ? error.message : "";
        if (reason === "account_request_too_large") declinedAction = target ? "regenerate" : "send";
        if (showAllowanceFailure(reason, rejectedResetDates, copy.accountRequestLimit, copy.requestLimit)) return;
        if (reason === "input_too_long") notice = copy.tooLong;
        else if (reason === "rate_limited") notice = copy.rate_limited;
        else notice = target ? copy.regenerateError : copy.error;
      } else {
        notice = "";
      }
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

  function forgetSession(message = "") {
    sessionRequest?.abort();
    clearTimeout(expiryTimer);
    clearTimeout(allowanceTimer);
    accountResetAt = undefined;
    sharedResetAt = undefined;
    sessionExpiresAt = undefined;
    sessionTag = null;
    voiceAvailable = false;
    canReconnect = false;
    signedIn = false;
    verified = false;
    state = "login_required";
    resetConversation(message);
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
  window.addEventListener("pagehide", () => resetConversation());
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    try {
      const previouslyOpen = sessionStorage.getItem(openKey) === "1";
      if (previouslyOpen && !panel.open) return openPanel(false);
      if (!previouslyOpen && panel.open) return closePanel();
    } catch { /* Keep the document's own state if storage is unavailable. */ }
    if (panel.open) void readSession();
  });
  const pageUrl = new URL(window.location.href);
  const loginReturn = pageUrl.searchParams.get("consultation");
  const returned = loginReturn === "return" || loginReturn === "interrupted";
  let startedHere = false;
  let previouslyOpen = false;
  try {
    if (sessionStorage.getItem(loginKey) === "1") {
      sessionStorage.removeItem(loginKey);
      startedHere = true;
    }
    previouslyOpen = sessionStorage.getItem(openKey) === "1";
  } catch { /* The reader can still open the panel manually. */ }
  if (loginReturn === "return" || (startedHere && !returned)) authChannel?.postMessage("login");
  if (returned) {
    pageUrl.searchParams.delete("consultation");
    try { window.history.replaceState(window.history.state, "", pageUrl); } catch { /* The panel can still reopen. */ }
    void openPanel().then((checked) => {
      // The URL can reopen the panel, but only /session determines eligibility
      // and whether the site confirmed an unverified identity document.
      if (!checked || !panel.open) return;
      if (loginReturn === "interrupted" && state === "login_required" && !notice) {
        notice = copy.loginInterrupted;
        sync();
      }
      if (state === "verification_required") {
        signInStatus.focus({ preventScroll: true });
        fitPanelScroll();
        const viewport = chatScroller();
        const bounds = viewport.getBoundingClientRect();
        const headerInset = viewport === panel ? panelHead.offsetHeight : 0;
        const reasonInset = signInStatus.getBoundingClientRect().top - bounds.top - headerInset - 8;
        const actionOverflow = login.getBoundingClientRect().bottom - bounds.bottom + 8;
        viewport.scrollTop += Math.min(reasonInset, Math.max(0, actionOverflow));
      }
    });
  } else if (previouslyOpen) {
    void openPanel(false);
  }
}

setupConsultation();
