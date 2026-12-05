"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { siteConfig } from "@/config/site";
import { ThemeToggle } from "./ThemeToggle";
import {
  completeIntro,
  getIntroServerSnapshot,
  getIntroSnapshot,
  subscribeIntro,
} from "@/lib/introStore";

interface AvatarParticle {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  r: number;
  color: string;
  delay: number;
  phase: number;
}

const TOTAL_DURATION_MS = 3250;
const PROGRESS_END_MS = 2950;
const PARTICLE_START_MS = 1420;
const PARTICLE_DURATION_MS = 1120;
const SAFETY_TIMEOUT_MS = 6500;
const APPLE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

// Deterministic Lehmer PRNG for repeatable, clean particle dispersion
function createPrng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function buildAvatarParticles(
  img: HTMLImageElement,
  canvasWidth: number,
  canvasHeight: number
): { particles: AvatarParticle[]; radius: number; centerX: number; centerY: number } {
  const sampleGrid = canvasWidth < 640 ? 38 : 46;
  const offscreen = document.createElement("canvas");
  offscreen.width = sampleGrid;
  offscreen.height = sampleGrid;
  const offCtx = offscreen.getContext("2d", { willReadFrequently: true });

  const avatarDiameter = Math.min(canvasWidth * 0.44, canvasHeight * 0.3, 200);
  const radius = avatarDiameter / 2;
  const centerX = canvasWidth / 2;
  const centerY = canvasHeight * 0.4;

  if (!offCtx) {
    return { particles: [], radius, centerX, centerY };
  }

  // Center-crop image into square
  const srcSize = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const srcX = ((img.naturalWidth || img.width) - srcSize) / 2;
  const srcY = ((img.naturalHeight || img.height) - srcSize) / 2;
  offCtx.drawImage(img, srcX, srcY, srcSize, srcSize, 0, 0, sampleGrid, sampleGrid);

  const imageData = offCtx.getImageData(0, 0, sampleGrid, sampleGrid).data;
  const rand = createPrng(29);
  const particles: AvatarParticle[] = [];
  const step = avatarDiameter / sampleGrid;
  const halfGrid = sampleGrid / 2;
  const maxGridRadius = halfGrid - 0.5;

  for (let gy = 0; gy < sampleGrid; gy++) {
    for (let gx = 0; gx < sampleGrid; gx++) {
      const dx = gx + 0.5 - halfGrid;
      const dy = gy + 0.5 - halfGrid;
      const dist = Math.hypot(dx, dy);
      if (dist > maxGridRadius) continue;

      const idx = (gy * sampleGrid + gx) * 4;
      const r = imageData[idx];
      const g = imageData[idx + 1];
      const b = imageData[idx + 2];
      const a = imageData[idx + 3];
      if (a < 80) continue;

      const tx = centerX + dx * step;
      const ty = centerY + dy * step;

      // Radial explosion scatter around viewport center
      const angle = Math.atan2(dy, dx) + (rand() - 0.5) * 1.6;
      const spread = radius * (1.5 + rand() * 2.4);
      const sx = centerX + Math.cos(angle) * spread;
      const sy = centerY + Math.sin(angle) * spread * 0.78 - 18;

      const dotRadius = Math.max(1.35, step * 0.44);
      const normalizedDist = dist / maxGridRadius;
      const delay = normalizedDist * 0.16 + rand() * 0.1;

      particles.push({
        tx,
        ty,
        sx,
        sy,
        r: dotRadius,
        color: `rgb(${r}, ${g}, ${b})`,
        delay,
        phase: rand() * Math.PI * 2,
      });
    }
  }

  return { particles, radius, centerX, centerY };
}

