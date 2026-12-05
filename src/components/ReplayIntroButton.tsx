"use client";

import { usePathname, useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { replayIntro } from "@/lib/introStore";

export function ReplayIntroButton() {
  const pathname = usePathname();
  const router = useRouter();

  const handleReplay = () => {
    if (pathname !== "/") {
      router.push("/");
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    replayIntro();
  };

  return (
    <button
      type="button"
      onClick={handleReplay}
      className="inline-flex items-center gap-1.5 text-[12px] text-[var(--muted)] transition-colors hover:text-[var(--foreground)] cursor-pointer"
    >
      <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
      <span>Replay intro</span>
    </button>
  );
}
