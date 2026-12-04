// The transcription API accepts 25 MB per file. A mono 16-bit WAV has a
// 44-byte header and two bytes per sample.
export const audioSampleRate = 16_000;
export const maxAudioWavBytes = 25_000_000;
export const maxAudioSeconds = Math.floor((maxAudioWavBytes - 44) / (audioSampleRate * 2));

// Transport bounds for parsing a request in the Worker. The provider checks
// its token window separately. Leave room for the recent conversation and
// the site's reading material when assembling the final prompt.
export const solMaxInputTokens = 922_000;
export const maxQuestionBytes = 4 * solMaxInputTokens;
export const maxRequestBytes = 4 * 1024 * 1024;
export const maxPromptBytes = maxRequestBytes + 64 * 1024;
