const SENSITIVE_KEY =
  /password|secret|token|authorization|cookie|master_key|api[_-]?key|cipher/i;

/**
 * Recursively redacts sensitive keys from structured log fields so credentials
 * and session identifiers never reach stdout or log sinks.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? "[REDACTED]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function logEvent(
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, unknown> = {},
) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...(redact(fields) as Record<string, unknown>),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export type MetricsSnapshot = {
  uptimeSec: number;
  requestsTotal: number;
  errorsTotal: number;
  migrationsApplied: number;
  jobsByState: Record<string, number>;
};

export function formatPrometheusMetrics(snap: MetricsSnapshot): string {
  const lines = [
    "# HELP tk_uptime_seconds Process uptime in seconds",
    "# TYPE tk_uptime_seconds gauge",
    `tk_uptime_seconds ${snap.uptimeSec}`,
    "# HELP tk_http_requests_total Total HTTP requests handled",
    "# TYPE tk_http_requests_total counter",
    `tk_http_requests_total ${snap.requestsTotal}`,
    "# HELP tk_http_errors_total Total HTTP 5xx/4xx errors",
    "# TYPE tk_http_errors_total counter",
    `tk_http_errors_total ${snap.errorsTotal}`,
    "# HELP tk_db_migrations_applied Number of applied SQL migrations",
    "# TYPE tk_db_migrations_applied gauge",
    `tk_db_migrations_applied ${snap.migrationsApplied}`,
    "# HELP tk_jobs_count Background jobs grouped by state",
    "# TYPE tk_jobs_count gauge",
  ];
  for (const [state, count] of Object.entries(snap.jobsByState)) {
    lines.push(`tk_jobs_count{state="${state}"} ${count}`);
  }
  return lines.join("\n") + "\n";
}
