import { Injectable } from '@nestjs/common';
import type CircuitBreaker from 'opossum';
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobResultView,
  JobStatusView,
} from '../../contracts/ocr-v1';
import type {
  OcrApiClient,
  RequestContext,
} from '../ocr-api/ocr-api.client';
import { fireOrUnavailable } from './acl-circuit-breaker';

/**
 * OcrApiClient decorator that routes every outbound call through the
 * shared per-dependency breaker (ADR-0008): consecutive failures open it
 * and following calls fail fast with ENGINE_UNAVAILABLE until the
 * half-open probe succeeds.
 */
@Injectable()
export class CircuitBreakerOcrApiClient implements OcrApiClient {
  constructor(
    private readonly inner: OcrApiClient,
    private readonly breaker: CircuitBreaker,
  ) {}

  createJob(
    request: CreateJobRequest,
    ctx?: RequestContext,
  ): Promise<CreateJobResponse> {
    return this.fire(() => this.inner.createJob(request, ctx), ctx);
  }

  getJobStatus(jobId: string, ctx?: RequestContext): Promise<JobStatusView> {
    return this.fire(() => this.inner.getJobStatus(jobId, ctx), ctx);
  }

  getJobResult(jobId: string, ctx?: RequestContext): Promise<JobResultView> {
    return this.fire(() => this.inner.getJobResult(jobId, ctx), ctx);
  }

  private fire<T>(fn: () => Promise<T>, ctx?: RequestContext): Promise<T> {
    return fireOrUnavailable(this.breaker, fn, ctx?.correlationId);
  }
}
