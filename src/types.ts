export type Recipe = "review" | "test-fix" | "docgen" | "custom" | "commit";

export type PromptLang = "en" | "ru";

export type Engine = "opencode" | "openai" | "anthropic";

export type OutputFormat = "text" | "json" | "sarif";

export type SecretSeverity = "critical" | "warning";

export type FindingSeverity = "critical" | "warning" | "style";

export type FailOn = "none" | FindingSeverity;

export interface SecretFinding {
  /** Path relative to the analyzed project. */
  file: string;
  /** 1-based line number in the new version of the file. */
  line: number;
  /** Human-readable kind, e.g. "AWS Access Key ID". */
  kind: string;
  severity: SecretSeverity;
  /** Redacted preview. Never contains the full secret. */
  preview: string;
}

export interface AnalysisFinding {
  severity: FindingSeverity;
  /** File:line or symbol from the finding, when present. */
  location?: string;
  text: string;
}

export interface DiffStats {
  files: number;
  additions: number;
  deletions: number;
}

export interface ResolvedConfig {
  /** How model calls are executed. */
  engine: Engine;
  model?: string;
  agent: string;
  /** OpenAI-compatible base URL, used when engine is "openai". */
  baseUrl?: string;
  /** Environment variable that stores the API key. */
  apiKeyEnv?: string;
  maxDiffChars: number;
  maxOutputChars: number;
  timeoutSeconds: number;
  testCommand?: string;
  redactSecrets: boolean;
  maxFileChars: number;
  /** Allow the built-in agent to inspect the repository with read-only tools. */
  repoContext: boolean;
  /** Fail with exit code 3 when a finding at this level or higher is present. */
  failOn: FailOn;
  /** Optional path to project-specific review rules. */
  rules?: string;
  /** Language of the model-facing system prompt and instructions. */
  lang: PromptLang;
  /** Enable the two-phase router for review (engine=openai). */
  routerEnabled?: boolean;
  /** Fast triage model used by the two-phase router. */
  routerModel?: string;
  /** Local response cache lifetime in seconds for engine=openai; 0 disables caching. */
  cacheTtlSeconds?: number;
  /** Verify critical review findings with a second model call (engine=openai). */
  secondOpinionEnabled?: boolean;
  /** Model used by the second-opinion verifier. */
  secondOpinionModel?: string;
  /** OpenAI-compatible base URL for the second-opinion verifier. */
  secondOpinionBaseUrl?: string;
  /** Environment variable with the API key for the second-opinion verifier. */
  secondOpinionApiKeyEnv?: string;
  /** Include AGENTS.md / CLAUDE.md style files into prompts. */
  agentRules?: boolean;
  /** Hard cap on uncached API calls per day for engine=openai; 0 disables the limit. */
  maxDailyApiCalls?: number;
  /** Estimated USD spend cap per day for engine=openai; 0 disables the limit. */
  maxCostUsd?: number;
  /** Scan injection across the whole checkout during preflight; default false means diff-only. */
  preflightInjectionWholeRepo?: boolean;
  /** Optional path filters for preflight's injection scan. */
  preflightInjectionInclude?: string[];
  preflightInjectionExclude?: string[];
}

export interface ConfigOverrides {
  engine?: Engine;
  model?: string;
  baseUrl?: string;
  apiKeyEnv?: string;
  agent?: string;
  maxDiffChars?: number;
  maxFileChars?: number;
  timeoutSeconds?: number;
  testCommand?: string;
  repoContext?: boolean;
  failOn?: FailOn;
  rules?: string;
  lang?: PromptLang;
  routerEnabled?: boolean;
  routerModel?: string;
  cacheTtlSeconds?: number;
  secondOpinionEnabled?: boolean;
  secondOpinionModel?: string;
  secondOpinionBaseUrl?: string;
  secondOpinionApiKeyEnv?: string;
  agentRules?: boolean;
  maxDailyApiCalls?: number;
  maxCostUsd?: number;
  preflightInjectionWholeRepo?: boolean;
  preflightInjectionInclude?: string[];
  preflightInjectionExclude?: string[];
}

export interface LoadedConfig {
  config: ResolvedConfig;
  path?: string;
}

export interface GlobalFlags {
  cwd: string;
  json: boolean;
  dryRun: boolean;
  verbose: boolean;
  strict: boolean;
  github: boolean;
  /** Bypass the local response cache for engine calls. */
  noCache?: boolean;
  output?: string;
  /** Output format. "sarif" is honored by scan and review. */
  format?: OutputFormat;
}

export interface CommandContext {
  cwd: string;
  config: ResolvedConfig;
  configPath?: string;
  flags: GlobalFlags;
}

export interface SecretScanResult {
  findings: SecretFinding[];
  /** Copy of the source with every detected secret replaced by a marker. */
  redacted: string;
}

export interface AnalysisResult {
  text: string;
  sessionID?: string;
  cost?: number;
  /** Token usage reported by OpenAI-compatible APIs, when present. */
  usage?: { promptTokens: number; completionTokens: number };
  durationMs: number;
  stderr: string;
}
