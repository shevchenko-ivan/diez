"use client";

import { useSyncExternalStore } from "react";

// Written only when the visitor presses «Акорди», so a stored value is their own choice.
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
  try { return window.localStorage.getItem(KEY) === "on"; } catch { return false; }
};

/** Chord names over tabs: hidden until the visitor switches them on. */
export function useTabChords(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, read, () => false);
  const set = (next: boolean) => {
    try { window.localStorage.setItem(KEY, next ? "on" : "off"); } catch {}
    window.dispatchEvent(new Event(EVENT));
  };
  return [on, set];
}
