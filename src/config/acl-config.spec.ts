import { AclConfig, ConfigError, loadConfig } from './acl-config';

const BASE_ENV = { OCR_API_URL: 'http://ocr.internal:3001' };

function problemsOf(env: NodeJS.ProcessEnv): string[] {
  try {
    loadConfig(env);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return (e as ConfigError).problems;
  }
  throw new Error('loadConfig should have thrown ConfigError');
}

describe('loadConfig', () => {
  it('applies documented defaults when only the required URL is set', () => {
    const config = loadConfig({ ...BASE_ENV });
    expect(config).toEqual<AclConfig>({
      ocrApiUrl: 'http://ocr.internal:3001',
      port: 3000,
      aclTimeoutMs: 120_000,
      aclPollIntervalMs: 2_000,
      ocrMaxFileBytes: 20 * 1024 * 1024,
      ocrBearerToken: null,
      aclJwtIssuer: null,
      aclJwtAudience: 'acl-api',
      aclJwtJwksUrl: null,
      aclJwtJwksJson: null,
      ocrOauthTokenUrl: null,
      ocrOauthClientId: null,
      ocrOauthClientSecret: null,
      ocrOauthScope: 'ocr',
      ocrOauthRefreshMarginMs: 15_000,
      s3Endpoint: null,
      s3Bucket: null,
      s3AccessKey: null,
      s3SecretKey: null,
      s3Region: 'us-east-1',
      s3ForcePathStyle: true,
      aclCbErrorThresholdPct: 50,
      aclCbVolumeThreshold: 5,
      aclCbResetTimeoutMs: 30_000,
    });
  });

  it('parses explicit values and strips trailing slashes from the URL', () => {
    const config = loadConfig({
      OCR_API_URL: 'https://ocr.example.com/api/',
      PORT: '8080',
      ACL_TIMEOUT_MS: '90000',
      ACL_POLL_INTERVAL_MS: '1500',
      OCR_MAX_FILE_BYTES: '1048576',
      ACL_CB_ERROR_THRESHOLD_PCT: '75',
      ACL_CB_VOLUME_THRESHOLD: '10',
      ACL_CB_RESET_TIMEOUT_MS: '45000',
    });
    expect(config).toEqual<AclConfig>({
      ocrApiUrl: 'https://ocr.example.com/api',
      port: 8080,
      aclTimeoutMs: 90_000,
      aclPollIntervalMs: 1_500,
      ocrMaxFileBytes: 1_048_576,
      ocrBearerToken: null,
      aclJwtIssuer: null,
      aclJwtAudience: 'acl-api',
      aclJwtJwksUrl: null,
      aclJwtJwksJson: null,
      ocrOauthTokenUrl: null,
      ocrOauthClientId: null,
      ocrOauthClientSecret: null,
      ocrOauthScope: 'ocr',
      ocrOauthRefreshMarginMs: 15_000,
      s3Endpoint: null,
      s3Bucket: null,
      s3AccessKey: null,
      s3SecretKey: null,
      s3Region: 'us-east-1',
      s3ForcePathStyle: true,
      aclCbErrorThresholdPct: 75,
      aclCbVolumeThreshold: 10,
      aclCbResetTimeoutMs: 45_000,
    });
  });

  it('reads the local outbound fallback token when present', () => {
    const config = loadConfig({
      ...BASE_ENV,
      OCR_BEARER_TOKEN: 'outbound',
    });
    expect(config.ocrBearerToken).toBe('outbound');
  });

  it('validates the JWT key material shape', () => {
    expect(
      problemsOf({ ...BASE_ENV, ACL_JWT_JWKS_JSON: '{not json' }).join('\n'),
    ).toContain('ACL_JWT_ISSUER is required');
    expect(
      problemsOf({ ...BASE_ENV, ACL_JWT_ISSUER: 'http://iss/realms/x' }).join(
        '\n',
      ),
    ).toContain('ACL_JWT_JWKS_URL or ACL_JWT_JWKS_JSON is required');
    expect(
      problemsOf({
        ...BASE_ENV,
        ACL_JWT_ISSUER: 'http://iss/realms/x',
        ACL_JWT_JWKS_JSON: '{not json',
      }).join('\n'),
    ).toContain('ACL_JWT_JWKS_JSON is not valid JSON');
  });

  it('requires client id and secret when the OAuth2 endpoint is set', () => {
    expect(
      problemsOf({ ...BASE_ENV, OCR_OAUTH_TOKEN_URL: 'http://kc/token' }).join(
        '\n',
      ),
    ).toContain('OCR_OAUTH_CLIENT_ID is required');
  });

  it('reads the S3 claim-check configuration when fully provided', () => {
    const config = loadConfig({
      ...BASE_ENV,
      S3_ENDPOINT: 'http://localhost:9000',
      S3_BUCKET: 'ocr-artifacts',
      S3_ACCESS_KEY: 'minioadmin',
      S3_SECRET_KEY: 'minioadmin',
    });

    expect(config).toMatchObject({
      s3Endpoint: 'http://localhost:9000',
      s3Bucket: 'ocr-artifacts',
      s3AccessKey: 'minioadmin',
      s3SecretKey: 'minioadmin',
      s3Region: 'us-east-1',
      s3ForcePathStyle: true,
    });
  });

  it('requires bucket and credentials when S3_ENDPOINT is set', () => {
    const problems = problemsOf({
      ...BASE_ENV,
      S3_ENDPOINT: 'http://localhost:9000',
    }).join('\n');

    expect(problems).toContain('S3_BUCKET is required');
    expect(problems).toContain('S3_ACCESS_KEY and S3_SECRET_KEY are required');
  });

  it('requires S3_ENDPOINT when only the bucket is set', () => {
    expect(
      problemsOf({ ...BASE_ENV, S3_BUCKET: 'ocr-artifacts' }).join('\n'),
    ).toContain('S3_ENDPOINT is required');
  });

  it('rejects a malformed S3_ENDPOINT', () => {
    expect(
      problemsOf({ ...BASE_ENV, S3_ENDPOINT: 'not a url' }).join('\n'),
    ).toContain('S3_ENDPOINT is not a valid URL');
  });

  it('requires OCR_API_URL', () => {
    expect(problemsOf({}).join('\n')).toContain('OCR_API_URL is required');
  });

  it('rejects a malformed OCR_API_URL without echoing the received value', () => {
    const secretish = 'not a url with user:secret-embedded';
    const problems = problemsOf({ OCR_API_URL: secretish });
    expect(problems.join('\n')).toContain('OCR_API_URL is not a valid URL');
    expect(problems.join('\n')).not.toContain('user:secret-embedded');
  });

  it('rejects non-http(s) URL schemes', () => {
    expect(
      problemsOf({ OCR_API_URL: 'ftp://ocr.internal' }).join('\n'),
    ).toContain('http or https');
  });

  it('rejects a non-integer PORT', () => {
    expect(
      problemsOf({ ...BASE_ENV, PORT: 'abc' }).join('\n'),
    ).toContain('PORT must be an integer between 1 and 65535 (received "abc")');
  });

  it('rejects out-of-range numeric values', () => {
    const problems = problemsOf({
      ...BASE_ENV,
      PORT: '70000',
      ACL_TIMEOUT_MS: '0',
      OCR_MAX_FILE_BYTES: '-5',
    });
    expect(problems).toHaveLength(3);
  });

  it('rejects a polling interval that exceeds the total timeout budget', () => {
    expect(
      problemsOf({
        ...BASE_ENV,
        ACL_TIMEOUT_MS: '1000',
        ACL_POLL_INTERVAL_MS: '1000',
      }).join('\n'),
    ).toContain('must be lower than ACL_TIMEOUT_MS');
  });

  it('aggregates every problem instead of failing on the first one', () => {
    const problems = problemsOf({ PORT: 'nope', ACL_TIMEOUT_MS: '-1' });
    expect(problems.length).toBeGreaterThanOrEqual(3);
  });
});
