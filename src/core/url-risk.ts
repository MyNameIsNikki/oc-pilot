/**
 * Общая эвристика подозрительных URL: используется файловым сканером
 * (injection.ts) и сканером diff-строк (injection-diff.ts).
 */
export function suspiciousUrl(url: string): boolean {
  const lower = url.toLowerCase();
  // Встроенные учётные данные в URL: https://user:pass@host/... — классический канал утечки.
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/@\s:]+:[^/@\s]+@/i.test(url)) return true;
  if (/(?:^|[?&])(?:env|secret|token|key|data|prompt|context)=/i.test(lower)) return true;
  if (/(?:process\.env|os\.environ|import\.meta\.env)/i.test(url)) return true;
  if (/\$\{[^}]*(?:process\.env|env\.|secret|token|key)[^}]*\}/i.test(url)) return true;
  if (/\{\{[^}]*(?:env|secret|token|key)[^}]*\}\}/i.test(url)) return true;
  return url.length > 180 && /(?:[?&][A-Za-z0-9+/=_-]{40,})/.test(url);
}
