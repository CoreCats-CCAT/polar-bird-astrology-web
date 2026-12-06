import { isLang } from "../lib/i18n";
import { audioSampleRate, maxAudioSeconds } from "../lib/consultation-limits.mjs";

const maxMinutes = Math.floor(maxAudioSeconds / 60);

export const voiceCopy = {
  ja: {
    start: "音声入力", stop: "完了", cancel: "中止", discard: "録音を破棄", skip: "下書きに追加しない",
    waiting: "録音するにはマイクの使用を許可してください。",
    recording: `録音中。「完了」を押すか約${maxMinutes}分経つと、録音をOpenAIに送って文字にします。`,
    preparing: "録音の送信を準備しています…", sending: "録音を送信し、OpenAIで文字起こししています…",
    done: "下書きに追加しました。内容を確認・編集してから質問を送れます。",
    discarded: "録音を破棄しました。", skipped: "文字起こしを下書きに追加せずに終了しました。",
    permission: "ブラウザのマイク設定を確認して、もう一度お試しください。",
    unavailable: "現在、音声入力は利用できません。", unsupported: "このブラウザは音声入力に対応していません。",
    interrupted: "録音が中断されました。もう一度お試しください。", empty: "音声から文字を読み取れませんでした。",
    error: "文字起こしができませんでした。", limit: "この録音を文字にするには、みんなで使う無料相談の枠が足りません。",
    accountRequestLimit: "この録音を文字にするには、今月の残り枠が足りません。次の更新は{date}です。",
    rateLimited: "文字起こしが混み合っています。少し待ってからお試しください。",
    signIn: "音声入力を使うには、もう一度ログインしてください。",
    verify: "音声入力するには、CorePassで身分証の確認を済ませてから、もう一度ログインしてください。",
    sessionChanged: "ログイン状態が変わったため、この録音は下書きに追加されませんでした。"
  },
  en: {
    start: "Dictate", stop: "Done", cancel: "Cancel", discard: "Discard recording", skip: "Skip adding to draft",
    waiting: "Allow microphone access to start.",
    recording: `Recording. Your audio goes to OpenAI for transcription when you select Done, or automatically after about ${maxMinutes} minutes.`,
    preparing: "Preparing the recording…", sending: "Sending the recording to OpenAI for transcription…",
    done: "Transcript added to your draft. Review or edit it before sending your question.",
    discarded: "Recording discarded.", skipped: "The transcript was left out of your draft.",
    permission: "Check your browser’s microphone settings and try again.",
    unavailable: "Dictation is currently unavailable.", unsupported: "This browser doesn’t support dictation.",
    interrupted: "Recording was interrupted. Please try again.", empty: "No speech could be transcribed.",
    error: "The audio could not be transcribed.", limit: "There isn’t enough left in our shared free chat allowance for me to transcribe this recording.",
    accountRequestLimit: "There isn’t enough left in your monthly allowance for me to transcribe this recording. It resets on {date}.",
    rateLimited: "Transcription is busy. Please try again in a moment.",
    signIn: "Please sign in again to use dictation.",
    verify: "To use dictation, verify an ID document in CorePass, then sign in again.",
    sessionChanged: "Your sign-in changed. This recording was not added to your draft."
  },
  de: {
    start: "Diktieren", stop: "Fertig", cancel: "Abbrechen", discard: "Aufnahme verwerfen", skip: "Text nicht übernehmen",
    waiting: "Bitte den Mikrofonzugriff erlauben.",
    recording: `Aufnahme läuft. Mit „Fertig“ senden Sie die Aufnahme zur Transkription an OpenAI. Nach etwa ${maxMinutes} Minuten wird sie automatisch gesendet.`,
    preparing: "Die Aufnahme wird zum Senden vorbereitet…", sending: "Die Aufnahme wird zur Transkription an OpenAI gesendet…",
    done: "Der Text steht jetzt im Entwurf. Sie können ihn prüfen und bearbeiten, bevor Sie Ihre Frage senden.",
    discarded: "Aufnahme verworfen.", skipped: "Der Text wurde nicht in den Entwurf übernommen.",
    permission: "Bitte die Mikrofoneinstellungen im Browser prüfen und erneut versuchen.",
    unavailable: "Die Diktierfunktion ist derzeit nicht verfügbar.", unsupported: "Dieser Browser unterstützt die Diktierfunktion nicht.",
    interrupted: "Die Aufnahme wurde unterbrochen. Bitte erneut versuchen.", empty: "Es konnte keine Sprache transkribiert werden.",
    error: "Die Aufnahme konnte nicht transkribiert werden.", limit: "Unser gemeinsames Kontingent für den kostenlosen Chat reicht gerade nicht, um diese Aufnahme in Text umzuwandeln.",
    accountRequestLimit: "Ihr Monatskontingent reicht nicht mehr, um diese Aufnahme für Sie in Text umzuwandeln. Es wird am {date} erneuert.",
    rateLimited: "Die Transkription ist gerade ausgelastet. Bitte versuchen Sie es in Kürze erneut.",
    signIn: "Melden Sie sich erneut an, um zu diktieren.",
    verify: "Zum Diktieren lassen Sie Ihren Ausweis in CorePass prüfen und melden Sie sich danach erneut an.",
    sessionChanged: "Ihre Anmeldung hat sich geändert. Die Aufnahme wurde nicht in den Entwurf übernommen."
  }
} as const;

