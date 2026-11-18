import { ExecutionContext } from '@nestjs/common';
import { AclConfig } from '../../config/acl-config';
import { AclScopeGuard } from './acl.guard';
import { AclError } from '../errors';

const config = (token: string | null): AclConfig => ({
  ocrApiUrl: 'http://ocr:3001',
  port: 3000,
  aclTimeoutMs: 1000,
  aclPollIntervalMs: 10,
  ocrMaxFileBytes: 1024,
  aclBearerToken: token,
  ocrBearerToken: null,
  aclCbErrorThresholdPct: 50,
  aclCbVolumeThreshold: 5,
  aclCbResetTimeoutMs: 30_000,
});

const ctx = (authorization?: string): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ headers: { authorization } }),
    }),
  }) as unknown as ExecutionContext;

describe('AclScopeGuard', () => {
  it('denies every call when the server token is not configured (fail closed)', () => {
    const guard = new AclScopeGuard(config(null));
    expect(() => guard.canActivate(ctx('Bearer anything'))).toThrow(AclError);
  });

  it('rejects a missing or wrong bearer with 401', () => {
    const guard = new AclScopeGuard(config('tok'));
    for (const c of [ctx(), ctx('Bearer wrong'), ctx('Basic abc')]) {
      try {
        guard.canActivate(c);
        fail('should have thrown');
      } catch (e) {
        expect((e as AclError).httpStatus).toBe(401);
        expect((e as AclError).code).toBe('UNAUTHORIZED');
      }
    }
  });

  it('accepts the configured bearer', () => {
    const guard = new AclScopeGuard(config('tok'));
    expect(guard.canActivate(ctx('Bearer tok'))).toBe(true);
  });
});
