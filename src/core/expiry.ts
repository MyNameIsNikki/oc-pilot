import { PilotError } from "./errors.js";
import { getRepoRoot, runGit } from "./git.js";

interface ExpiryFinding {
  file: string;
  line: number;
  reason: "expired" | "invalid";
  date?: string;
}

export function checkExpiry(cwd: string, now = new Date()): { as_of: string; findings: ExpiryFinding[] } {
  const as_of = now.toISOString().slice(0, 10);
  // Read committed blobs, not working-tree files or their symlink targets.
  const grep = runGit([
    "grep", "-n", "-z", "-I", "--no-color", "--no-column", "--no-textconv", "-E", "-e",
    "^[[:space:]]*(//|#|/\\*|\\*)[[:space:]]*@expires([[:space:]]|$)", "HEAD", "--",
  ], getRepoRoot(cwd));
  if (grep.status !== 0 && grep.status !== 1) {
    throw new PilotError("Не удалось проверить сроки в HEAD.", {
      hint: "Убедитесь, что в репозитории есть коммит и его файлы доступны.", exitCode: 2,
    });
  }
  const findings: ExpiryFinding[] = [];
  // With -z, Git separates the path and line number with NUL, but ends each record with LF.
  const rows = /HEAD:([^\0]+)\0(\d+)\0([^\n]*)\n/g;
  let consumed = 0;
  for (const row of grep.stdout.matchAll(rows)) {
    if (row.index !== consumed) break;
    consumed += row[0].length;
    const [, file, line, text] = row;
    const date = /^[\t ]*(?:\/\/|#|\/\*|\*)[\t ]*@expires[\t ]+(\d{4}-\d{2}-\d{2})(?=\s|\*\/|$)/.exec(text)?.[1];
    const timestamp = date ? Date.parse(`${date}T00:00:00Z`) : NaN;
    const location = { file, line: Number(line) };
    if (!date || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
      findings.push({ ...location, reason: "invalid" });
    } else if (date < as_of) {
      findings.push({ ...location, reason: "expired", date });
    }
  }
  if (consumed !== grep.stdout.length) {
    throw new PilotError("Не удалось разобрать результат проверки сроков.", { exitCode: 2 });
  }
  return { as_of, findings };
}
