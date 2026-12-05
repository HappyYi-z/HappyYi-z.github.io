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
  setIntroDocking,
  subscribeIntro,
} from "@/lib/introStore";

interface AvatarParticle {
  /** Normalized offset inside the avatar square in [-0.5, 0.5] */
  nx: number;
  ny: number;
  sx: number;
  sy: number;
  dotScale: number;
  color: string;
  delay: number;
  phase: number;
}

interface DockTargets {
  avatarCx: number;
  avatarCy: number;
  avatarDiameter: number;
  titleDx: number;
  titleDy: number;
}

const PARTICLE_START_MS = 1320;
const PARTICLE_GATHER_MS = 960;
const DOCK_START_MS = 2360;
const DOCK_DURATION_MS = 680;
const TOTAL_DURATION_MS = 3080;
const SAFETY_TIMEOUT_MS = 6500;
const APPLE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

// Matches Framer Motion's [0.16, 1, 0.3, 1] curve so avatar & title glide in locked harmony
function easeOutQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

function createPrng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function measureDockTargets(width: number, height: number): DockTargets {
  const avatarEl = document.querySelector<HTMLElement>("[data-hero-avatar='true']");
  const titleEl = document.querySelector<HTMLElement>("[data-hero-title='true']");

  let avatarCx = width / 2;
  let avatarCy = height * 0.36;
  let avatarDiameter = 92;

  if (avatarEl) {
    const rect = avatarEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      avatarCx = rect.left + rect.width / 2;
      avatarCy = rect.top + rect.height / 2;
      avatarDiameter = rect.width;
    }
  }

  let titleDx = 0;
  let titleDy = 0;

  if (titleEl) {
    const rect = titleEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      titleDx = rect.left + rect.width / 2 - width / 2;
      titleDy = rect.top + rect.height / 2 - height / 2;
    }
  }

  return { avatarCx, avatarCy, avatarDiameter, titleDx, titleDy };
}

function buildAvatarParticles(
  img: HTMLImageElement,
  canvasWidth: number,
  canvasHeight: number
): { particles: AvatarParticle[]; sampleGrid: number; showDiameter: number } {
  const sampleGrid = canvasWidth < 640 ? 38 : 46;
  const offscreen = document.createElement("canvas");
  offscreen.width = sampleGrid;
  offscreen.height = sampleGrid;
  const offCtx = offscreen.getContext("2d", { willReadFrequently: true });

  const showDiameter = Math.min(canvasWidth * 0.42, canvasHeight * 0.28, 192);
  const showRadius = showDiameter / 2;
  const centerX = canvasWidth / 2;
  const centerY = canvasHeight * 0.36;

  if (!offCtx) {
    return { particles: [], sampleGrid, showDiameter };
  }

  const srcSize = Math.min(
    img.naturalWidth || img.width,
    img.naturalHeight || img.height
  );
  const srcX = ((img.naturalWidth || img.width) - srcSize) / 2;
  const srcY = ((img.naturalHeight || img.height) - srcSize) / 2;
  offCtx.drawImage(img, srcX, srcY, srcSize, srcSize, 0, 0, sampleGrid, sampleGrid);

  const imageData = offCtx.getImageData(0, 0, sampleGrid, sampleGrid).data;
  const rand = createPrng(29);
  const particles: AvatarParticle[] = [];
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

      const nx = dx / sampleGrid;
      const ny = dy / sampleGrid;

      const angle = Math.atan2(dy, dx) + (rand() - 0.5) * 1.5;
      const spread = showRadius * (1.45 + rand() * 2.2);
      const sx = centerX + Math.cos(angle) * spread;
      const sy = centerY + Math.sin(angle) * spread * 0.78 - 14;

      const normalizedDist = dist / maxGridRadius;
      const delay = normalizedDist * 0.14 + rand() * 0.08;

      particles.push({
        nx,
        ny,
        sx,
        sy,
        dotScale: 0.44,
        color: `rgb(${r}, ${g}, ${b})`,
        delay,
        phase: rand() * Math.PI * 2,
      });
    }
  }

  return { particles, sampleGrid, showDiameter };
}

