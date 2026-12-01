// Keeps a removed item on the page until its exit animation ends, so a goal
// leaving Now collapses instead of vanishing.

import { useLayoutEffect, useReducer, useRef } from "react";

export type Entry<T> = { key: string; item: T; leaving: boolean };

// The new items in their order, with each item that left kept at the place it
// had, after the entry that preceded it. Running it again on its own output
// with the same items changes nothing.
export function mergePresence<T>(
  previous: readonly Entry<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
): Entry<T>[] {
  const next: Entry<T>[] = items.map((item) => ({ key: keyOf(item), item, leaving: false }));
  const present = new Set(next.map((e) => e.key));
  let anchor: string | null = null;
  for (const old of previous) {
    if (present.has(old.key)) {
      anchor = old.key;
      continue;
    }
    const at = anchor === null ? -1 : next.findIndex((e) => e.key === anchor);
    const gone: Entry<T> = { key: old.key, item: old.item, leaving: true };
    next.splice(at + 1, 0, gone);
    anchor = old.key;
  }
  return next;
}

export function removeEntry<T>(entries: readonly Entry<T>[], key: string): Entry<T>[] {
  return entries.filter((e) => !(e.key === key && e.leaving));
}

export function usePresence<T>(items: readonly T[], keyOf: (item: T) => string): [Entry<T>[], (key: string) => void] {
  const entries = useRef<Entry<T>[]>([]);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // The last committed list, read during render on purpose: what is leaving
  // is derived from it, and it is written only after a commit.
  const merged = mergePresence(entries.current, items, keyOf);
  useLayoutEffect(() => {
    entries.current = merged;
  });
  const done = (key: string) => {
    entries.current = removeEntry(entries.current, key);
    rerender();
  };
  return [merged, done];
}

const EASE = "cubic-bezier(.2,.8,.2,1)";
const EASE_IO = "cubic-bezier(.65,0,.35,1)";

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Opens the element from no height, as a new row arriving.
export function expandIn(el: HTMLElement): void {
  if (reducedMotion()) return;
  const height = el.scrollHeight;
  el.animate(
    [
      { height: "0px", opacity: 0, transform: "translateY(-6px)", overflow: "hidden" },
      { height: `${height}px`, opacity: 1, transform: "translateY(0)", overflow: "hidden" },
    ],
    { duration: 560, easing: EASE },
  );
}

// Closes the element to no height, then calls done.
export function collapseOut(el: HTMLElement, done: () => void): () => void {
  if (reducedMotion()) {
    done();
    return () => undefined;
  }
  const animation = el.animate(
    [
      { height: `${el.offsetHeight}px`, opacity: 1, overflow: "hidden" },
      { height: "0px", opacity: 0, overflow: "hidden" },
    ],
    { duration: 520, easing: EASE_IO, fill: "forwards" },
  );
  animation.onfinish = done;
  return () => {
    animation.onfinish = null;
    animation.cancel();
  };
}
