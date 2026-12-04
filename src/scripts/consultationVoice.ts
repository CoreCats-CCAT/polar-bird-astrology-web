import { isLang } from "../lib/i18n";

export const voiceCopy = {
  ja: {
    start: "音声入力", stop: "停止して文字起こし", transcribe: "文字起こし", discard: "破棄",
    hint: "録音は1回60秒まで。",
    daily: (n: number) => `文字起こしは1日${n}回まで（日本時間の午前9時に更新）。`,
    waiting: "マイクの使用を許可してください。", recording: "録音中", held: "60秒で録音を停止しました。「文字起こし」を押して音声を送信してください。",
    sending: "音声を文字にしています…", done: "下書きに追記しました。続けて録音するか、内容を編集して送信してください。",
    permission: "ブラウザのマイク設定を確認して、もう一度お試しください。",
    unavailable: "現在は文字で入力できます。", unsupported: "このブラウザでは文字で入力してください。",
    interrupted: "録音が中断されました。もう一度お試しください。", empty: "音声から文字を読み取れませんでした。",
    error: "文字起こしができませんでした。", limit: "音声入力の利用上限に達しました。"
  },
  en: {
    start: "Dictate", stop: "Stop and transcribe", transcribe: "Transcribe", discard: "Discard",
    hint: "Record up to 60 seconds at a time.",
    daily: (n: number) => `Up to ${n} transcription${n === 1 ? "" : "s"} per UTC day.`,
    waiting: "Allow microphone access to start.", recording: "Recording", held: "Recording stopped at 60 seconds. Select Transcribe to send the audio.",
    sending: "Transcribing…", done: "Added to your draft. Record more, or edit and send your question.",
    permission: "Check your browser’s microphone settings and try again.",
    unavailable: "You can type your question.", unsupported: "Please type your question in this browser.",
    interrupted: "Recording was interrupted. Please try again.", empty: "No speech could be transcribed.",
    error: "The audio could not be transcribed.", limit: "The voice input limit has been reached."
  },
  de: {
    start: "Diktieren", stop: "Stoppen und transkribieren", transcribe: "Transkribieren", discard: "Verwerfen",
    hint: "Bis zu 60 Sekunden pro Aufnahme.",
    daily: (n: number) => `Bis zu ${n === 1 ? "eine Transkription" : n + " Transkriptionen"} pro Tag (UTC).`,
    waiting: "Bitte den Mikrofonzugriff erlauben.", recording: "Aufnahme läuft", held: "Aufnahme nach 60 Sekunden gestoppt. Zum Senden der Aufnahme „Transkribieren“ wählen.",
    sending: "Die Aufnahme wird transkribiert…", done: "Text im Entwurf ergänzt. Weiter diktieren oder die Frage bearbeiten und senden.",
    permission: "Bitte die Mikrofoneinstellungen im Browser prüfen und erneut versuchen.",
    unavailable: "Die Frage kann eingetippt werden.", unsupported: "Bitte die Frage in diesem Browser eintippen.",
    interrupted: "Die Aufnahme wurde unterbrochen. Bitte erneut versuchen.", empty: "Es konnte keine Sprache transkribiert werden.",
    error: "Die Aufnahme konnte nicht transkribiert werden.", limit: "Das Limit für die Spracheingabe ist erreicht."
  }
} as const;

const rate = 16000;
const maxSeconds = 60;

