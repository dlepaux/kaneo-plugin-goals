import { type ReactNode, useEffectEvent, useLayoutEffect, useRef } from "react";
import { collapseOut, expandIn } from "./presence.js";

type PresenceProps = {
  leaving: boolean;
  // Open from no height on arrival; false for what the page first shows.
  appear: boolean;
  onExited: () => void;
  className?: string;
  children: ReactNode;
};

export function Presence({ leaving, appear, onExited, className, children }: PresenceProps) {
  const ref = useRef<HTMLDivElement>(null);
  const exited = useEffectEvent(onExited);
  const appeared = useRef(appear);
  useLayoutEffect(() => {
    if (appeared.current && ref.current) expandIn(ref.current);
  }, []);
  useLayoutEffect(() => {
    if (!leaving || !ref.current) return;
    return collapseOut(ref.current, () => exited());
  }, [leaving]);
  return (
    <div ref={ref} className={className} data-leaving={leaving || undefined}>
      {children}
    </div>
  );
}

// A number that counts to its new value instead of jumping. The text is
// written here alone, never by React, so the count and React never fight over
// the same text node.
export function Count({ value, suffix = "", className }: { value: number; suffix?: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current ?? value;
    shown.current = value;
    const write = (n: number) => {
      el.textContent = `${n}${suffix}`;
    };
    if (from === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      write(value);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 750);
      write(Math.round(from + (value - from) * (1 - (1 - p) ** 3)));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, suffix]);
  return <span ref={ref} className={className ?? "kpg-n"} />;
}
