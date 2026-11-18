import { OcrApiConnectivityProbe } from './ocr-api.probe';
import { AclConfig } from '../config/acl-config';

const config = (url: string): AclConfig => ({
  ocrApiUrl: url,
  port: 3000,
  aclTimeoutMs: 120_000,
  aclPollIntervalMs: 2_000,
  ocrMaxFileBytes: 1024,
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

describe('OcrApiConnectivityProbe', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reports up on any HTTP response, including errors', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('not found', { status: 404 }),
    );
    const probe = new OcrApiConnectivityProbe(config('http://ocr:3001'));
    await expect(probe.check()).resolves.toEqual({ status: 'up' });
  });

  it('reports down when the OCR API is unreachable', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('connect ECONNREFUSED'));
    const probe = new OcrApiConnectivityProbe(config('http://ocr:3001'));
    const result = await probe.check();
    expect(result.status).toBe('down');
    expect(result.detail).toContain('unreachable');
  });
});
