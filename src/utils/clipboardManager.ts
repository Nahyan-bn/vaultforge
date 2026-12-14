/**
 * VAULTFORGE — Best-Effort Clipboard Sanitization Manager
 * Clears copied secrets after delay; if clipboard access fails because the tab
 * lost focus, marks a pending clear and retries immediately on next focus or visibilitychange.
 */

let clearTimer: ReturnType<typeof setTimeout> | null = null;
let countdownInterval: ReturnType<typeof setInterval> | null = null;
let pendingClear = false;
let listenersAttached = false;
let lastCopiedSecret: string | null = null;

async function attemptClipboardWipe(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    pendingClear = false;
    return false;
  }

  // If browser document is unfocused or hidden, browsers commonly block writeText
  if (typeof document !== 'undefined' && (document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus()))) {
    scheduleFocusRetry();
    return false;
  }

  try {
    await navigator.clipboard.writeText('');
    pendingClear = false;
    lastCopiedSecret = null;
    detachFocusListeners();
    return true;
  } catch {
    scheduleFocusRetry();
    return false;
  }
}

function handleResumeEvent() {
  if (!pendingClear) {
    detachFocusListeners();
    return;
  }
  void attemptClipboardWipe();
}

function scheduleFocusRetry() {
  pendingClear = true;
  if (listenersAttached || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  listenersAttached = true;
  window.addEventListener('focus', handleResumeEvent);
  document.addEventListener('visibilitychange', handleResumeEvent);
}

function detachFocusListeners() {
  if (!listenersAttached || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  listenersAttached = false;
  window.removeEventListener('focus', handleResumeEvent);
  document.removeEventListener('visibilitychange', handleResumeEvent);
}

export async function copySecretWithAutoClear(
  text: string,
  clearSeconds = 30,
  onTick?: (remainingSeconds: number | null) => void
): Promise<void> {
  if (clearTimer) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }

  lastCopiedSecret = text;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
  }

  const seconds = Math.max(1, clearSeconds);
  let remaining = seconds;
  onTick?.(remaining);

  countdownInterval = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
      }
      onTick?.(null);
    } else {
      onTick?.(remaining);
    }
  }, 1000);

  clearTimer = setTimeout(() => {
    clearTimer = null;
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    onTick?.(null);
    void attemptClipboardWipe();
  }, seconds * 1000);
}

export async function clearClipboardNow(): Promise<void> {
  if (clearTimer) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }
  if (lastCopiedSecret !== null || pendingClear) {
    await attemptClipboardWipe();
  }
}

export function isClipboardClearPending(): boolean {
  return pendingClear;
}
