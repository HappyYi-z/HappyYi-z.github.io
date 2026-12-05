export const INTRO_STORAGE_KEY = "yz-boot-intro-seen";

export interface IntroSnapshot {
  active: boolean;
  replayCount: number;
}

const SERVER_SNAPSHOT: IntroSnapshot = {
  active: false,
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
  const active = shouldAutoPlay();
  currentSnapshot = { active, replayCount: 0 };
  if (!active) {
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

export function completeIntro() {
  ensureInitialized();
  clearPendingAttr();
  try {
    window.sessionStorage.setItem(INTRO_STORAGE_KEY, "1");
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
  if (currentSnapshot.active) {
    currentSnapshot = {
      active: false,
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
    active: true,
    replayCount: currentSnapshot.replayCount + 1,
  };
  emit();
}
