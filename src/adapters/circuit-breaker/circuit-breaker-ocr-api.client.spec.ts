import { AclError } from '../../acl/errors';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import type { OcrApiClient } from '../ocr-api/ocr-api.client';
import {
  createAclBreaker,
  fireOrUnavailable,
} from './acl-circuit-breaker';
import { CircuitBreakerOcrApiClient } from './circuit-breaker-ocr-api.client';
import { aclCircuitBreakerState } from '../../observability/acl-metrics';

const TEST_CONFIG = {
  aclCbErrorThresholdPct: 50,
  aclCbVolumeThreshold: 2,
  aclCbResetTimeoutMs: 30_000,
};

function failingClient(error: unknown): jest.Mocked<OcrApiClient> {
  return {
    createJob: jest.fn().mockRejectedValue(error),
    getJobStatus: jest.fn().mockRejectedValue(error),
    getJobResult: jest.fn().mockRejectedValue(error),
  };
}

describe('fireOrUnavailable', () => {
  it('propagates real errors untouched', async () => {
    const breaker = createAclBreaker('ocr-api', TEST_CONFIG);
    const boom = new Error('ECONNREFUSED');

    await expect(
      fireOrUnavailable(breaker, () => Promise.reject(boom)),
    ).rejects.toBe(boom);
  });
});

describe('CircuitBreakerOcrApiClient', () => {
  it('delegates to the inner client while the breaker is closed', async () => {
    const inner = {
      createJob: jest
        .fn()
        .mockResolvedValue({ job_id: 'j1', status: 'QUEUED' }),
      getJobStatus: jest.fn(),
      getJobResult: jest.fn(),
    } as jest.Mocked<OcrApiClient>;
    const client = new CircuitBreakerOcrApiClient(
      inner,
      createAclBreaker('ocr-api', TEST_CONFIG),
    );

    const response = await client.createJob(
      { filename: 'a.pdf', mime_type: 'application/pdf' } as never,
      { correlationId: 'c1' },
    );

    expect(response.job_id).toBe('j1');
    expect(inner.createJob).toHaveBeenCalledTimes(1);
  });

  it('opens after the failure threshold and fails fast with ENGINE_UNAVAILABLE', async () => {
    const inner = failingClient(new Error('connection refused'));
    const client = new CircuitBreakerOcrApiClient(
      inner,
      createAclBreaker('ocr-api', TEST_CONFIG),
    );

    // volumeThreshold=2, all failing -> error rate 100% opens the breaker.
    await expect(client.getJobStatus('j1')).rejects.toBeInstanceOf(Error);
    await expect(client.getJobStatus('j1')).rejects.toBeInstanceOf(Error);

    const failure = await client.getJobStatus('j1').then(
      () => {
        throw new Error('expected the call to fail fast');
      },
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(AclError);
    expect((failure as AclError).httpStatus).toBe(503);
    expect((failure as AclError).code).toBe(OcrErrorCode.EngineUnavailable);
    // Fast path: the third call never reached the inner client.
    expect(inner.getJobStatus).toHaveBeenCalledTimes(2);
  });

  it('does not trip the breaker on remote 4xx contract failures', async () => {
    const contractFailure = new AclError(
      422,
      OcrErrorCode.InvalidRequest,
      'rejected by the OCR API',
    );
    const inner = failingClient(contractFailure);
    const client = new CircuitBreakerOcrApiClient(
      inner,
      createAclBreaker('ocr-api', TEST_CONFIG),
    );

    for (let i = 0; i < 5; i += 1) {
      await expect(client.getJobStatus('j1')).rejects.toBe(contractFailure);
    }
    // Every call reached the inner client: contract failures are not
    // dependency failures.
    expect(inner.getJobStatus).toHaveBeenCalledTimes(5);
  });

  it('reports open, half-open and closed states during recovery', async () => {
    jest.useFakeTimers();
    const breaker = createAclBreaker('ocr-api', {
      ...TEST_CONFIG,
      aclCbResetTimeoutMs: 100,
    });

    const readState = async (): Promise<number | undefined> => {
      const { values } = await aclCircuitBreakerState.get();
      return values.find((sample) => sample.labels.dependency === 'ocr-api')
        ?.value;
    };

    try {
      const inner = failingClient(new Error('down'));
      const client = new CircuitBreakerOcrApiClient(inner, breaker);

      expect(await readState()).toBe(0);

      await expect(client.getJobStatus('j1')).rejects.toBeInstanceOf(Error);
      await expect(client.getJobStatus('j1')).rejects.toBeInstanceOf(Error);
      expect(inner.getJobStatus).toHaveBeenCalledTimes(2);
      expect(await readState()).toBe(1);

      jest.advanceTimersByTime(150);
      expect(await readState()).toBe(2);

      inner.getJobStatus.mockResolvedValue({
        job_id: 'j1',
        status: 'SUCCEEDED',
      } as never);

      const view = await client.getJobStatus('j1');
      expect(view.status).toBe('SUCCEEDED');
      expect(inner.getJobStatus).toHaveBeenCalledTimes(3);
      expect(await readState()).toBe(0);
    } finally {
      breaker.shutdown();
      jest.useRealTimers();
    }
  });
});
