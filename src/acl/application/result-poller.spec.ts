import { OcrApiClient } from '../../adapters/ocr-api/ocr-api.client';
import { AclConfig } from '../../config/acl-config';
import {
  JobStatus,
  JobStatusView,
  OcrErrorCode,
} from '../../contracts/ocr-v1';
import { AclError } from '../errors';
import { ResultPoller } from './result-poller';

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
  ...over,
});

const statusView = (status: JobStatus, extra = {}): JobStatusView => ({
  job_id: 'j1',
  status,
  error_code: null,
  error_message: null,
  created_at: '',
  updated_at: '',
  ...extra,
});

const clientWith = (sequence: JobStatusView[]): OcrApiClient => {
  let i = 0;
  return {
    createJob: jest.fn(),
    getJobStatus: jest.fn(async () => sequence[Math.min(i++, sequence.length - 1)]),
    getJobResult: jest.fn(),
  };
};

describe('ResultPoller', () => {
  it('returns when the job reaches SUCCEEDED', async () => {
    const poller = new ResultPoller(
      clientWith([
        statusView(JobStatus.Pending),
        statusView(JobStatus.Queued),
        statusView(JobStatus.Processing),
        statusView(JobStatus.Succeeded),
      ]),
      config(),
    );
    const res = await poller.waitForCompletion('j1', Date.now() + 1000);
    expect(res.status).toBe(JobStatus.Succeeded);
  });

  it('maps FAILED with a stable error_code to AclError 502', async () => {
    const poller = new ResultPoller(
      clientWith([
        statusView(JobStatus.Failed, {
          error_code: OcrErrorCode.EncryptedPdf,
          error_message: 'encrypted',
        }),
      ]),
      config(),
    );
    await expect(
      poller.waitForCompletion('j1', Date.now() + 1000),
    ).rejects.toMatchObject({
      httpStatus: 502,
      code: OcrErrorCode.EncryptedPdf,
    });
  });

  it('maps FAILED with an unknown error_code to INTERNAL', async () => {
    const poller = new ResultPoller(
      clientWith([
        statusView(JobStatus.Failed, { error_code: 'BOGUS' as never }),
      ]),
      config(),
    );
    await expect(
      poller.waitForCompletion('j1', Date.now() + 1000),
    ).rejects.toMatchObject({ code: OcrErrorCode.Internal });
  });

  it('throws OCR_TIMEOUT when the deadline is exhausted', async () => {
    const poller = new ResultPoller(
      clientWith([statusView(JobStatus.Processing)]),
      config({ aclPollIntervalMs: 5 }),
    );
    await expect(
      poller.waitForCompletion('j1', Date.now() + 30),
    ).rejects.toMatchObject({
      httpStatus: 504,
      code: OcrErrorCode.OcrTimeout,
    });
  });

  it('rejects an unknown job status instead of polling forever', async () => {
    const poller = new ResultPoller(
      clientWith([statusView('WEIRD' as JobStatus)]),
      config(),
    );
    await expect(
      poller.waitForCompletion('j1', Date.now() + 1000),
    ).rejects.toMatchObject({ code: OcrErrorCode.Internal });
  });

  it('propagates client errors that are not aborts', async () => {
    const boom = new AclError(503, OcrErrorCode.EngineUnavailable, 'down');
    const client: OcrApiClient = {
      createJob: jest.fn(),
      getJobStatus: jest.fn(async () => {
        throw boom;
      }),
      getJobResult: jest.fn(),
    };
    const poller = new ResultPoller(client, config());
    await expect(
      poller.waitForCompletion('j1', Date.now() + 1000),
    ).rejects.toBe(boom);
  });
});