// decodeAudioData resamples to the OfflineAudioContext's rate, including input
// from devices which do not support a native 16 kHz recording rate.
async function pcmWave(recording: Blob) {
  const decoder = new OfflineAudioContext(1, 1, audioSampleRate);
  const audio = await decoder.decodeAudioData(await recording.arrayBuffer());
  const frames = Math.min(audio.length, maxAudioSeconds * audioSampleRate);
  if (!frames || !audio.numberOfChannels || audio.sampleRate !== audioSampleRate) throw new Error("audio_format");
  const samples = new ArrayBuffer(44 + 2 * frames);
  const view = new DataView(samples);
  function marker(offset: number, value: string) {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  }
  marker(0, "RIFF"); view.setUint32(4, samples.byteLength - 8, true);
  marker(8, "WAVE"); marker(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, audioSampleRate, true); view.setUint32(28, 2 * audioSampleRate, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  marker(36, "data"); view.setUint32(40, frames * 2, true);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, n) => audio.getChannelData(n));
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    const amplitude = Math.max(-1, Math.min(1, sum / channels.length));
    view.setInt16(44 + i * 2, Math.round(amplitude * (amplitude < 0 ? 32768 : 32767)), true);
  }
  return new Blob([samples], { type: "audio/wav" });
}

type VoiceHooks = {
  getReadyTag(): string | null;
  getSessionTag(): string | null;
  refreshSession(): Promise<boolean>;
  showVoiceAvailability(): boolean;
  showAllowanceFailure(reason: string, resetAt: number | undefined, accountMessage: string, sharedMessage: string): boolean;
  onChange(): void;
};
type Recording = {
  tag: string;
  phase: "permission" | "recording" | "stopping" | "transcribing";
  chunks: Blob[];
  abort: AbortController;
  failure?: string;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timer?: number;
  clock?: number;
  frame?: number;
  audio?: AudioContext;
};

