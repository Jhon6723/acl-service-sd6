import { Inject, Injectable } from '@nestjs/common';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import { OcrApiClient } from '../../adapters/ocr-api/ocr-api.client';
import { JobStatus, JobStatusView, OcrErrorCode } from '../../contracts/ocr-v1';
import { AclError, stableErrorCode } from '../errors';
import { OCR_API_CLIENT } from '../../adapters/ocr-api/ocr-api.client';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Bounded polling of the job status inside the total ACL_TIMEOUT_MS budget.
 * Every HTTP call receives an AbortSignal capped to the remaining budget, so
 * no request can outlive the deadline; a timed-out call maps to OCR_TIMEOUT,
 * never to a fake success.
 */
@Injectable()
export class ResultPoller {
  constructor(
    @Inject(OCR_API_CLIENT) private readonly client: OcrApiClient,
    @Inject(ACL_CONFIG) private readonly config: AclConfig,
  ) {}

  async waitForCompletion(
    jobId: string,
    deadlineMs: number,
    correlationId?: string,
  ): Promise<JobStatusView> {
    for (;;) {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) {
        throw this.timeout(jobId);
      }
      let status: JobStatusView;
      try {
        status = await this.client.getJobStatus(jobId, {
          signal: AbortSignal.timeout(remaining),
          correlationId,
        });
      } catch (e) {
        if (this.isAbort(e) || Date.now() >= deadlineMs) {
          throw this.timeout(jobId);
        }
        throw e;
      }

      if (status.status === JobStatus.Succeeded) {
        return status;
      }
      if (status.status === JobStatus.Failed) {
        throw new AclError(
          502,
          stableErrorCode(status.error_code),
          status.error_message ?? `OCR job ${jobId} failed`,
        );
      }
      if (
        status.status !== JobStatus.Pending &&
        status.status !== JobStatus.Queued &&
        status.status !== JobStatus.Processing
      ) {
        throw new AclError(
          502,
          OcrErrorCode.Internal,
          `OCR job ${jobId} reported unknown status "${status.status}"`,
        );
      }

      const wait = Math.min(
        this.config.aclPollIntervalMs,
        Math.max(0, deadlineMs - Date.now()),
      );
      if (wait <= 0) {
        throw this.timeout(jobId);
      }
      await sleep(wait);
    }
  }

  private timeout(jobId: string): AclError {
    return new AclError(
      504,
      OcrErrorCode.OcrTimeout,
      `OCR job ${jobId} did not finish within ${this.config.aclTimeoutMs} ms`,
    );
  }

  private isAbort(e: unknown): boolean {
    const name = (e as { name?: string })?.name;
    return name === 'AbortError' || name === 'TimeoutError';
  }
}
