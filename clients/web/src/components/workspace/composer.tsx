"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Play, Square, X } from "lucide-react";
import type { ConversationView, RunMode } from "@/lib/workspace-run/types";

interface ComposerProps {
  view: ConversationView | null;
  /** Text to start with. The operator still has to send it. */
  draft?: string;
  mode: RunMode;
  activity: string;
  blocked: string | null;
  busy: boolean;
  error: string | null;
  onDismissError: () => void;
  onRun: (action: "message" | "answer" | "resume", value?: string | string[]) => Promise<boolean>;
  onStop: () => void;
}

function QuestionForm({ question, disabled, onAnswer }: {
  question: NonNullable<ConversationView["question"]>; disabled: boolean; onAnswer: (value: string | string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const freeText = question.allowOther || question.options.length === 0;

  function choose(label: string) {
    if (!question.multiSelect) onAnswer(label);
    else setPicked((current) => (current.includes(label) ? current.filter((entry) => entry !== label) : [...current, label]));
  }
  const extra = other.trim();
  const answer = question.multiSelect ? [...picked, ...(extra ? [extra] : [])] : extra;

  return (
    <form className="ws-composer ws-question" onSubmit={(event) => { event.preventDefault(); if (answer.length) onAnswer(answer); }}>
      {question.header && <span className="ws-eyebrow">{question.header}</span>}
      <p>{question.question}</p>
      <div className="ws-options">
        {question.options.map((option) => (
          <button key={option.label} type="button" disabled={disabled} className="ws-option"
            aria-pressed={question.multiSelect ? picked.includes(option.label) : undefined} onClick={() => choose(option.label)}>
            <strong>{option.label}</strong>
            {option.description && <span>{option.description}</span>}
          </button>
        ))}
      </div>
      {(freeText || question.multiSelect) && (
        <div className="ws-answer">
          {freeText && <input value={other} onChange={(event) => setOther(event.target.value)} aria-label="Your own answer" placeholder="Your own answer" disabled={disabled} />}
          <button type="submit" className="ws-send" aria-label="Send answer" disabled={disabled || !answer.length}><ArrowUp size={18} aria-hidden /></button>
        </div>
      )}
    </form>
  );
}

export function Composer({ view, draft = "", mode, activity, blocked, busy, error, onDismissError, onRun, onStop }: ComposerProps) {
  const [text, setText] = useState(draft);
  const input = useRef<HTMLTextAreaElement>(null);
  const running = view?.running ?? false;

  // A prepared text is there to be checked first.
  useEffect(() => { if (draft) input.current?.focus(); }, [draft]);
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 220)}px`;
  }, [text]);

  async function send() {
    const value = text.trim();
    if (!value || running || busy || blocked) return;
    // Keep the draft when the instruction was refused.
    if (await onRun("message", value)) setText("");
  }

  return (
    <div className="ws-dock">
      {error && (
        <div className="ws-notice" role="alert">
          <span>{error}</span>
          <button type="button" className="ws-icon" aria-label="Dismiss" onClick={onDismissError}><X size={15} aria-hidden /></button>
        </div>
      )}
      {view?.failure && !error && <div className="ws-notice" role="alert"><span>{view.failure}</span></div>}
      {running && <div className="ws-activity" role="status"><span className="ws-orb" aria-hidden /><span>{activity}</span></div>}
      {view?.question && !blocked ? (
        <QuestionForm key={view.question.id} question={view.question} disabled={busy} onAnswer={(value) => void onRun("answer", value)} />
      ) : (
        <form className="ws-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
          <textarea ref={input} rows={2} value={text} disabled={Boolean(blocked)} aria-label="Instruction for the agent"
            placeholder={blocked ?? (running ? "The agent is working. You can write your next instruction here." : mode === "plan" ? "Describe what you want to test" : mode === "blue" ? "Ask Blue how to detect or prevent something" : "Give the agent an instruction")}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
            }} />
          <div className="ws-composer-actions">
            {view?.canResume && !blocked && (
              <button type="button" className="ws-pill" disabled={busy} onClick={() => void onRun("resume")}><Play size={14} aria-hidden /> Resume run</button>
            )}
            {running ? (
              <button type="button" className="ws-send" aria-label="Stop the run" title="Stop the run" disabled={busy} onClick={onStop}><Square size={15} aria-hidden /></button>
            ) : (
              <button type="submit" className="ws-send" aria-label="Send" disabled={busy || Boolean(blocked) || !text.trim()}><ArrowUp size={18} aria-hidden /></button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
