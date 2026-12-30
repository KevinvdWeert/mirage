import { Pencil, Trash2 } from "lucide-react";
import type { WaitingMessage } from "@/lib/phone/types";

interface Props { messages: WaitingMessage[]; busy: boolean; onChange: (message: WaitingMessage) => void; onDelete: (message: WaitingMessage) => void }

/** What was written while the agent worked. The computer sends it, also with this phone locked. */
export function Waiting({ messages, busy, onChange, onDelete }: Props) {
  if (!messages.length) return null;
  return (
    <ul className="m-queue" aria-label="Waiting messages">
      {messages.map((message) => (
        <li key={message.id} data-problem={message.problem !== null || undefined}>
          <div>
            <p>{message.text}</p>
            <small>{message.problem ?? "Waiting. Sent when the run ends."}</small>
          </div>
          <button type="button" aria-label="Change this message" disabled={busy} onClick={() => onChange(message)}><Pencil size={18} aria-hidden /></button>
          <button type="button" aria-label="Delete this message" disabled={busy} onClick={() => onDelete(message)}><Trash2 size={18} aria-hidden /></button>
        </li>
      ))}
    </ul>
  );
}