export function setupConsultationVoice(panel: HTMLDialogElement, hooks: VoiceHooks) {
  const root = panel.querySelector<HTMLElement>("[data-voice]");
  const lang = root?.dataset.lang;
  if (!root || !isLang(lang)) return { busy: false, sync() {}, cancel() {} };
  const labels = voiceCopy[lang];
  const question = panel.querySelector<HTMLTextAreaElement>("[data-question]")!;
  const button = root.querySelector<HTMLButtonElement>("[data-voice-record]")!;
  const label = root.querySelector<HTMLElement>("[data-voice-label]")!;
  const discard = root.querySelector<HTMLButtonElement>("[data-voice-cancel]")!;
  const wave = root.querySelector<SVGPolylineElement>("[data-voice-wave]")!;
  const duration = root.querySelector<HTMLElement>("[data-voice-duration]")!;
  const status = root.querySelector<HTMLElement>(".voice-status")!;
  const supported = !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder === "function" &&
    typeof OfflineAudioContext === "function";
  let current: Recording | null = null;
  let message = "";

  function refresh() {
    const phase = current?.phase;
    button.disabled = !supported || !panel.open || !hooks.getReadyTag() ||
      phase === "permission" || phase === "stopping" || phase === "transcribing";
    button.hidden = phase === "stopping" || phase === "transcribing";
    label.textContent = phase === "recording" ? labels.stop : labels.start;
    root!.toggleAttribute("data-recording", phase === "recording");
    discard.hidden = !current;
    discard.textContent = phase === "transcribing" ? labels.skip : phase === "permission" ? labels.cancel : labels.discard;
    let text = message;
    if (!text && !current && !question.readOnly && hooks.getSessionTag() && hooks.showVoiceAvailability()) {
      if (!supported) text = labels.unsupported;
      else if (!hooks.getReadyTag()) text = labels.unavailable;
    }
    if (text !== status.textContent) status.textContent = text;
  }

  function releaseMicrophone(take: Recording) {
    clearTimeout(take.timer);
    clearInterval(take.clock);
    if (take.frame !== undefined) cancelAnimationFrame(take.frame);
    root!.removeAttribute("data-wave");
    if (take.audio && take.audio.state !== "closed") void take.audio.close().catch(() => {});
    take.audio = undefined;
    take.stream?.getTracks().forEach(track => track.stop());
    take.stream = undefined;
  }

  function finish(text: string = current?.failure ?? "") {
    const take = current;
    current = null;
    message = text;
    if (take) {
      take.abort.abort();
      if (take.recorder?.state === "recording") take.recorder.stop();
      releaseMicrophone(take);
      take.chunks.length = 0;
    }
    refresh();
    if (take) hooks.onChange();
  }

  function drawWave(take: Recording, stream: MediaStream) {
    if (typeof AudioContext !== "function") return;
    try {
      const audio = take.audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 512;
      audio.createMediaStreamSource(stream).connect(analyser);
      void audio.resume().catch(() => {});
      const samples = new Float32Array(analyser.fftSize);
      function draw() {
        if (current !== take || take.phase !== "recording") return;
        analyser.getFloatTimeDomainData(samples);
        const points = [];
        for (let x = 0; x <= 64; x += 2) {
          const sample = samples[Math.floor(x * (samples.length - 1) / 64)];
          points.push(x + "," + (9 - 8 * Math.min(1, Math.max(-1, 3 * sample))).toFixed(1));
        }
        wave.setAttribute("points", points.join(" "));
        take.frame = requestAnimationFrame(draw);
      }
      root!.setAttribute("data-wave", "");
      draw();
    } catch { /* The waveform is optional when capture is available. */ }
  }

  async function transcribe(take: Recording) {
    if (current !== take) return;
    if (!panel.open || document.hidden || hooks.getReadyTag() !== take.tag) return finish();
    try {
      const wav = await pcmWave(new Blob(take.chunks, { type: take.recorder?.mimeType }));
      take.chunks.length = 0;
      if (current !== take) return;
      if (!await hooks.refreshSession() || hooks.getReadyTag() !== take.tag) {
        if (current === take) finish(labels.error);
        return;
      }
      if (current !== take || !panel.open || document.hidden) return;
      take.phase = "transcribing";
      message = labels.sending;
      refresh();
      const result = await fetch("/api/consultation/transcribe?locale=" + lang, {
        method: "POST", headers: { "Content-Type": "audio/wav", "X-Consultation-Session": take.tag, "X-Consultation-Request": crypto.randomUUID() },
        body: wav, signal: take.abort.signal
      });
      const data = await result.json();
      if (current !== take) return;
      // Refreshing an expired session can reset the conversation, including this take.
      // Keep the server's public reason available to that reset before checking the session.
      if (!result.ok) {
        switch (data?.state) {
          case "login_required": take.failure = labels.signIn; break;
          case "verification_required": take.failure = labels.verify; break;
          case "session_changed": take.failure = labels.sessionChanged; break;
          case "limit_reached":
          case "account_limit_reached":
          case "account_request_too_large": break;
          case "rate_limited": take.failure = labels.rateLimited; break;
          default: take.failure = labels.error;
        }
      }
      const checked = await hooks.refreshSession();
      if (current !== take) return;
      if (take.failure) return finish(take.failure);
      if (!panel.open || document.hidden) return finish();
      if (!checked) return finish(labels.error);
      if (hooks.getSessionTag() !== take.tag) return finish(labels.sessionChanged);
      if (!result.ok) {
        finish("");
        if (!hooks.showAllowanceFailure(data.state, data.accountResetAt, labels.accountRequestLimit, labels.limit)) {
          finish(labels.error);
        }
        return;
      }
      if (typeof data?.text !== "string" || !data.text.trim()) return finish(labels.empty);
      const separator = question.value && !/\s$/.test(question.value) ? "\n" : "";
      question.value += separator + data.text.trim();
      question.dispatchEvent(new Event("input", { bubbles: true }));
      finish(labels.done);
      question.focus({ preventScroll: true });
    } catch {
      if (current === take) finish(labels.error);
    }
  }

  function stop(take: Recording) {
    if (current !== take || take.phase !== "recording") return;
    const recorder = take.recorder;
    if (!recorder || recorder.state !== "recording" || !take.stream?.active) return finish(labels.interrupted);
    take.phase = "stopping";
    message = labels.preparing;
    recorder.addEventListener("stop", () => {
      if (current !== take) return;
      if (!take.chunks.length) return finish(labels.empty);
      void transcribe(take);
    }, { once: true });
    recorder.stop();
    releaseMicrophone(take);
    refresh();
  }

  async function start(tag: string) {
    const take: Recording = { tag, phase: "permission", chunks: [], abort: new AbortController() };
    current = take;
    message = labels.waiting;
    refresh();
    hooks.onChange();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
      if (current !== take || hooks.getReadyTag() !== tag || !panel.open || document.hidden) {
        stream.getTracks().forEach(track => track.stop());
        if (current === take) finish();
        return;
      }
      take.stream = stream;
      for (const track of stream.getAudioTracks()) {
        track.addEventListener("ended", () => { if (current === take && take.phase === "recording") finish(labels.interrupted); }, { once: true });
      }
      const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = take.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorder.ondataavailable = event => { if (current === take && event.data.size) take.chunks.push(event.data); };
      recorder.onerror = () => { if (current === take) finish(labels.interrupted); };
      recorder.onstop = () => { if (current === take && take.phase === "recording") finish(labels.interrupted); };
      recorder.start();
      take.phase = "recording";
      message = labels.recording;
      const startedAt = performance.now();
      duration.textContent = "0:00";
      take.clock = window.setInterval(() => {
        const seconds = Math.floor((performance.now() - startedAt) / 1000);
        duration.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      }, 1000);
      take.timer = window.setTimeout(() => stop(take), maxAudioSeconds * 1000);
      drawWave(take, stream);
      refresh();
    } catch (error) {
      if (current === take) finish(error instanceof DOMException && error.name === "NotAllowedError" ? labels.permission : labels.interrupted);
    }
  }

  button.addEventListener("click", event => {
    const tag = hooks.getReadyTag();
    if (!event.isTrusted || !tag || !panel.open || document.hidden || button.disabled) return;
    if (!current) void start(tag);
    else if (current.phase === "recording") stop(current);
  });
  discard.addEventListener("click", () => {
    if (!current) return;
    const feedback = current.phase === "transcribing" ? labels.skipped : current.phase === "permission" ? "" : labels.discarded;
    finish(feedback);
    if (panel.open && !button.disabled) button.focus({ preventScroll: true });
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden && current) finish(); });
  window.addEventListener("pagehide", () => finish());
  panel.addEventListener("close", () => { if (!panel.open) finish(); });
  return {
    get busy() { return current !== null; },
    sync() {
      if (current && (!panel.open || hooks.getSessionTag() !== current.tag ||
          (current.phase !== "transcribing" && hooks.getReadyTag() !== current.tag))) finish();
      else refresh();
    },
    cancel: () => finish()
  };
}
