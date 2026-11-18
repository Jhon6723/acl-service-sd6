import { ExecutionContext } from '@nestjs/common';
import { AclConfig } from '../../config/acl-config';
import { AclScopeGuard } from './acl.guard';
import {
  TEST_AUDIENCE,
  TEST_ISSUER,
  createTestAuth,
  signTestToken,
} from '../../../test/helpers/test-auth';
import type { TestAuth } from '../../../test/helpers/test-auth';

const config = (jwksJson: string | null): AclConfig => ({
  ocrApiUrl: 'http://ocr:3001',
  port: 3000,
  aclTimeoutMs: 1000,
  aclPollIntervalMs: 10,
  ocrMaxFileBytes: 1024,
  ocrBearerToken: null,
  aclJwtIssuer: jwksJson ? TEST_ISSUER : null,
  aclJwtAudience: TEST_AUDIENCE,
  aclJwtJwksUrl: null,
  aclJwtJwksJson: jwksJson,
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

const ctx = (authorization?: string): ExecutionContext => {
  const request = { headers: { authorization } };
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
};

describe('AclScopeGuard (JWT/JWKS, ADR-0012)', () => {
  let auth: TestAuth;

  beforeAll(async () => {
    auth = await createTestAuth();
  });

  it('denies every call when JWT key material is not configured (fail closed)', async () => {
    const guard = new AclScopeGuard(config(null));
    await expect(guard.canActivate(ctx('Bearer anything'))).rejects.toMatchObject(
      { httpStatus: 503, code: 'AUTH_NOT_CONFIGURED' },
    );
  });

  it('rejects a missing or malformed bearer with 401', async () => {
    const guard = new AclScopeGuard(config(auth.jwksJson));
    for (const c of [ctx(), ctx('Bearer '), ctx('Basic abc')]) {
      await expect(guard.canActivate(c)).rejects.toMatchObject({
        httpStatus: 401,
        code: 'UNAUTHORIZED',
      });
    }
  });

  it('rejects a token with a forged signature, wrong issuer or audience, or expired', async () => {
    const guard = new AclScopeGuard(config(auth.jwksJson));
    const forged = await signTestToken(await createTestAuth());

    for (const token of [
      forged,
      await signTestToken(auth, { issuer: 'http://evil/realms/x' }),
      await signTestToken(auth, { audience: 'ocr-api' }),
      await signTestToken(auth, { expiresInSeconds: -60 }),
    ]) {
      await expect(
        guard.canActivate(ctx(`Bearer ${token}`)),
      ).rejects.toMatchObject({ httpStatus: 401, code: 'UNAUTHORIZED' });
    }
  });

  it('rejects a valid token missing the acl scope with 403', async () => {
    const guard = new AclScopeGuard(config(auth.jwksJson));
    const token = await signTestToken(auth, { scope: 'ocr' });

    await expect(
      guard.canActivate(ctx(`Bearer ${token}`)),
    ).rejects.toMatchObject({ httpStatus: 403, code: 'FORBIDDEN' });
  });

  it('accepts a valid acl-scoped token and exposes the caller', async () => {
    const guard = new AclScopeGuard(config(auth.jwksJson));
    const context = ctx(
      `Bearer ${await signTestToken(auth, { azp: 'paperless-plugin' })}`,
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);

    const request = context.switchToHttp().getRequest<{
      caller?: { clientId?: string };
    }>();
    expect(request.caller?.clientId).toBe('paperless-plugin');
  });
});
