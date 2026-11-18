import { AclConfig } from '../../config/acl-config';
import { OAuth2AccessTokenProvider } from './oauth2-access-token.provider';

const config = (over: Partial<AclConfig> = {}): AclConfig => ({
  ocrApiUrl: 'http://ocr:3001',
  port: 3000,
  aclTimeoutMs: 1000,
  aclPollIntervalMs: 10,
  ocrMaxFileBytes: 1024,
  ocrBearerToken: null,
  aclJwtIssuer: null,
  aclJwtAudience: 'acl-api',
  aclJwtJwksUrl: null,
  aclJwtJwksJson: null,
  ocrOauthTokenUrl: 'http://kc.test/realms/paperless-ocr/protocol/openid-connect/token',
  ocrOauthClientId: 'acl-service',
  ocrOauthClientSecret: 'secret',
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
  ...over,
});

const tokenResponse = (token: string, expiresIn = 300) =>
  new Response(JSON.stringify({ access_token: token, expires_in: expiresIn }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('OAuth2AccessTokenProvider', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('requests client credentials and caches the token', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(tokenResponse('tok-1'));
    const provider = new OAuth2AccessTokenProvider(config());

    await expect(provider.getAccessToken()).resolves.toBe('tok-1');
    await expect(provider.getAccessToken()).resolves.toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { method: string; body: URLSearchParams },
    ];
    expect(url).toContain('/protocol/openid-connect/token');
    expect(init.method).toBe('POST');
    expect(init.body.get('grant_type')).toBe('client_credentials');
    expect(init.body.get('client_id')).toBe('acl-service');
    expect(init.body.get('client_secret')).toBe('secret');
    expect(init.body.get('scope')).toBe('ocr');
  });

  it('renews the token before expiry using the refresh margin', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(tokenResponse('tok-1', 10))
      .mockResolvedValueOnce(tokenResponse('tok-2', 300));
    const provider = new OAuth2AccessTokenProvider(
      config({ ocrOauthRefreshMarginMs: 15_000 }),
    );

    await expect(provider.getAccessToken()).resolves.toBe('tok-1');
    // expires_in 10s with a 15s margin => inside the renewal window
    await expect(provider.getAccessToken()).resolves.toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares a single in-flight request between concurrent callers', async () => {
    let release!: (r: Response) => void;
    const pending = new Promise<Response>((r) => (release = r));
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockReturnValue(pending);
    const provider = new OAuth2AccessTokenProvider(config());

    const calls = Promise.all([
      provider.getAccessToken(),
      provider.getAccessToken(),
      provider.getAccessToken(),
    ]);
    release(tokenResponse('tok-shared'));

    await expect(calls).resolves.toEqual([
      'tok-shared',
      'tok-shared',
      'tok-shared',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails closed with ENGINE_UNAVAILABLE when credentials are missing', async () => {
    const provider = new OAuth2AccessTokenProvider(
      config({ ocrOauthTokenUrl: null }),
    );
    await expect(provider.getAccessToken()).rejects.toMatchObject({
      httpStatus: 503,
      code: 'ENGINE_UNAVAILABLE',
    });
  });

  it('fails with ENGINE_UNAVAILABLE when the endpoint rejects or is unreachable', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('denied', { status: 401 }))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const provider = new OAuth2AccessTokenProvider(config());

    await expect(provider.getAccessToken()).rejects.toMatchObject({
      httpStatus: 503,
      code: 'ENGINE_UNAVAILABLE',
    });
    await expect(provider.getAccessToken()).rejects.toMatchObject({
      httpStatus: 503,
      code: 'ENGINE_UNAVAILABLE',
    });
  });
});
