"use client";

import { useSyncExternalStore } from "react";

const KEY = "diez:tab-chords";
const EVENT = "diez:tab-chords";

const subscribe = (fn: () => void) => {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", fn);
  };
};
const read = () => {
  try { return window.localStorage.getItem(KEY) !== "off"; } catch { return true; }
};

/** Chord names over tabs: shown unless the visitor switched them off. */
export function useTabChords(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, read, () => true);
  const set = (next: boolean) => {
    try { window.localStorage.setItem(KEY, next ? "on" : "off"); } catch {}
    window.dispatchEvent(new Event(EVENT));
  };
  return [on, set];
}
