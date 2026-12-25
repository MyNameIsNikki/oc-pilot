import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Creates a temporary git repository with one committed README and removes it after the test. */
export function initGitRepo(t: { after: (fn: () => void) => void }, prefix: string): string {
  const cwd = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd });
  execFileSync("git", ["config", "user.name", "Test"], { cwd });
  writeFileSync(join(cwd, "README.md"), "# test\n");
  execFileSync("git", ["add", "--", "README.md"], { cwd, stdio: "pipe" });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd, stdio: "pipe" });
  return cwd;
}

/** Runs git in the fixture repository and fails the test on a non-zero exit code. */
export function gitIn(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

/** Writes a file inside the fixture repository and stages it. */
export function stageFile(cwd: string, path: string, content: string): void {
  const target = join(cwd, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
  gitIn(cwd, "add", "--", path);
}
