// iPhones mute Web Audio when the ringer is off, though music and video still
// play: a page's sound counts as «ambient» until it says it is playback.

interface AudioSession { type: "auto" | "playback" }

let silence: HTMLAudioElement | null = null;
let quiet: ReturnType<typeof setTimeout> | undefined;

/** A tenth of a second of silence, as a WAV file. */
function silentWav(): string {
  const rate = 8000;
  const n = rate / 10;
  const v = new DataView(new ArrayBuffer(44 + n));
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); v.setUint32(4, 36 + n, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  text(36, "data"); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([v.buffer], { type: "audio/wav" }));
}

/** Makes the page's sound heard with the ringer off. Call it from the tap. */
export function startPlaybackSession() {
  clearTimeout(quiet);
  const session = (navigator as { audioSession?: AudioSession }).audioSession;
  if (session) { session.type = "playback"; return; }
  // Before iOS 17 an <audio> element playing beside it has the same effect.
  if (!/iP(hone|ad|od)/.test(navigator.userAgent)) return;
  if (!silence) {
    silence = new Audio(silentWav());
    silence.loop = true;
  }
  silence.play().catch(() => {});
}

/** Gives the sound back, so other apps' music and the tuner's microphone work
 *  as before. Waits `ring` ms for the last notes to ring out. */
export function endPlaybackSession(ring = 2500) {
  clearTimeout(quiet);
  quiet = setTimeout(() => {
    silence?.pause();
    const session = (navigator as { audioSession?: AudioSession }).audioSession;
    if (session) session.type = "auto";
  }, ring);
}
