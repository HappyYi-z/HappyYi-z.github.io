export const INTRO_STORAGE_KEY = "yz-boot-intro-seen";

export type IntroPhase = "playing" | "docking" | "done";
export type IntroExitReason = "none" | "seamless" | "skipped";

export interface IntroSnapshot {
  phase: IntroPhase;
  exitReason: IntroExitReason;
  replayCount: number;
}

const SERVER_SNAPSHOT: IntroSnapshot = {
  phase: "done",
  exitReason: "none",
  replayCount: 0,
};

let initialized = false;
let currentSnapshot: IntroSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function clearPendingAttr() {
  if (typeof document !== "undefined") {
    delete document.documentElement.dataset.bootIntro;
  }
}

function shouldAutoPlay(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  if (document.documentElement.dataset.bootIntro === "pending") {
    return true;
  }
  try {
    if (window.location.pathname !== "/") return false;
    if (window.location.hash) return false;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return false;
    }
    if (window.sessionStorage.getItem(INTRO_STORAGE_KEY) === "1") {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function ensureInitialized() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  const shouldPlay = shouldAutoPlay();
  currentSnapshot = {
    phase: shouldPlay ? "playing" : "done",
    exitReason: "none",
    replayCount: 0,
  };
  if (!shouldPlay) {
    clearPendingAttr();
  }
}

export function subscribeIntro(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getIntroSnapshot(): IntroSnapshot {
  ensureInitialized();
  return currentSnapshot;
}

export function getIntroServerSnapshot(): IntroSnapshot {
  return SERVER_SNAPSHOT;
}

export function setIntroDocking() {
  ensureInitialized();
  if (currentSnapshot.phase !== "playing") return;
  currentSnapshot = {
    ...currentSnapshot,
    phase: "docking",
  };
  emit();
}

export function completeIntro(reason: "seamless" | "skipped" = "seamless") {
  ensureInitialized();
  clearPendingAttr();
  try {
    window.sessionStorage.setItem(INTRO_STORAGE_KEY, "1");
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
  if (currentSnapshot.phase !== "done") {
    currentSnapshot = {
      phase: "done",
      exitReason: reason,
      replayCount: currentSnapshot.replayCount + 1,
    };
    emit();
  }
}

export function replayIntro() {
  ensureInitialized();
  try {
    window.sessionStorage.removeItem(INTRO_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  currentSnapshot = {
    phase: "playing",
    exitReason: "none",
    replayCount: currentSnapshot.replayCount + 1,
  };
  emit();
}
