import type { ConversationSummary, Objective, Question, StepStatus, TextStep, ToolStep } from "@/lib/workspace-run/types";

/** What the gateway in clients/remote answers. Its `views.ts` decides what is in here. */

/** A tool step without its output, which follows when the operator asks for it. */
export interface ToolLine extends Omit<ToolStep, "result"> { hasOutput?: boolean }
export interface SpecialistLine {
  kind: "specialist"; id: string; at?: number; agent: string; title: string; status: StepStatus; endedAt?: number; note?: string;
  /** How many steps there are, and the one that runs now or was the last. */
  steps: number; activity: ToolLine | TextStep | null;
}
export type Line =
  | { kind: "user"; id: string; at?: number; text: string }
  | { kind: "agent"; id: string; at?: number; text: string; streaming?: boolean }
  | ToolLine
  | SpecialistLine;

export interface Page { items: Line[]; more: boolean }
export interface Snapshot extends Page { objectives: Objective[]; question: Question | null; canResume: boolean; failure: string | null; running: boolean; runId: string | null }
export interface Update extends Page { order: string[]; objectives?: Objective[] }

/** `runId` is null when its agents do not know the switch for a whole run. */
export interface Approval { id: string; runId: string | null; tool: string; agent: string; reason: string; createdAt: number; expiresAt: number; args: Array<{ name: string; value: string }> }
/** Written while the agent worked. `problem` says why it does not go out by itself. */
export interface WaitingMessage { id: string; conversation: string; text: string; at: number; problem: string | null }
/** `waiting` is missing when the gateway is older than this page. */
export interface EngagementStatus { conversations: ConversationSummary[]; scopeReady: boolean; blocked: string | null; activeEngagement: string | null; asks: boolean; waiting?: WaitingMessage[] }
export interface EngagementRow { id: string; name: string; status: string; target: string; updatedAt: string }
export type Session = { state: "none" | "waiting" } | { state: "paired"; name: string };

export type StepDetails = { tool: string; status: StepStatus; result?: string; args: Array<{ name: string; value: string }> };
export type SpecialistDetails = { brief: string; steps: Array<ToolLine | TextStep> };
