import { spawnSync } from "node:child_process";
import { collectDiffStats } from "./diff.js";
import { scanDiffForInjection } from "./injection-diff.js";
import { scanDiff } from "./secrets.js";
import { analyzeTestWeakness } from "./test-weakening.js";

type IssueKind = "secret" | "test" | "injection";
interface HygieneIssue {
  kind: IssueKind;
  severity: "critical" | "warning";
  file: string;
  line: number;
  rule: string;
}

export type HygieneReport =
  | { status: "unavailable" | "incomplete"; scope?: "tracked" | "staged" }
  | { status: "empty"; scope: "tracked" | "staged" }
  | { status: "scored"; scope: "tracked" | "staged"; score: number; files: number; issues: HygieneIssue[] };

export function inspectHygiene(cwd: string): HygieneReport {
  // This check is synchronous and lightweight, but full test/CI runners can
  // contend for Git processes. Keep a bounded deadline without flaking on load.
  const deadline = performance.now() + 5000;
  function git(args: string[]) {
    return spawnSync("git", ["--no-pager", ...args], {
      cwd, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024,
      timeout: Math.max(1, Math.ceil(deadline - performance.now())),
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
    });
  }
  // Git prints the worktree flag even when verifying an unborn HEAD exits 1.
  const repo = git(["rev-parse", "--is-inside-work-tree", "--verify", "--quiet", "HEAD"]);
  if (repo.error) {
    return { status: (repo.error as NodeJS.ErrnoException).code === "ENOENT" ? "unavailable" : "incomplete" };
  }
  if (repo.stdout.split(/\r?\n/, 1)[0] !== "true") return { status: "unavailable" };
  if (repo.status !== 0 && repo.status !== 1) return { status: "incomplete" };
  const scope = repo.status === 0 ? "tracked" : "staged";
  if (performance.now() >= deadline) return { status: "incomplete", scope };
  const diff = git([
    "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-relative", "--ignore-submodules=all",
    "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", ...(scope === "tracked" ? ["HEAD"] : ["--cached"]), "--",
  ]);
  if (diff.error || diff.status !== 0) return { status: "incomplete", scope };
  if (!diff.stdout.trim()) return { status: "empty", scope };
  const issues: HygieneIssue[] = [
    ...scanDiff(diff.stdout).findings.map(({ file, line, kind, severity }): HygieneIssue =>
      ({ file, line, rule: kind, severity, kind: "secret" })),
    ...analyzeTestWeakness(diff.stdout).map(({ file, line, kind }): HygieneIssue =>
      ({ file, line, rule: kind, severity: "warning", kind: "test" })),
    ...scanDiffForInjection(diff.stdout).map(({ file, line, pattern }): HygieneIssue =>
      ({ file, line, rule: pattern, severity: "warning", kind: "injection" })),
  ];
  issues.sort((a, b) => Number(b.severity === "critical") - Number(a.severity === "critical"));
  const penalty = issues.reduce((sum, issue) => sum + (issue.severity === "critical" ? 30 : 10), 0);
  return { status: "scored", scope, score: Math.max(0, 100 - penalty), files: collectDiffStats(diff.stdout).files, issues };
}
