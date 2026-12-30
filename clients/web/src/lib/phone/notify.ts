import { decode } from "./base64url";
import type { Sender } from "./send";

/** `unsupported` also holds for an iPhone outside the home-screen app. */
export type NotifyState = "unsupported" | "blocked" | "off" | "on";
/** What the browser offers, apart from the page so it can be tested. */
export interface Browser { permission: () => NotificationPermission; ask: () => Promise<NotificationPermission>; pushManager: () => Promise<PushManager> }
/** What the gateway knows: its key, and where it sends the notifications of this phone. */
export interface Server { key: string; endpoint: string | null }

const PATH = "/m/api/notifications";

/** Turns the notifications of this phone on and off, here and on the computer. */
export class Notify {
  readonly #browser: Browser | null;
  readonly #read: () => Promise<Server>;
  readonly #sender: Pick<Sender, "send">;

  constructor({ browser, read, sender }: { browser: Browser | null; read: () => Promise<Server>; sender: Pick<Sender, "send"> }) {
    this.#browser = browser;
    this.#read = read;
    this.#sender = sender;
  }

  async check(): Promise<NotifyState> {
    if (!this.#browser) return "unsupported";
    if (this.#browser.permission() !== "granted") return this.#browser.permission() === "denied" ? "blocked" : "off";
    const [{ endpoint }, subscription] = await Promise.all([this.#read(), this.#browser.pushManager().then((manager) => manager.getSubscription())]);
    if (!endpoint || !subscription) return "off";
    // A phone can replace its address at any time.
    if (endpoint !== subscription.endpoint) await this.#register(subscription);
    return "on";
  }

  /** Call this from a tap: an iPhone shows its question only then, so nothing may be waited for first. */
  async turnOn(): Promise<NotifyState> {
    if (!this.#browser) return "unsupported";
    if (await this.#browser.ask() !== "granted") return this.check();
    const [{ key }, manager] = await Promise.all([this.#read(), this.#browser.pushManager()]);
    // One made with an earlier key of the computer would stand in the way.
    await (await manager.getSubscription())?.unsubscribe();
    await this.#register(await manager.subscribe({ userVisibleOnly: true, applicationServerKey: decode(key) }));
    return "on";
  }

  async turnOff(): Promise<NotifyState> {
    if (!this.#browser) return "unsupported";
    await this.#sender.send(`${PATH}/off`, {});
    await (await (await this.#browser.pushManager()).getSubscription())?.unsubscribe();
    return "off";
  }

  async #register(subscription: PushSubscription): Promise<void> {
    const { keys } = subscription.toJSON();
    await this.#sender.send(PATH, { endpoint: subscription.endpoint, p256dh: keys?.p256dh, auth: keys?.auth });
  }
}

const READY_MS = 8000;

export function thisBrowser(): Browser | null {
  if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator)) return null;
  return {
    permission: () => Notification.permission,
    ask: () => Notification.requestPermission(),
    pushManager: async () => {
      const late = new Promise<never>((_, reject) => { setTimeout(() => reject(new Error("This browser did not start notifications. Open the app again.")), READY_MS); });
      return (await Promise.race([navigator.serviceWorker.ready, late])).pushManager;
    },
  };
}
