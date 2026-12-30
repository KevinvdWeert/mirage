"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { aboveKeyboard } from "@/lib/phone/keyboard";
import { Live } from "@/lib/phone/live";
import { Notify, type NotifyState, type Server, thisBrowser } from "@/lib/phone/notify";
import { Passkey, type PasskeyInfo, type PasskeyState, thisDevice } from "@/lib/phone/passkey";
import { formatPlace, parsePlace, type Place } from "@/lib/phone/place";
import { read, Sender, Unpaired } from "@/lib/phone/send";

const onHash = (change: () => void) => { addEventListener("hashchange", change); return () => removeEventListener("hashchange", change); };

/** Where the operator is in the app, and how to go elsewhere. */
export function usePlace() {
  const hash = useSyncExternalStore(onHash, () => location.hash, () => "");
  const place = useMemo(() => parsePlace(hash), [hash]);
  /** `keep` adds a step, so the back button of the phone returns here. */
  const go = useCallback((change: Partial<Place>, keep = false) => {
    const next = formatPlace({ ...parsePlace(location.hash), ...change });
    if (keep) location.hash = next;
    else location.replace(next);
  }, []);
  const back = useCallback(() => { if (history.length > 1) history.back(); else go({ open: null }); }, [go]);
  return { place, go, back };
}

/** Follow one conversation while the app is on screen. */
export function useLive(engagement: string, conversation: string | null, onUnpaired: () => void) {
  const live = useMemo(() => new Live(engagement, conversation), [engagement, conversation]);
  useEffect(() => {
    const look = () => { if (document.visibilityState === "visible") live.wake(); else live.sleep(); };
    const online = () => { if (document.visibilityState === "visible") live.wake(); };
    const offline = () => live.lost();
    live.start(onUnpaired);
    if (document.visibilityState !== "visible") live.sleep();
    document.addEventListener("visibilitychange", look);
    addEventListener("online", online);
    addEventListener("offline", offline);
    return () => {
      live.stop();
      document.removeEventListener("visibilitychange", look);
      removeEventListener("online", online);
      removeEventListener("offline", offline);
    };
  }, [live, onUnpaired]);
  return { live, state: useSyncExternalStore(live.subscribe, live.getState, live.getState) };
}

/** Something that is on or off, and what went wrong when the operator changed it. `state` is null until it is known. */
function useSwitch<S>(onUnpaired: () => void) {
  const [state, setState] = useState<S | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (step: () => Promise<S>, tapped: boolean) => {
    if (tapped) { setBusy(true); setProblem(null); }
    try {
      setState(await step());
    } catch (error) {
      if (error instanceof Unpaired) onUnpaired();
      else if (tapped) setProblem(error instanceof Error ? error.message : "Something went wrong.");
    }
    if (tapped) setBusy(false);
  }, [onUnpaired]);
  return { state, problem, busy, run };
}

/** The notifications of this phone. */
export function useNotify(onUnpaired: () => void) {
  const notify = useMemo(() => new Notify({ browser: typeof window === "undefined" ? null : thisBrowser(), read: () => read<Server>("/m/api/notifications"), sender: new Sender() }), []);
  const { state, problem, busy, run } = useSwitch<NotifyState>(onUnpaired);
  useEffect(() => {
    // The operator can change the permission in the settings of the phone meanwhile.
    const check = () => { if (document.visibilityState === "visible") void run(() => notify.check(), false); };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [notify, run]);
  return { state, problem, busy, turnOn: () => void run(() => notify.turnOn(), true), turnOff: () => void run(() => notify.turnOff(), true) };
}
export type Notifications = ReturnType<typeof useNotify>;

/** The face or finger check of this phone. `onDone` runs after a check that worked. */
export function usePasskey(onUnpaired: () => void, onDone: () => void = () => {}) {
  const passkey = useMemo(() => new Passkey({ device: thisDevice(), read: () => read<PasskeyInfo>("/m/api/passkey"), sender: new Sender() }), []);
  const { state, problem, busy, run } = useSwitch<PasskeyState>(onUnpaired);
  useEffect(() => { void run(() => passkey.check(), true); }, [passkey, run]);
  return {
    state, problem, busy,
    add: () => void run(() => passkey.add(), true),
    confirm: () => void run(async () => { await passkey.confirm(); onDone(); return "on"; }, true),
  };
}

/** Load something while it is on screen; null waits. What was loaded stays until there is an answer. */
export function useRead<T>(path: string | null, onUnpaired: () => void, everyMs?: number): { data: T | null; failed: boolean } {
  const [loaded, setLoaded] = useState<{ path: string; data: T | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!path) return;
    let current = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      read<T>(path).then((data) => { if (current) setLoaded({ path, data, failed: false }); }, (error: unknown) => {
        if (!current) return;
        if (error instanceof Unpaired) onUnpaired();
        else setLoaded((last) => ({ path, data: last?.path === path ? last.data : null, failed: true }));
      });
    };
    load();
    const timer = everyMs ? setInterval(load, everyMs) : undefined;
    document.addEventListener("visibilitychange", load);
    return () => { current = false; clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [path, onUnpaired, everyMs]);
  return loaded?.path === path ? loaded : { data: null, failed: false };
}

const isTyping = () => document.activeElement?.matches("input, textarea") ?? false;

/** Keep the page above the keyboard. An iPhone does not make the page smaller for it. */
export function useKeyboard(root: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    let tallest = 0;
    let open = false;
    const fit = () => {
      const page = root.current;
      if (!page || view.scale > 1.01) return; // Zoomed in by hand.
      tallest = Math.max(tallest, view.height);
      const place = aboveKeyboard({ height: view.height, top: view.offsetTop, tallest, typing: isTyping() });
      if (place) {
        page.style.setProperty("--m-height", `${place.height}px`);
        page.style.setProperty("--m-top", `${place.top}px`);
      } else {
        page.style.removeProperty("--m-height");
        page.style.removeProperty("--m-top");
        // An iPhone can leave the page shifted, and then taps land next to the buttons.
        if (open) scrollTo(0, 0);
      }
      open = place !== null;
      page.toggleAttribute("data-keyboard", open);
    };
    const turned = () => { tallest = 0; fit(); };
    // The next field may get the focus right after this one lost it.
    const left = () => setTimeout(fit);
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    document.addEventListener("focusout", left);
    screen.orientation?.addEventListener("change", turned);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      document.removeEventListener("focusout", left);
      screen.orientation?.removeEventListener("change", turned);
    };
  }, [root]);
}

/** False for a moment after something appears, so a tap meant for what was there before does not land on it. */
export function useSettled(): boolean {
  const [settled, setSettled] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { timer.current = setTimeout(() => setSettled(true), 600); return () => clearTimeout(timer.current); }, []);
  return settled;
}

export const clockTime = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
