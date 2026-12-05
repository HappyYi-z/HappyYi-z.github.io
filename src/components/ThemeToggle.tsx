"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { useTheme } from "next-themes";
import { Moon, Sun } from "lucide-react";

const emptySubscribe = () => () => {};

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void) => ViewTransitionLike;
};

const WAVE_STEPS = 28;
const WAVE_POINTS = 24;
const WAVE_DURATION_MS = 1150;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function buildWaveKeyframes(direction: "down" | "up"): Keyframe[] {
  const frames: Keyframe[] = [];

  for (let s = 0; s <= WAVE_STEPS; s++) {
    const linear = s / WAVE_STEPS;
    const progress = easeInOutCubic(linear);
    const amplitude = Math.sin(linear * Math.PI) * 8.5;
    const phase = linear * Math.PI * 2.4;

    // Sweep slightly past 0%..100% and clamp to [0, 100] so crests enter and exit organically from viewport edges
    const sweep = -10 + progress * 120;
    const baseY = direction === "down" ? sweep : 100 - sweep;

    const edgePoints: string[] = [];
    for (let i = 0; i <= WAVE_POINTS; i++) {
      const ratio = i / WAVE_POINTS;
      const x = (ratio * 100).toFixed(2);
      const wave =
        Math.sin(ratio * Math.PI * 2.2 + phase) * 0.65 +
        Math.sin(ratio * Math.PI * 4.4 - phase * 1.35) * 0.35;
      const y = Math.max(0, Math.min(100, baseY + wave * amplitude)).toFixed(2);
      edgePoints.push(`${x}% ${y}%`);
    }

    const polygon =
      direction === "down"
        ? `polygon(0% 0%, 100% 0%, ${edgePoints.slice().reverse().join(", ")})`
        : `polygon(0% 100%, 100% 100%, ${edgePoints.slice().reverse().join(", ")})`;

    frames.push({
      clipPath: polygon,
      offset: linear,
    });
  }

  return frames;
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const transitioningRef = React.useRef(false);

  const isDark = mounted && resolvedTheme === "dark";

  const handleToggle = () => {
    const nextTheme = isDark ? "light" : "dark";
    const doc = document as DocumentWithViewTransition;
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    if (
      transitioningRef.current ||
      prefersReducedMotion ||
      typeof doc.startViewTransition !== "function"
    ) {
      setTheme(nextTheme);
      return;
    }

    transitioningRef.current = true;
    // Night descends downward; daylight rises upward
    const direction = nextTheme === "dark" ? "down" : "up";
    const keyframes = buildWaveKeyframes(direction);

    const transition = doc.startViewTransition(() => {
      document.documentElement.classList.remove("light", "dark");
      document.documentElement.classList.add(nextTheme);
      document.documentElement.style.colorScheme = nextTheme;
      flushSync(() => {
        setTheme(nextTheme);
      });
    });

    transition.ready
      .then(() => {
        document.documentElement.animate(keyframes, {
          duration: WAVE_DURATION_MS,
          easing: "linear",
          pseudoElement: "::view-transition-new(root)",
        });
      })
      .catch(() => {
        // Ignore if transition was skipped by browser
      });

    transition.finished
      .catch(() => {
        // Ignore abort errors
      })
      .finally(() => {
        transitioningRef.current = false;
      });
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted)] transition-transform duration-300 hover:bg-[var(--surface)] hover:text-[var(--foreground)] active:scale-90 cursor-pointer"
    >
      {mounted ? (
        isDark ? (
          <Sun className="h-[15px] w-[15px]" strokeWidth={1.75} />
        ) : (
          <Moon className="h-[15px] w-[15px]" strokeWidth={1.75} />
        )
      ) : (
        <span className="h-[15px] w-[15px]" aria-hidden="true" />
      )}
    </button>
  );
}