// decodeAudioData resamples to the OfflineAudioContext's rate, including input
// from devices which do not support a native 16 kHz recording rate.
async function pcmWave(recording: Blob) {
  const decoder = new OfflineAudioContext(1, 1, rate);
  const audio = await decoder.decodeAudioData(await recording.arrayBuffer());
  const frames = Math.min(audio.length, maxSeconds * rate);
  if (!frames || !audio.numberOfChannels || audio.sampleRate !== rate) throw new Error("audio_format");
  const samples = new ArrayBuffer(44 + 2 * frames);
  const view = new DataView(samples);
  function marker(offset: number, value: string) {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  }
  marker(0, "RIFF"); view.setUint32(4, samples.byteLength - 8, true);
  marker(8, "WAVE"); marker(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, 2 * rate, true);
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
  getDailyLimit(): number | null;
  getSessionTag(): string | null;
  refreshSession(): Promise<boolean>;
  onChange(): void;
};
type Recording = {
  tag: string;
  phase: "permission" | "recording" | "stopping" | "held" | "transcribing";
  chunks: Blob[];
  abort: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timer?: number;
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
  const status = root.querySelector<HTMLElement>(".voice-status")!;
  const supported = !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder === "function" &&
    typeof OfflineAudioContext === "function";
  let current: Recording | null = null;
  let message = "";

  function refresh() {
    const phase = current?.phase;
    button.disabled = !supported || !panel.open || !hooks.getReadyTag() ||
      phase === "permission" || phase === "stopping" || phase === "transcribing";
    label.textContent = phase === "recording" ? labels.stop : phase === "held" ? labels.transcribe : labels.start;
    button.setAttribute("aria-pressed", String(phase === "recording"));
    root!.toggleAttribute("data-recording", phase === "recording");
    discard.hidden = !current || phase === "transcribing" || phase === "stopping";
    let text = message;
    if (!text && supported && hooks.getReadyTag()) {
      text = root!.dataset.voiceHint ?? labels.hint;
      const limit = hooks.getDailyLimit();
      if (limit !== null) text += (lang === "ja" ? "" : " ") + labels.daily(limit);
    } else if (!text) {
      text = supported ? root!.dataset.voiceUnavailable ?? labels.unavailable : labels.unsupported;
    }
    if (text !== status.textContent) status.textContent = text;
  }

  function releaseMicrophone(take: Recording) {
    clearTimeout(take.timer);
    if (take.frame !== undefined) cancelAnimationFrame(take.frame);
    root!.removeAttribute("data-wave");
    if (take.audio && take.audio.state !== "closed") void take.audio.close().catch(() => {});
    take.audio = undefined;
    take.stream?.getTracks().forEach(track => track.stop());
    take.stream = undefined;
  }

  function finish(text = "") {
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
    if (current !== take || !panel.open || document.hidden || hooks.getReadyTag() !== take.tag) return finish();
    take.phase = "transcribing";
    message = labels.sending;
    refresh();
    try {
      const wav = await pcmWave(new Blob(take.chunks, { type: take.recorder?.mimeType }));
      take.chunks.length = 0;
      if (current !== take) return;
      if (!await hooks.refreshSession() || hooks.getReadyTag() !== take.tag) {
        if (current === take) finish(labels.unavailable);
        return;
      }
      if (current !== take || !panel.open || document.hidden) return;
      const result = await fetch("/api/consultation/transcribe?locale=" + lang, {
        method: "POST", headers: { "Content-Type": "audio/wav", "X-Consultation-Session": take.tag },
        body: wav, signal: AbortSignal.any([take.abort.signal, AbortSignal.timeout(120000)])
      });
      const data = await result.json();
      if (current !== take) return;
      const checked = await hooks.refreshSession();
      if (current !== take) return;
      if (!checked || hooks.getSessionTag() !== take.tag || !panel.open || document.hidden) return finish();
      if (!result.ok) return finish(result.status === 429 ? labels.limit : labels.error);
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

  function stop(take: Recording, send: boolean) {
    if (current !== take || take.phase !== "recording") return;
    const recorder = take.recorder;
    if (!recorder || recorder.state !== "recording" || !take.stream?.active) return finish(labels.interrupted);
    take.phase = "stopping";
    recorder.addEventListener("stop", () => {
      if (current !== take) return;
      if (!take.chunks.length) return finish(labels.empty);
      if (send) void transcribe(take);
      else {
        take.phase = "held";
        message = labels.held;
        refresh();
      }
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
      take.timer = window.setTimeout(() => stop(take, false), maxSeconds * 1000);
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
    else if (current.phase === "recording") stop(current, true);
    else if (current.phase === "held") void transcribe(current);
  });
  discard.addEventListener("click", () => finish());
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
