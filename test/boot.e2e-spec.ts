import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { ConfigError } from '../src/config/acl-config';

/**
 * Startup diagnostics: the application context must fail fast with an
 * actionable ConfigError when the environment is invalid.
 */
describe('boot diagnostics (e2e)', () => {
  let saved: NodeJS.ProcessEnv;

  beforeEach(() => {
    saved = { ...process.env };
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  });

  it('fails with ConfigError listing OCR_API_URL when it is missing', async () => {
    delete process.env.OCR_API_URL;
    await expect(
      Test.createTestingModule({ imports: [AppModule] }).compile(),
    ).rejects.toThrow(ConfigError);
  });

  it('fails when ACL_POLL_INTERVAL_MS does not fit inside ACL_TIMEOUT_MS', async () => {
    process.env.OCR_API_URL = 'http://127.0.0.1:1';
    process.env.ACL_TIMEOUT_MS = '500';
    process.env.ACL_POLL_INTERVAL_MS = '1000';
    await expect(
      Test.createTestingModule({ imports: [AppModule] }).compile(),
    ).rejects.toThrow(/must be lower than ACL_TIMEOUT_MS/);
  });
});
