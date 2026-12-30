/** Display model shared by the server projection and the workspace UI. */

export type StepStatus = "running" | "done" | "failed" | "stopped";

export interface ToolStep {
  kind: "tool";
  id: string;
  at?: number;
  tool: string;
  args: Record<string, unknown>;
  result?: string;
  status: StepStatus;
}

export interface TextStep {
  kind: "text";
  id: string;
  at?: number;
  text: string;
}

export type Item =
  | { kind: "user"; id: string; at?: number; text: string }
  | { kind: "agent"; id: string; at?: number; text: string; streaming?: boolean }
  | ToolStep
  | SpecialistItem;

export interface SpecialistItem {
  kind: "specialist";
  id: string;
  at?: number;
  agent: string;
  title: string;
  brief: string;
  status: StepStatus;
  endedAt?: number;
  note?: string;
  steps: Array<ToolStep | TextStep>;
}

export interface Objective {
  id: string;
  title: string;
  status: string;
  phase: string;
  priority: number | null;
  description: string;
  acceptance_criteria: string[];
  blocked_by: string[];
  mitre: string[];
  opsec: string;
  opsec_notes: string;
  c2_tier: string;
  outcome: string;
  notes: string;
  owner: string;
  /** Files that support the result, as paths below /workspace. */
  evidence: string[];
}

export interface Question {
  id: string;
  header: string;
  question: string;
  options: Array<{ label: string; description: string }>;
  multiSelect: boolean;
  allowOther: boolean;
}

export type RunMode = "plan" | "red" | "blue";

export interface ConversationSummary {
  id: string;
  title: string;
  mode: RunMode | null;
  status: string;
  updatedAt: string;
}

export interface ConversationView {
  items: Item[];
  objectives: Objective[];
  question: Question | null;
  canResume: boolean;
  /** Why the last run stopped, when it ended in an error. */
  failure: string | null;
  running: boolean;
  runId: string | null;
  /** The run that started last, also when it has ended. */
  lastRun: LastRun | null;
}

export interface LastRun { id: string; status: string; endedAt: string | null }

/** One server-sent update: changed items plus the full order of item ids. */
export interface ConversationUpdate {
  items: Item[];
  order: string[];
  objectives?: Objective[];
}

export interface WorkspaceStatus {
  conversations: ConversationSummary[];
  scopeReady: boolean;
  blueAvailable: boolean;
  /** Why new instructions are refused for this engagement, or null. */
  blocked: string | null;
  activeEngagement: string | null;
  /** Whether the agents ask before a risky action. */
  asks: boolean;
}
