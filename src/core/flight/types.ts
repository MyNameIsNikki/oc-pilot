export type FlightEventKind =
  | "session.start"
  | "command.start"
  | "command.end"
  | "file.checkpoint"
  | "gate.result"
  | "approval"
  | "note"
  | "session.end";

export interface FlightEvent {
  seq: number;
  ts: string;
  kind: FlightEventKind;
  prev: string;
  hash: string;
  payload: Record<string, unknown>;
}

export interface FlightMeta {
  id: string;
  name: string;
  startedAt: string;
  cwd: string;
  baseCommit: string | null;
  branch: string | null;
}

export interface FlightSession {
  dir: string;
  meta: FlightMeta;
  events: FlightEvent[];
}

export interface FlightCheckpoint {
  label: string;
  tree: string;
  commit: string;
  createdAt: string;
}

export interface FlightVerifyResult {
  valid: boolean;
  events: number;
  errors: string[];
}

export interface FlightAuditEntry {
  id: string;
  name: string;
  valid: boolean;
  events: number;
  errors: string[];
}

export interface FlightAuditResult {
  total: number;
  valid: number;
  tampered: number;
  flights: FlightAuditEntry[];
}

export interface FlightStatus {
  active: boolean;
  session?: FlightSession;
  checkpoints?: number;
  commands?: number;
  notes?: number;
  lastEvent?: FlightEvent;
  last?: FlightListEntry;
}

export interface FlightListEntry extends FlightMeta {
  events: number;
  checkpoints: number;
  notes: number;
  ended: boolean;
}

export interface FlightGrepMatch {
  id: string;
  name: string;
  seq: number;
  kind: string;
  ts: string;
  text: string;
}

export interface FlightGrepResult {
  query: string;
  matches: FlightGrepMatch[];
  total: number;
}

export interface FlightCommandStat {
  command: string;
  runs: number;
  failures: number;
}

export interface FlightStats {
  total: number;
  active: number;
  ended: number;
  events: number;
  commands: number;
  notes: number;
  checkpoints: number;
  failedCommands: number;
  durationMs: number;
  averageDurationMs: number;
  last?: { id: string; name: string; startedAt: string; ended: boolean };
  topCommands: FlightCommandStat[];
}

export interface FlightPruneOptions {
  keep?: number;
  olderThanDays?: number;
  dryRun?: boolean;
}

export interface FlightPruneResult {
  removed: string[];
  kept: number;
  active: string | null;
  dryRun: boolean;
}

export interface FlightDeleteResult {
  id: string;
  name: string;
  events: number;
  checkpoints: number;
  removed: boolean;
  dryRun: boolean;
}

export interface FlightShow {
  meta: FlightMeta;
  events: FlightEvent[];
  verification: FlightVerifyResult;
}

export interface FlightExecResult {
  command: string[];
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  timedOut: boolean;
  stdoutTail: string;
  stderrTail: string;
  eventStart: FlightEvent;
  eventEnd: FlightEvent;
}

export interface FlightReplayResult {
  id: string;
  label: string;
  commit: string;
  path: string;
}

export interface FlightRestoreResult {
  id: string;
  label: string;
  commit: string;
  mode: "restore";
  dryRun: boolean;
  files: string[];
}
