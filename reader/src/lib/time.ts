// Time-remaining estimate. Starts from a typical narration pace and learns the real pace from finished sentences.
export const DEFAULT_CHARS_PER_SEC = 15; // at 1.0×

export class PaceTracker {
  private chars = 0;
  private secs = 0;
  /** Record a finished sentence: its length and how long it took at 1.0× (audio duration × rate). */
  record(charCount: number, secondsAt1x: number): void {
    if (charCount <= 0 || !(secondsAt1x > 0.05) || secondsAt1x > 120) return;
    this.chars += charCount;
    this.secs += secondsAt1x;
  }
  charsPerSecond(): number {
    return this.secs >= 5 ? this.chars / this.secs : DEFAULT_CHARS_PER_SEC;
  }
  /** Seconds left to read `remainingChars` at `rate`. */
  remaining(remainingChars: number, rate: number): number {
    return remainingChars / this.charsPerSecond() / Math.max(0.1, rate);
  }
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

export function clampRate(r: number): number {
  return Math.min(3, Math.max(0.5, Math.round(r * 10) / 10));
}
