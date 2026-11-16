import { Inject, Injectable } from '@nestjs/common';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import {
  ApiErrorBody,
  CreateJobRequest,
  CreateJobResponse,
  JobResultView,
  JobStatus,
  JobStatusView,
  OcrErrorCode,
} from '../../contracts/ocr-v1';
import { AclError, stableErrorCode } from '../../acl/errors';
import {
  ACCESS_TOKEN_PROVIDER,
  AccessTokenProvider,
} from '../tokens/access-token.provider';
import { OcrApiClient, RequestContext } from './ocr-api.client';

/**
 * HTTP implementation of the OCR v1 client over fetch. Responses are
 * validated against the published contract DTOs; a malformed body or an
 * unclassified remote failure becomes an explicit error, never a fake
 * success. A circuit breaker may wrap this adapter later (ADR-0008).
 */
@Injectable()
export class OcrHttpClient implements OcrApiClient {
  constructor(
    @Inject(ACL_CONFIG) private readonly config: AclConfig,
    @Inject(ACCESS_TOKEN_PROVIDER)
    private readonly tokens: AccessTokenProvider,
  ) {}

  async createJob(
    request: CreateJobRequest,
    ctx?: RequestContext,
  ): Promise<CreateJobResponse> {
    const body = await this.request<unknown>(
      'POST',
      '/v1/ocr/jobs',
      request,
      ctx,
      202,
    );
    return this.requireShape<CreateJobResponse>(body, 'job creation', (b) => {
      const r = b as Partial<CreateJobResponse>;
      return typeof r.job_id === 'string' && r.job_id.trim().length > 0 &&
        typeof r.status === 'string' &&
        Object.values(JobStatus).includes(r.status as JobStatus)
        ? (r as CreateJobResponse)
        : null;
    });
  }

  async getJobStatus(
    jobId: string,
    ctx?: RequestContext,
  ): Promise<JobStatusView> {
    const body = await this.request<unknown>(
      'GET',
      `/v1/ocr/jobs/${encodeURIComponent(jobId)}`,
      undefined,
      ctx,
    );
    return this.requireShape<JobStatusView>(body, 'job status', (b) => {
      const r = b as Partial<JobStatusView>;
      return r.job_id === jobId &&
        typeof r.status === 'string' &&
        Object.values(JobStatus).includes(r.status as JobStatus)
        ? (r as JobStatusView)
        : null;
    });
  }

  async getJobResult(
    jobId: string,
    ctx?: RequestContext,
  ): Promise<JobResultView> {
    const body = await this.request<unknown>(
      'GET',
      `/v1/ocr/jobs/${encodeURIComponent(jobId)}/result`,
      undefined,
      ctx,
    );
    return this.requireShape<JobResultView>(body, 'job result', (b) => {
      const r = b as Partial<JobResultView>;
      return r.job_id === jobId && r.status === JobStatus.Succeeded &&
        typeof r.text === 'string'
        ? { artifacts: [], warnings: [], page_count: null, result_ref: null, ...r } as JobResultView
        : null;
    });
  }

  private async request<T>(
    method: string,
    path: string,
    body: unknown,
    ctx?: RequestContext,
    expectedStatus = 200,
  ): Promise<T> {
    const token = await this.tokens.getAccessToken();
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    };
    if (ctx?.correlationId) {
      headers['x-correlation-id'] = ctx.correlationId;
    }
    let response: Response;
    try {
      response = await fetch(`${this.config.ocrApiUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctx?.signal,
      });
    } catch (e) {
      if (ctx?.signal?.aborted) {
        throw e; // caller (ResultPoller) maps aborts to OCR_TIMEOUT
      }
      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        `OCR API unreachable at ${this.config.ocrApiUrl}: ${(e as Error).name}`,
      );
    }
    const parsed: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const err = parsed as ApiErrorBody | null;
      const code = err?.error_code ?? err?.error?.code;
      const message = err?.message ?? err?.error?.message;
      throw new AclError(
        response.status,
        stableErrorCode(code),
        typeof message === 'string' && message.trim()
          ? message
          : `OCR API returned ${response.status}`,
      );
    }
    if (response.status !== expectedStatus) {
      throw new AclError(
        502,
        OcrErrorCode.Internal,
        `OCR API returned ${response.status}; expected ${expectedStatus}`,
      );
    }
    return parsed as T;
  }

  private requireShape<T>(
    body: unknown,
    what: string,
    guard: (b: unknown) => T | null,
  ): T {
    const value = body !== null && typeof body === 'object' && !Array.isArray(body)
      ? guard(body)
      : null;
    if (value === null) {
      throw new AclError(
        502,
        OcrErrorCode.Internal,
        `OCR API returned a malformed ${what} response`,
      );
    }
    return value;
  }
}
