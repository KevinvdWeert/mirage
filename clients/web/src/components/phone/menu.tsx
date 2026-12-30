"use client";

import type { EngagementRow, EngagementStatus } from "@/lib/phone/types";
import type { Usage } from "@/lib/usage";
import { clockTime, type Notifications, usePasskey, useRead } from "./hooks";
import { isApple, isInstalled } from "./pairing";

const count = (value: number) => value.toLocaleString("en", { notation: "compact", maximumFractionDigits: 1 });
const STATUS: Record<string, string> = { busy: "running", interrupted: "waiting for you" };
const day = (at: string | number) => new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
const today = (at: number) => new Date(at).toDateString() === new Date().toDateString();

function NotificationSetting({ notifications: { state, problem, busy, turnOn, turnOff } }: { notifications: Notifications }) {
  return (
    <>
      <h2>Notifications</h2>
      <p className="ws-empty">{state === "unsupported"
        ? isApple() && !isInstalled() ? "Open Mirage from your home screen to get notifications." : "This browser cannot show notifications."
        : state === "blocked" ? "Notifications of Mirage are blocked. Allow them in the settings of your phone."
          : state === "on" ? "You get one when the agent needs you, and when a run ends."
            : "Get one when the agent needs you, and when a run ends. It never names a target or finding."}</p>
      {(state === "on" || state === "off") && <button type="button" className="ws-pill m-notify" disabled={busy} onClick={state === "on" ? turnOff : turnOn}>{state === "on" ? "Turn off" : "Turn on notifications"}</button>}
      {problem && <p className="ws-failure" role="alert">{problem}</p>}
    </>
  );
}

function PasskeySetting({ onUnpaired }: { onUnpaired: () => void }) {
  const { state, problem, busy, add } = usePasskey(onUnpaired);
  return (
    <>
      <h2>Face or fingerprint</h2>
      <p className="ws-empty">{state === "unsupported" ? "This browser cannot ask for a face or fingerprint."
        : state === "on" ? "Mirage asks for it before you send, answer, resume or allow something, when the last time was over 15 minutes ago. Stop and Deny always work."
          : "Add a passkey, and only you can steer the agent with this phone. You can always stop a run or deny an action without it."}</p>
      {state === "off" && <button type="button" className="ws-pill m-notify" disabled={busy} onClick={add}>Add a passkey</button>}
      {problem && <p className="ws-failure" role="alert">{problem}</p>}
    </>
  );
}

/** Choose what to follow, and see what is left of the limits. */
export function Menu({ phone, notifications, engagement, conversation, engagements, status, onUnpaired, onEngagement, onConversation }: {
  phone: string; notifications: Notifications; engagement: string; conversation: string | null; engagements: EngagementRow[]; status: EngagementStatus | null; onUnpaired: () => void;
  onEngagement: (id: string) => void; onConversation: (id: string) => void;
}) {
  const { data: usage, failed } = useRead<Usage>("/m/api/usage", onUnpaired);
  const tokens = usage?.engagements.find(({ id }) => id === engagement);
  return (
    <div className="ws-doc">
      <h2>Conversations</h2>
      <div className="ws-conversations">
        {status?.conversations.length === 0 && <p className="ws-empty">No conversations yet. Start the first one on the computer.</p>}
        {status?.conversations.map((entry) => (
          <button key={entry.id} type="button" aria-current={entry.id === conversation || undefined} onClick={() => onConversation(entry.id)}>
            <span>{entry.title}</span>
            <small>{[entry.mode && entry.mode.charAt(0).toUpperCase() + entry.mode.slice(1), STATUS[entry.status], day(entry.updatedAt)].filter(Boolean).join(" · ")}</small>
          </button>
        ))}
      </div>
      <h2>Engagements</h2>
      <div className="ws-conversations">
        {engagements.map((entry) => (
          <button key={entry.id} type="button" aria-current={entry.id === engagement || undefined} onClick={() => onEngagement(entry.id)}>
            <span>{entry.name}</span>
            <small>{[entry.name === status?.activeEngagement && "Active", entry.target].filter(Boolean).join(" · ")}</small>
          </button>
        ))}
      </div>
      <NotificationSetting notifications={notifications} />
      <PasskeySetting onUnpaired={onUnpaired} />
      <h2>Usage</h2>
      {!usage ? <p className="ws-empty">{failed ? "The usage could not be loaded." : "Loading"}</p> : <>
        {usage.limits?.windows.map((window) => (
          <div key={window.key} className="m-limit">
            <div><span>{window.name}</span><span>{Math.round(window.used * 100)}% used{window.resetsAt !== null && `, resets ${today(window.resetsAt) ? clockTime(window.resetsAt) : day(window.resetsAt)}`}</span></div>
            <div className="ws-meter" data-level={window.used >= 1 ? "full" : window.used >= 0.8 ? "high" : undefined}><span style={{ width: `${Math.min(100, window.used * 100)}%` }} /></div>
          </div>
        ))}
        {!usage.limits && <p className="ws-empty">The limits of the plan are not known yet.</p>}
        {tokens && <p className="ws-empty">This engagement: {count(tokens.written)} tokens written, {count(tokens.read)} read.</p>}
      </>}
      <p className="ws-empty m-foot">This phone is paired as {phone}. Remove it in the settings on the computer.</p>
    </div>
  );
}
