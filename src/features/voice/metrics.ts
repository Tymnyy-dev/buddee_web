const prefix = 'voice:';

function logging() {
  try {
    return process.env.NODE_ENV !== 'production' || localStorage.getItem('buddee-voice-debug') === '1';
  } catch {
    return false;
  }
}

/** Marks a moment of the voice pipeline for latency measurement. */
export function voiceMark(name: string) {
  try {
    performance.mark(prefix + name);
  } catch {
    // Measurements are optional.
  }
}

/**
 * Measures the time between two marks (or from a mark to now) and logs it in
 * development or when `localStorage['buddee-voice-debug']` is `1`.
 */
export function voiceSpan(label: string, from: string, to?: string) {
  try {
    const entry = performance.measure(prefix + label, prefix + from, to ? prefix + to : undefined);
    if (logging()) console.info(`[voice] ${label}: ${Math.round(entry.duration)} мс`);
    performance.clearMeasures(prefix + label);
  } catch {
    // A mark may be missing when the stage was skipped.
  }
}

/** Logs a duration measured elsewhere, such as a server timing. */
export function voiceReport(label: string, milliseconds: number) {
  if (logging()) console.info(`[voice] ${label}: ${Math.round(milliseconds)} мс`);
}
