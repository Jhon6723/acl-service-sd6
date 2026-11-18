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
   * Interim outbound credential toward the OCR API (scope ocr). Used only
   * when OAuth2 client credentials are not configured — a local/dev
   * fallback, not a production path. When unset, outbound calls fail
   * explicitly instead of going unauthenticated.
   */
  ocrBearerToken: string | null;
  /** Issuer of inbound JWTs (Keycloak realm, ADR-0012). */
  aclJwtIssuer: string | null;
  /** Required audience of inbound JWTs. Default acl-api. */
  aclJwtAudience: string;
  /** Remote JWKS endpoint for inbound signature validation. */
  aclJwtJwksUrl: string | null;
  /** Inline JWKS JSON for the local validation mode (tests/CI). */
  aclJwtJwksJson: string | null;
  /** OAuth2 token endpoint for outbound calls to the OCR API. */
  ocrOauthTokenUrl: string | null;
  /** OAuth2 client id for outbound calls. */
  ocrOauthClientId: string | null;
  /** OAuth2 client secret for outbound calls. */
  ocrOauthClientSecret: string | null;
  /** Scope requested on outbound tokens. Default ocr. */
  ocrOauthScope: string;
  /** Milliseconds before expiry at which the cached token is renewed. */
  ocrOauthRefreshMarginMs: number;
  /**
   * S3-compatible object storage endpoint for the claim check (ADR-0009).
   * Absent keeps the unconfigured storage placeholder, which fails
   * explicitly with ENGINE_UNAVAILABLE on artifact access.
   */
  s3Endpoint: string | null;
  /** Shared bucket for input/output artifacts. */
  s3Bucket: string | null;
  /** Storage credentials. */
  s3AccessKey: string | null;
  s3SecretKey: string | null;
  /** Signing region; MinIO ignores it. Default us-east-1. */
  s3Region: string;
  /** Path-style addressing for self-hosted stores. Default true. */
  s3ForcePathStyle: boolean;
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
  aclJwtAudience: 'acl-api',
  ocrOauthScope: 'ocr',
  ocrOauthRefreshMarginMs: 15_000,
  s3Region: 'us-east-1',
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
  const refreshMargin = readInt(
    env,
    'OCR_OAUTH_REFRESH_MARGIN_MS',
    DEFAULTS.ocrOauthRefreshMarginMs,
    0,
  );

  const problems = [
    url,
    port,
    timeout,
    interval,
    maxBytes,
    cbThreshold,
    cbVolume,
    cbReset,
    refreshMargin,
  ]
    .filter((r): r is { problem: string } => 'problem' in r)
    .map((r) => r.problem);

  const jwtIssuer = env.ACL_JWT_ISSUER?.trim() || null;
  const jwtJwksUrl = env.ACL_JWT_JWKS_URL?.trim() || null;
  const jwtJwksJson = env.ACL_JWT_JWKS_JSON?.trim() || null;

  if (jwtIssuer || jwtJwksUrl || jwtJwksJson) {
    if (!jwtIssuer) {
      problems.push(
        'ACL_JWT_ISSUER is required when ACL_JWT_JWKS_URL or ACL_JWT_JWKS_JSON is set',
      );
    }
    if (!jwtJwksUrl && !jwtJwksJson) {
      problems.push(
        'ACL_JWT_JWKS_URL or ACL_JWT_JWKS_JSON is required when ACL_JWT_ISSUER is set',
      );
    }
    if (jwtJwksJson) {
      try {
        const parsed: unknown = JSON.parse(jwtJwksJson);
        if (
          typeof parsed !== 'object' ||
          parsed === null ||
          !Array.isArray((parsed as { keys?: unknown }).keys)
        ) {
          problems.push(
            'ACL_JWT_JWKS_JSON must be a JWKS JSON document with a keys array',
          );
        }
      } catch {
        problems.push('ACL_JWT_JWKS_JSON is not valid JSON');
      }
    }
    if (jwtJwksUrl) {
      try {
        const jwksUrl = new URL(jwtJwksUrl);
        if (jwksUrl.protocol !== 'http:' && jwksUrl.protocol !== 'https:') {
          problems.push('ACL_JWT_JWKS_URL must use the http or https scheme');
        }
      } catch {
        problems.push('ACL_JWT_JWKS_URL is not a valid URL');
      }
    }
  }

  const oauthTokenUrl = env.OCR_OAUTH_TOKEN_URL?.trim() || null;
  const oauthClientId = env.OCR_OAUTH_CLIENT_ID?.trim() || null;
  const oauthClientSecret = env.OCR_OAUTH_CLIENT_SECRET?.trim() || null;

  if (oauthTokenUrl || oauthClientId || oauthClientSecret) {
    if (!oauthTokenUrl) {
      problems.push(
        'OCR_OAUTH_TOKEN_URL is required when OAuth2 client credentials are set',
      );
    } else {
      try {
        const tokenUrl = new URL(oauthTokenUrl);
        if (tokenUrl.protocol !== 'http:' && tokenUrl.protocol !== 'https:') {
          problems.push(
            'OCR_OAUTH_TOKEN_URL must use the http or https scheme',
          );
        }
      } catch {
        problems.push('OCR_OAUTH_TOKEN_URL is not a valid URL');
      }
    }
    if (!oauthClientId) {
      problems.push(
        'OCR_OAUTH_CLIENT_ID is required when OAuth2 is configured',
      );
    }
    if (!oauthClientSecret) {
      problems.push(
        'OCR_OAUTH_CLIENT_SECRET is required when OAuth2 is configured',
      );
    }
  }

  const s3Endpoint = env.S3_ENDPOINT?.trim() || null;
  const s3Bucket = env.S3_BUCKET?.trim() || null;
  const s3AccessKey = env.S3_ACCESS_KEY?.trim() || null;
  const s3SecretKey = env.S3_SECRET_KEY?.trim() || null;

  if (s3Endpoint || s3Bucket || s3AccessKey || s3SecretKey) {
    if (!s3Endpoint) {
      problems.push(
        'S3_ENDPOINT is required when S3 storage is partially configured',
      );
    } else {
      try {
        const s3Url = new URL(s3Endpoint);
        if (s3Url.protocol !== 'http:' && s3Url.protocol !== 'https:') {
          problems.push('S3_ENDPOINT must use the http or https scheme');
        }
      } catch {
        problems.push('S3_ENDPOINT is not a valid URL');
      }
    }
    if (!s3Bucket) {
      problems.push('S3_BUCKET is required when S3 storage is configured');
    }
    if (!s3AccessKey || !s3SecretKey) {
      problems.push(
        'S3_ACCESS_KEY and S3_SECRET_KEY are required when S3 storage is configured',
      );
    }
  }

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
    ocrBearerToken: env.OCR_BEARER_TOKEN?.trim() || null,
    aclJwtIssuer: jwtIssuer,
    aclJwtAudience: env.ACL_JWT_AUDIENCE?.trim() || DEFAULTS.aclJwtAudience,
    aclJwtJwksUrl: jwtJwksUrl,
    aclJwtJwksJson: jwtJwksJson,
    ocrOauthTokenUrl: oauthTokenUrl,
    ocrOauthClientId: oauthClientId,
    ocrOauthClientSecret: oauthClientSecret,
    ocrOauthScope: env.OCR_OAUTH_SCOPE?.trim() || DEFAULTS.ocrOauthScope,
    ocrOauthRefreshMarginMs: (refreshMargin as { value: number }).value,
    s3Endpoint,
    s3Bucket,
    s3AccessKey,
    s3SecretKey,
    s3Region: env.S3_REGION?.trim() || DEFAULTS.s3Region,
    s3ForcePathStyle:
      env.S3_FORCE_PATH_STYLE?.trim().toLowerCase() !== 'false',
    aclCbErrorThresholdPct: (cbThreshold as { value: number }).value,
    aclCbVolumeThreshold: (cbVolume as { value: number }).value,
    aclCbResetTimeoutMs: (cbReset as { value: number }).value,
  };
}
