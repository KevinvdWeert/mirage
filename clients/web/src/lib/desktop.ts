"use client";

import { useSyncExternalStore } from "react";

export interface Desktop {
  chooseEngagement(): Promise<void>;
  openSettings(): Promise<void>;
  /** Missing in a desktop app that was not restarted after an update. */
  saveReport?(engagementId: string): Promise<{ saved: string } | { cancelled: true } | { error: string }>;
}

const never = () => () => {};

/** The bridge of the desktop app; null in a browser. */
export const useDesktop = () => useSyncExternalStore(never, () => (window as { mirage?: Desktop }).mirage ?? null, () => null);
