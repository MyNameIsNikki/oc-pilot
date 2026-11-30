import type { AnalysisFinding } from "../types.js";
import { runGit } from "./git.js";
import { postMrReview, postMrStatus } from "./gitlab.js";
import { log } from "./log.js";
import { buildPrCommentBody } from "./pr-comment.js";
import { buildInlineComments, postPrReviewSummary, postPrStatus } from "./pr-review.js";

interface PublicationOptions {
  inline: boolean;
  status: boolean;
}

export async function publishReview(
  cwd: string,
  diff: string,
  findings: AnalysisFinding[],
  knownHidden: number,
  options: { github?: PublicationOptions; gitlab?: PublicationOptions },
): Promise<void> {
  if (options.github) {
    const shaResult = runGit(["rev-parse", "HEAD"], cwd);
    const sha = shaResult.status === 0 ? shaResult.stdout.trim() : "";
    const summary = buildPrCommentBody(findings, { sha, knownHidden });
    const comments = options.github.inline ? buildInlineComments(findings, diff) : [];
    const posted = await postPrReviewSummary(summary, comments, cwd);
    if (posted.inline) {
      log.success(`Review с ${posted.count} inline-комментариями отправлен в PR.`);
    } else {
      log.success("Сводный комментарий отправлен в PR.");
    }
    if (options.github.status) {
      const blocked = findings.some((finding) => finding.severity === "critical");
      const state = blocked ? "failure" : "success";
      const description = blocked
        ? `oc-pilot: ${findings.length} finding(s), critical present`
        : "oc-pilot: no blocking findings";
      if (await postPrStatus(state, description, sha)) {
        log.info(`Статус-чек oc-pilot: ${state}.`);
      } else {
        log.warn("Статус-чек не отправлен: нужен запуск в Actions с GITHUB_TOKEN.");
      }
    }
  }

  if (options.gitlab) {
    const shaResult = runGit(["rev-parse", "HEAD"], cwd);
    const sha = shaResult.status === 0 ? shaResult.stdout.trim() : "";
    const summary = buildPrCommentBody(findings, { sha, knownHidden });
    const mrComments = options.gitlab.inline ? buildInlineComments(findings, diff) : [];
    const posted = await postMrReview(summary, mrComments, cwd);
    if (!posted.posted && !posted.summary && posted.inline === 0) {
      log.warn("GitLab: ревью не отправлено, проверьте токен и окружение CI.");
    }
    if (options.gitlab.status) {
      const blocked = findings.some((finding) => finding.severity === "critical");
      const state = blocked ? "failed" : "success";
      const description = blocked
        ? `oc-pilot: ${findings.length} finding(s), critical present`
        : "oc-pilot: no blocking findings";
      if (await postMrStatus(state, description, sha)) {
        log.info(`Статус oc-pilot в GitLab: ${state}.`);
      } else {
        log.warn("Статус в GitLab не отправлен: нужен GITLAB_TOKEN с правом api.");
      }
    }
  }
}
