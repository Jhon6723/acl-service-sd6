/**
 * Environment-driven configuration (12FA Factor III).
 *
 * loadConfig() validates every variable at startup and fails fast with a
 * ConfigError listing all problems. Values that may embed credentials (the
 * OCR API URL) are never echoed back in diagnostics.
 */

export interface AclConfig {
  /** Port the HTTP server binds to. */
  port: number;
  /** Base URL of the OCR service HTTP v1 API (trailing slashes stripped). */
  ocrApiUrl: string;
  /** Total budget for one parse call, including creation, polling and result. */
  aclTimeoutMs: number;
  /** Delay between job status polls. Must stay below aclTimeoutMs. */
  aclPollIntervalMs: number;
  /** Maximum decoded document size accepted, in bytes. */
  ocrMaxFileBytes: number;
  /**
   * Interim inbound credential for the legacy surface (scope acl), until
   * JWT/JWKS lands via ocr-service#42. When unset the facade denies all
   * calls — no silent bypass.
   */
  aclBearerToken: string | null;
  /**
   * Interim outbound credential toward the OCR API (scope ocr), until
   * client credentials land via ocr-service#42. When unset, outbound calls
   * fail explicitly instead of going unauthenticated.
   */
  ocrBearerToken: string | null;
  /**
   * ADR-0008 circuit breaker: failure percentage over the rolling window
   * that trips each outbound breaker (OCR API, object storage).
   */
  aclCbErrorThresholdPct: number;
  /**
   * Minimum calls inside the rolling window before the failure percentage
   * is evaluated, so a single failure does not open the breaker.
   */
  aclCbVolumeThreshold: number;
  /** Milliseconds an open breaker waits before probing half-open calls. */
  aclCbResetTimeoutMs: number;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(
      `invalid ACL configuration (${problems.length} problem(s)):\n` +
        problems.map((p) => `  - ${p}`).join('\n'),
    );
    this.name = 'ConfigError';
  }
}

const DEFAULTS = {
  port: 3000,
  aclTimeoutMs: 120_000,
  aclPollIntervalMs: 2_000,
  ocrMaxFileBytes: 20 * 1024 * 1024,
  aclCbErrorThresholdPct: 50,
  aclCbVolumeThreshold: 5,
  aclCbResetTimeoutMs: 30_000,
} as const;

type Parsed = { value: number } | { problem: string };

function readInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min: number,
  max?: number,
): Parsed {
  const raw = env[name];
  if (raw === undefined || raw === '') {
    return { value: fallback };
  }
  const value = Number(raw);
  const bounds =
    max === undefined ? `>= ${min}` : `between ${min} and ${max}`;
  if (!Number.isInteger(value) || value < min || (max !== undefined && value > max)) {
    return {
      problem: `${name} must be an integer ${bounds} (received ${JSON.stringify(raw)})`,
    };
  }
  return { value };
}

function readOcrApiUrl(
  env: NodeJS.ProcessEnv,
): { value: string } | { problem: string } {
  const raw = env.OCR_API_URL;
  if (raw === undefined || raw.trim() === '') {
    return {
      problem:
        'OCR_API_URL is required: base URL of the OCR service HTTP v1 API',
    };
  }
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { problem: 'OCR_API_URL must use the http or https scheme' };
    }
  } catch {
    // The value may embed credentials; report the failure, not the value.
    return {
      problem:
        'OCR_API_URL is not a valid URL (the received value is intentionally not echoed)',
    };
  }
  return { value: raw.replace(/\/+$/, '') };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AclConfig {
  const url = readOcrApiUrl(env);
  const port = readInt(env, 'PORT', DEFAULTS.port, 1, 65535);
  const timeout = readInt(env, 'ACL_TIMEOUT_MS', DEFAULTS.aclTimeoutMs, 1);
  const interval = readInt(
    env,
    'ACL_POLL_INTERVAL_MS',
    DEFAULTS.aclPollIntervalMs,
    1,
  );
  const maxBytes = readInt(env, 'OCR_MAX_FILE_BYTES', DEFAULTS.ocrMaxFileBytes, 1);
  const cbThreshold = readInt(
    env,
    'ACL_CB_ERROR_THRESHOLD_PCT',
    DEFAULTS.aclCbErrorThresholdPct,
    1,
    100,
  );
  const cbVolume = readInt(
    env,
    'ACL_CB_VOLUME_THRESHOLD',
    DEFAULTS.aclCbVolumeThreshold,
    1,
  );
  const cbReset = readInt(
    env,
    'ACL_CB_RESET_TIMEOUT_MS',
    DEFAULTS.aclCbResetTimeoutMs,
    1,
  );

  const problems = [url, port, timeout, interval, maxBytes, cbThreshold, cbVolume, cbReset]
    .filter((r): r is { problem: string } => 'problem' in r)
    .map((r) => r.problem);

  if (
    'value' in timeout &&
    'value' in interval &&
    interval.value >= timeout.value
  ) {
    problems.push(
      `ACL_POLL_INTERVAL_MS (${interval.value}) must be lower than ACL_TIMEOUT_MS (${timeout.value}): the polling interval must fit inside the total parse budget`,
    );
  }

  if (problems.length > 0) {
    throw new ConfigError(problems);
  }

  return {
    ocrApiUrl: (url as { value: string }).value,
    port: (port as { value: number }).value,
    aclTimeoutMs: (timeout as { value: number }).value,
    aclPollIntervalMs: (interval as { value: number }).value,
    ocrMaxFileBytes: (maxBytes as { value: number }).value,
    aclBearerToken: env.ACL_BEARER_TOKEN?.trim() || null,
    ocrBearerToken: env.OCR_BEARER_TOKEN?.trim() || null,
    aclCbErrorThresholdPct: (cbThreshold as { value: number }).value,
    aclCbVolumeThreshold: (cbVolume as { value: number }).value,
    aclCbResetTimeoutMs: (cbReset as { value: number }).value,
  };
}
