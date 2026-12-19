"use client";

import { useSyncExternalStore } from "react";

/** Percent of the tab's own tempo. */
export const TAB_SPEEDS = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120] as const;
export interface TabPlayPrefs { countIn: boolean; metronome: boolean; speed: number }

const KEY = "diez:tab-play";
const EVENT = "diez:tab-play";
const DEFAULTS: TabPlayPrefs = { countIn: false, metronome: false, speed: 100 };

const subscribe = (fn: () => void) => {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", fn);
  };
};
const read = () => {
  try { return window.localStorage.getItem(KEY) ?? ""; } catch { return ""; }
};
function parse(raw: string): TabPlayPrefs {
  try {
    const v = JSON.parse(raw) as Partial<TabPlayPrefs>;
    return {
      countIn: v.countIn === true,
      metronome: v.metronome === true,
      speed: TAB_SPEEDS.find((s) => s === v.speed) ?? DEFAULTS.speed,
    };
  } catch {
    return DEFAULTS;
  }
}

/** Tab player switches, remembered across songs and shared by every tab on the page. */
export function useTabPlayPrefs(): [TabPlayPrefs, (next: Partial<TabPlayPrefs>) => void] {
  const prefs = parse(useSyncExternalStore(subscribe, read, () => ""));
  const set = (next: Partial<TabPlayPrefs>) => {
    try { window.localStorage.setItem(KEY, JSON.stringify({ ...parse(read()), ...next })); } catch {}
    window.dispatchEvent(new Event(EVENT));
  };
  return [prefs, set];
}