function BootIntroStage({ onFinish }: { onFinish: () => void }) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const finishedRef = React.useRef(false);

  const triggerExit = React.useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onFinish();
  }, [onFinish]);

  // Clear pending HTML attribute immediately once overlay mounts and lock body scroll
  React.useEffect(() => {
    delete document.documentElement.dataset.bootIntro;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        triggerExit();
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    const endTimer = window.setTimeout(triggerExit, TOTAL_DURATION_MS);
    const safetyTimer = window.setTimeout(triggerExit, SAFETY_TIMEOUT_MS);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(endTimer);
      window.clearTimeout(safetyTimer);
    };
  }, [triggerExit]);

  // Canvas full-color pixel-dot avatar assembly engine
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let cancelled = false;
    const startTime = performance.now();

    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.src = siteConfig.avatar;

    const setupAndAnimate = () => {
      if (cancelled) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = window.innerWidth;
      const height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const { particles, radius, centerX, centerY } = buildAvatarParticles(
        img,
        width,
        height
      );

      const render = (now: number) => {
        if (cancelled) return;
        const elapsed = now - startTime;
        ctx.clearRect(0, 0, width, height);

        if (elapsed >= PARTICLE_START_MS) {
          const localElapsed = elapsed - PARTICLE_START_MS;
          const rawProgress = Math.min(1, localElapsed / PARTICLE_DURATION_MS);
          const fadeIn = Math.min(1, localElapsed / 260);
          const shimmer = localElapsed * 0.008;

          for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            const denom = Math.max(0.01, 1 - p.delay);
            const t = Math.max(0, Math.min(1, (rawProgress - p.delay) / denom));
            const inv = 1 - t;
            const eased = 1 - inv * inv * inv; // Cubic ease-out

            const wave = Math.sin(p.ty * 0.08 + shimmer + p.phase) * inv * 10;
            const x = p.sx + (p.tx - p.sx) * eased + wave;
            const y = p.sy + (p.ty - p.sy) * eased;
            const alpha = fadeIn * (0.35 + 0.65 * eased);

            ctx.globalAlpha = alpha;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(x, y, p.r * (0.7 + 0.3 * eased), 0, Math.PI * 2);
            ctx.fill();
          }

          // Subtle crisp hairline ring settling around the assembled circular avatar
          if (rawProgress > 0.78) {
            const ringAlpha = Math.min(1, (rawProgress - 0.78) / 0.22);
            const isDark = document.documentElement.classList.contains("dark");
            ctx.globalAlpha = ringAlpha * 0.22;
            ctx.strokeStyle = isDark ? "#f5f5f7" : "#1d1d1f";
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.arc(centerX, centerY, radius + 4, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }

        if (elapsed < TOTAL_DURATION_MS + 400) {
          rafId = window.requestAnimationFrame(render);
        }
      };

      rafId = window.requestAnimationFrame(render);
    };

    if (img.complete && img.naturalWidth > 0) {
      setupAndAnimate();
    } else {
      img.onload = setupAndAnimate;
    }

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  const cnChars = Array.from(siteConfig.name);
  const enChars = Array.from(siteConfig.englishName.toUpperCase());

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`${siteConfig.englishName} site introduction`}
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.03 }}
      transition={{ duration: 0.38, ease: APPLE_EASE }}
      className="fixed inset-0 z-[100] h-[100svh] overflow-hidden bg-[var(--background)] text-[var(--foreground)] select-none"
    >
      {/* Subtle Apple-calibrated ambient radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-[15%] opacity-80"
        style={{
          background:
            "radial-gradient(ellipse at 50% 44%, color-mix(in srgb, var(--accent) 8%, transparent) 0%, transparent 56%)",
        }}
      />

      {/* Top Chrome */}
      <div className="relative z-20 mx-auto flex h-16 max-w-[1160px] items-center justify-between px-6 sm:px-10">
        <span className="font-sans text-[11px] font-semibold tracking-[0.2em] uppercase text-[var(--foreground)]">
          {siteConfig.englishName}
          <span className="text-[var(--accent)]">.</span>
        </span>

        <div className="flex items-center gap-3">
          <ThemeToggle />
          <button
            type="button"
            onClick={triggerExit}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/80 px-3.5 font-mono text-[11px] tracking-[0.04em] text-[var(--muted)] backdrop-blur-md transition-colors hover:border-[var(--foreground)]/30 hover:text-[var(--foreground)] cursor-pointer"
          >
            <span>Skip</span>
            <ArrowUpRight className="h-3 w-3" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Main Animated Scene */}
      <div className="pointer-events-none absolute inset-0">
        {/* Full-color Pixel-Dot Avatar Canvas */}
        <canvas
          ref={canvasRef}
          aria-label={`Dot matrix portrait of ${siteConfig.englishName}`}
          className="absolute inset-0 h-full w-full"
        />

        {/* Stage 1: Stylized Symbol Ignition (!) */}
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center"
        >
          <div className="relative flex flex-col items-center justify-center">
            {/* Vertical Bar swinging upright then tipping out */}
            <motion.div
              initial={{ scaleY: 0, rotate: -145, opacity: 0, x: 0 }}
              animate={{
                scaleY: [0, 1, 1, 1],
                rotate: [-145, 0, 0, 92],
                x: [0, 0, 0, 44],
                opacity: [0, 1, 1, 0],
              }}
              transition={{
                duration: 0.82,
                times: [0, 0.38, 0.68, 1],
                delay: 0.16,
                ease: APPLE_EASE,
              }}
              style={{ transformOrigin: "50% 100%" }}
              className="h-11 w-2.5 rounded-full bg-gradient-to-b from-[var(--foreground)] via-[var(--foreground)] to-[var(--accent)]"
            />
            {/* Center Dot popping in, dropping, then shrinking out */}
            <motion.div
              initial={{ scale: 0, y: -22, opacity: 0 }}
              animate={{
                scale: [0, 1.1, 1, 1, 0],
                y: [-22, -22, 8, 8, 8],
                opacity: [0, 1, 1, 1, 0],
              }}
              transition={{
                duration: 0.92,
                times: [0, 0.26, 0.56, 0.78, 1],
                ease: APPLE_EASE,
              }}
              className="mt-1.5 h-3 w-3 rounded-full bg-[var(--foreground)]"
            />
          </div>
        </div>

        {/* Stage 2: 3D Perspective Name Unfold -> Glide Down Below Avatar */}
        <motion.div
          initial={{ y: 0, scale: 1 }}
          animate={{ y: 126, scale: 0.72 }}
          transition={{
            duration: 0.72,
            delay: 1.4,
            ease: APPLE_EASE,
          }}
          style={{ perspective: 900 }}
          className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center"
        >
          {/* Chinese Name in Noto Serif SC */}
          <div className="flex items-center justify-center gap-3 sm:gap-5">
            {cnChars.map((char, i) => {
              const centerOffset = (cnChars.length - 1) / 2 - i;
              return (
                <motion.span
                  key={`${char}-${i}`}
                  initial={{
                    opacity: 0,
                    y: 48,
                    x: centerOffset * 26,
                    rotateX: -92,
                    rotateZ: i % 2 === 0 ? -16 : 16,
                    filter: "blur(8px)",
                  }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    x: 0,
                    rotateX: 0,
                    rotateZ: 0,
                    filter: "blur(0px)",
                  }}
                  transition={{
                    duration: 0.65,
                    delay: 0.66 + i * 0.11,
                    ease: APPLE_EASE,
                  }}
                  className="inline-block font-serif text-[clamp(56px,11vw,112px)] font-semibold leading-none tracking-[0.06em] text-[var(--foreground)]"
                >
                  {char}
                </motion.span>
              );
            })}
          </div>

          {/* English Wordmark unfolding cleanly underneath */}
          <div className="mt-4 flex items-center justify-center">
            {enChars.map((char, i) => {
              const centerOffset = (enChars.length - 1) / 2 - i;
              return (
                <motion.span
                  key={`${char}-${i}`}
                  initial={{
                    opacity: 0,
                    y: 26,
                    x: centerOffset * 9,
                    rotateX: -85,
                    filter: "blur(5px)",
                  }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    x: 0,
                    rotateX: 0,
                    filter: "blur(0px)",
                  }}
                  transition={{
                    duration: 0.52,
                    delay: 0.84 + i * 0.04,
                    ease: APPLE_EASE,
                  }}
                  className={`inline-block font-sans text-[clamp(14px,2.4vw,22px)] font-medium tracking-[0.26em] text-[var(--muted)] ${
                    char === " " ? "w-3 sm:w-4" : ""
                  }`}
                >
                  {char === " " ? "\u00A0" : char}
                </motion.span>
              );
            })}
          </div>
        </motion.div>
      </div>

      {/* Bottom Corner Colophon */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 1.75, ease: APPLE_EASE }}
        className="pointer-events-none absolute right-0 bottom-7 left-0 z-20 mx-auto flex max-w-[1160px] items-center justify-between px-6 font-mono text-[10px] tracking-[0.14em] uppercase text-[var(--muted)] sm:px-10"
      >
        <span>ZHANGYI.ONLINE</span>
        <span>ZHUHAI, CN</span>
      </motion.div>

      {/* Bottom 2px Linear Progress Bar */}
      <div
        aria-hidden="true"
        className="absolute right-0 bottom-0 left-0 z-20 h-[2px] bg-[var(--border)]"
      >
        <motion.div
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: PROGRESS_END_MS / 1000, ease: "linear" }}
          style={{ transformOrigin: "left" }}
          className="h-full w-full bg-[var(--accent)]"
        />
      </div>
    </motion.div>
  );
}

export function BootIntro() {
  const { active, replayCount } = React.useSyncExternalStore(
    subscribeIntro,
    getIntroSnapshot,
    getIntroServerSnapshot
  );

  return (
    <AnimatePresence>
      {active && (
        <BootIntroStage key={`boot-intro-${replayCount}`} onFinish={completeIntro} />
      )}
    </AnimatePresence>
  );
}
