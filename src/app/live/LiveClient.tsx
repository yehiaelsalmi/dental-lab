"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// Reloads the board's data every few seconds (no full page reload).
export function LiveRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}

function now() {
  const d = new Date();
  return {
    time: d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Cairo" }),
    date: d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Cairo" }),
  };
}

export function LiveClock() {
  const [t, setT] = useState<{ time: string; date: string } | null>(null);
  useEffect(() => {
    const tick = () => setT(now());
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="text-right">
      <p className="text-[4vh] font-bold leading-none tabular-nums">{t?.time ?? ""}</p>
      <p className="mt-1 text-[1.8vh] text-slate-400">{t?.date ?? ""}</p>
    </div>
  );
}

// A list taller than its panel scrolls slowly by itself, then starts again.
export function AutoScroll({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let pause = 0;
    const id = setInterval(() => {
      if (el.scrollHeight <= el.clientHeight + 2) return;
      if (pause > 0) {
        pause -= 1;
        return;
      }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) {
        pause = 60; // wait ~3 s at the bottom, then back to the top
        el.scrollTop = 0;
        return;
      }
      el.scrollTop += 1;
    }, 50);
    return () => clearInterval(id);
  }, []);
  return (
    <div ref={box} className="min-h-0 flex-1 overflow-hidden">
      {children}
    </div>
  );
}