function BootIntroStage({
  phase,
  onDockStart,
  onFinish,
}: {
  phase: "playing" | "docking";
  onDockStart: () => void;
  onFinish: (reason: "seamless" | "skipped") => void;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const finishedRef = React.useRef(false);
  const [titlePose, setTitlePose] = React.useState<{
    x: number;
    y: number;
    scale: number;
  }>({ x: 0, y: 0, scale: 1.28 });

  const handleFinish = React.useCallback(
    (reason: "seamless" | "skipped") => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      onFinish(reason);
    },
    [onFinish]
  );

  // Schedule stage transitions, keyboard skip, and scroll lock
  React.useEffect(() => {
    delete document.documentElement.dataset.bootIntro;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        handleFinish("skipped");
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    // Move title down slightly to frame the showcase particle avatar
    const glideTimer = window.setTimeout(() => {
      setTitlePose({ x: 0, y: 122, scale: 0.92 });
    }, 1300);

    // Measure live Hero DOM slots and dock title + avatar seamlessly into place
    const dockTimer = window.setTimeout(() => {
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = window.innerHeight;
      const targets = measureDockTargets(vw, vh);
      setTitlePose({ x: targets.titleDx, y: targets.titleDy, scale: 1 });
      onDockStart();
    }, DOCK_START_MS);

    const endTimer = window.setTimeout(
      () => handleFinish("seamless"),
      TOTAL_DURATION_MS
    );
    const safetyTimer = window.setTimeout(
      () => handleFinish("skipped"),
      SAFETY_TIMEOUT_MS
    );

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(glideTimer);
      window.clearTimeout(dockTimer);
      window.clearTimeout(endTimer);
      window.clearTimeout(safetyTimer);
    };
  }, [handleFinish, onDockStart]);

  // Canvas full-color pixel-dot avatar gather -> sharpen-in-flight dock into live Hero avatar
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
      const width = document.documentElement.clientWidth || window.innerWidth;
      const height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const { particles, sampleGrid, showDiameter } = buildAvatarParticles(
        img,
        width,
        height
      );
      const showCx = width / 2;
      const showCy = height * 0.36;
      let dockTargets: DockTargets | null = null;

      const srcSize = Math.min(
        img.naturalWidth || img.width,
        img.naturalHeight || img.height
      );
      const srcX = ((img.naturalWidth || img.width) - srcSize) / 2;
      const srcY = ((img.naturalHeight || img.height) - srcSize) / 2;

      const render = (now: number) => {
        if (cancelled) return;
        const elapsed = now - startTime;
        ctx.clearRect(0, 0, width, height);

        if (elapsed >= PARTICLE_START_MS) {
          const localElapsed = elapsed - PARTICLE_START_MS;
          const gatherRaw = Math.min(1, localElapsed / PARTICLE_GATHER_MS);
          const fadeIn = Math.min(1, localElapsed / 240);
          const shimmer = localElapsed * 0.008;

          let dockEased = 0;
          if (elapsed >= DOCK_START_MS) {
            if (!dockTargets) {
              dockTargets = measureDockTargets(width, height);
            }
            const dockRaw = Math.min(
              1,
              (elapsed - DOCK_START_MS) / DOCK_DURATION_MS
            );
            dockEased = easeOutQuart(dockRaw);
          }

          const targetCx = dockTargets ? dockTargets.avatarCx : showCx;
          const targetCy = dockTargets ? dockTargets.avatarCy : showCy;
          const targetDiameter = dockTargets
            ? dockTargets.avatarDiameter
            : showDiameter;

          const curCx = showCx + (targetCx - showCx) * dockEased;
          const curCy = showCy + (targetCy - showCy) * dockEased;
          const curDiameter =
            showDiameter + (targetDiameter - showDiameter) * dockEased;
          const curRadius = curDiameter / 2;
          const step = curDiameter / sampleGrid;

          // Crossfade from pixel-dots into the crisp avatar image during the second half of docking
          const sharpenAlpha =
            dockEased <= 0.35 ? 0 : Math.min(1, (dockEased - 0.35) / 0.55);
          const particleAlphaScale = 1 - sharpenAlpha * 0.92;

          if (particleAlphaScale > 0.02) {
            for (let i = 0; i < particles.length; i++) {
              const p = particles[i];
              const denom = Math.max(0.01, 1 - p.delay);
              const t = Math.max(
                0,
                Math.min(1, (gatherRaw - p.delay) / denom)
              );
              const inv = 1 - t;
              const eased = 1 - inv * inv * inv;

              const tx = curCx + p.nx * curDiameter;
              const ty = curCy + p.ny * curDiameter;
              const wave =
                Math.sin(ty * 0.08 + shimmer + p.phase) * inv * 9 * (1 - dockEased);
              const x = p.sx + (tx - p.sx) * eased + wave;
              const y = p.sy + (ty - p.sy) * eased;
              const alpha =
                fadeIn * (0.35 + 0.65 * eased) * particleAlphaScale;

              ctx.globalAlpha = alpha;
              ctx.fillStyle = p.color;
              const dotR = Math.max(1.05, step * p.dotScale);
              ctx.beginPath();
              ctx.arc(x, y, dotR * (0.72 + 0.28 * eased), 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Crisp circular avatar image emerging seamlessly as it lands in the Hero slot
          if (sharpenAlpha > 0.01) {
            ctx.save();
            ctx.globalAlpha = sharpenAlpha;
            ctx.beginPath();
            ctx.arc(curCx, curCy, curRadius, 0, Math.PI * 2);
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(
              img,
              srcX,
              srcY,
              srcSize,
              srcSize,
              curCx - curRadius,
              curCy - curRadius,
              curDiameter,
              curDiameter
            );
            ctx.restore();
          }

          // Hairline ring matching Hero avatar's ring-1 ring-[var(--border-strong)]
          if (gatherRaw > 0.78) {
            const ringAlpha = Math.min(1, (gatherRaw - 0.78) / 0.22);
            const isDark = document.documentElement.classList.contains("dark");
            const ringOffset = 4 * (1 - dockEased);
            ctx.globalAlpha = ringAlpha * (isDark ? 0.18 : 0.14);
            ctx.strokeStyle = isDark ? "#ffffff" : "#000000";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(curCx, curCy, curRadius + ringOffset, 0, Math.PI * 2);
            ctx.stroke();
          }

          ctx.globalAlpha = 1;
        }

        if (elapsed < TOTAL_DURATION_MS + 250) {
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
  const isDocking = phase === "docking";

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`${siteConfig.englishName} site introduction`}
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: APPLE_EASE }}
      className="fixed inset-0 z-[100] h-[100svh] overflow-hidden text-[var(--foreground)] select-none"
    >
      {/* Background Curtain — dissolves smoothly during docking so the live homepage emerges underneath */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 1 }}
        animate={{ opacity: isDocking ? 0 : 1 }}
        transition={{ duration: 0.52, delay: isDocking ? 0.08 : 0, ease: APPLE_EASE }}
        className="pointer-events-none absolute inset-0 bg-[var(--background)]"
      >
        <div
          className="absolute -inset-[15%] opacity-80"
          style={{
            background:
              "radial-gradient(ellipse at 50% 44%, color-mix(in srgb, var(--accent) 8%, transparent) 0%, transparent 56%)",
          }}
        />
      </motion.div>

      {/* Top Chrome — fades cleanly as the real Navbar slides in */}
      <motion.div
        initial={{ opacity: 1, y: 0 }}
        animate={{ opacity: isDocking ? 0 : 1, y: isDocking ? -8 : 0 }}
        transition={{ duration: 0.35, ease: APPLE_EASE }}
        className="relative z-20 mx-auto flex h-16 max-w-[1160px] items-center justify-between px-6 sm:px-10"
      >
        <span className="font-sans text-[11px] font-semibold tracking-[0.2em] uppercase text-[var(--foreground)]">
          {siteConfig.englishName}
          <span className="text-[var(--accent)]">.</span>
        </span>

        <div className="flex items-center gap-3">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => handleFinish("skipped")}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/80 px-3.5 font-mono text-[11px] tracking-[0.04em] text-[var(--muted)] backdrop-blur-md transition-colors hover:border-[var(--foreground)]/30 hover:text-[var(--foreground)] cursor-pointer"
          >
            <span>Skip</span>
            <ArrowUpRight className="h-3 w-3" strokeWidth={1.75} />
          </button>
        </div>
      </motion.div>

      {/* Shared-Element Stage: Pixel-Dot Avatar Canvas + Exact-Matched Display Name */}
      <div className="pointer-events-none absolute inset-0">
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
            <motion.div
              initial={{ scaleY: 0, rotate: -145, opacity: 0, x: 0 }}
              animate={{
                scaleY: [0, 1, 1, 1],
                rotate: [-145, 0, 0, 92],
                x: [0, 0, 0, 44],
                opacity: [0, 1, 1, 0],
              }}
              transition={{
                duration: 0.78,
                times: [0, 0.38, 0.68, 1],
                delay: 0.14,
                ease: APPLE_EASE,
              }}
              style={{ transformOrigin: "50% 100%" }}
              className="h-11 w-2.5 rounded-full bg-gradient-to-b from-[var(--foreground)] via-[var(--foreground)] to-[var(--accent)]"
            />
            <motion.div
              initial={{ scale: 0, y: -22, opacity: 0 }}
              animate={{
                scale: [0, 1.1, 1, 1, 0],
                y: [-22, -22, 8, 8, 8],
                opacity: [0, 1, 1, 1, 0],
              }}
              transition={{
                duration: 0.88,
                times: [0, 0.26, 0.56, 0.78, 1],
                ease: APPLE_EASE,
              }}
              className="mt-1.5 h-3 w-3 rounded-full bg-[var(--foreground)]"
            />
          </div>
        </div>

        {/* Stage 2 -> Stage 3 Dock: Exact typographic match to HeroSection <h1> */}
        <motion.div
          initial={{ x: 0, y: 0, scale: 1.28 }}
          animate={{ x: titlePose.x, y: titlePose.y, scale: titlePose.scale }}
          transition={{
            duration: isDocking ? DOCK_DURATION_MS / 1000 : 0.68,
            ease: APPLE_EASE,
          }}
          style={{ perspective: 900 }}
          className="absolute inset-0 flex items-center justify-center px-6 text-center"
        >
          <div className="font-serif text-[56px] font-semibold leading-[1.12] tracking-[0.08em] text-[var(--foreground)] sm:text-[72px]">
            {cnChars.map((char, i) => {
              const centerOffset = (cnChars.length - 1) / 2 - i;
              return (
                <motion.span
                  key={`${char}-${i}`}
                  initial={{
                    opacity: 0,
                    y: 44,
                    x: centerOffset * 22,
                    rotateX: -92,
                    rotateZ: i % 2 === 0 ? -14 : 14,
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
                    duration: 0.62,
                    delay: 0.62 + i * 0.1,
                    ease: APPLE_EASE,
                  }}
                  className="inline-block"
                >
                  {char}
                </motion.span>
              );
            })}
          </div>
        </motion.div>

        {/* Companion English Wordmark — glides underneath during showcase, then hands off to Hero subtitle */}
        <motion.div
          initial={{ y: 58, opacity: 1 }}
          animate={{
            y: isDocking ? 186 : titlePose.y > 0 ? 182 : 58,
            opacity: isDocking ? 0 : 1,
          }}
          transition={{ duration: isDocking ? 0.32 : 0.68, ease: APPLE_EASE }}
          style={{ perspective: 900 }}
          className="absolute inset-0 flex items-center justify-center px-6 text-center"
        >
          <div className="flex items-center justify-center">
            {enChars.map((char, i) => {
              const centerOffset = (enChars.length - 1) / 2 - i;
              return (
                <motion.span
                  key={`${char}-${i}`}
                  initial={{
                    opacity: 0,
                    y: 22,
                    x: centerOffset * 8,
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
                    duration: 0.5,
                    delay: 0.8 + i * 0.036,
                    ease: APPLE_EASE,
                  }}
                  className={`inline-block font-sans text-[clamp(13px,2vw,18px)] font-medium tracking-[0.26em] text-[var(--muted)] ${
                    char === " " ? "w-2.5 sm:w-3.5" : ""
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
        animate={{ opacity: isDocking ? 0 : 1, y: isDocking ? 8 : 0 }}
        transition={{
          duration: isDocking ? 0.3 : 0.45,
          delay: isDocking ? 0 : 1.55,
          ease: APPLE_EASE,
        }}
        className="pointer-events-none absolute right-0 bottom-7 left-0 z-20 mx-auto flex max-w-[1160px] items-center justify-between px-6 font-mono text-[10px] tracking-[0.14em] uppercase text-[var(--muted)] sm:px-10"
      >
        <span>ZHANGYI.ONLINE</span>
        <span>ZHUHAI, CN</span>
      </motion.div>

      {/* Bottom 2px Linear Progress Bar */}
      <motion.div
        aria-hidden="true"
        animate={{ opacity: isDocking ? 0 : 1 }}
        transition={{ duration: 0.35, ease: APPLE_EASE }}
        className="absolute right-0 bottom-0 left-0 z-20 h-[2px] bg-[var(--border)]"
      >
        <motion.div
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: DOCK_START_MS / 1000, ease: "linear" }}
          style={{ transformOrigin: "left" }}
          className="h-full w-full bg-[var(--accent)]"
        />
      </motion.div>
    </motion.div>
  );
}

export function BootIntro() {
  const { phase, replayCount } = React.useSyncExternalStore(
    subscribeIntro,
    getIntroSnapshot,
    getIntroServerSnapshot
  );

  return (
    <AnimatePresence>
      {phase !== "done" && (
        <BootIntroStage
          key={`boot-intro-${replayCount}`}
          phase={phase}
          onDockStart={setIntroDocking}
          onFinish={completeIntro}
        />
      )}
    </AnimatePresence>
  );
}
