import {
  CreateJobRequest,
  CreateJobResponse,
  JobResultView,
  JobStatusView,
} from '../../contracts/ocr-v1';

/**
 * Per-call context for outbound requests: cancellation within the polling
 * budget and the end-to-end correlation id propagated to the OCR API.
 */
export interface RequestContext {
  signal?: AbortSignal;
  correlationId?: string;
}

/**
 * Outbound port toward the OCR HTTP v1 API. The fetch-based implementation
 * lands with the parse facade (acl-service#2); circuit breaking may wrap it
 * later (ADR-0008, proposed) without changing this port.
 */
export interface OcrApiClient {
  createJob(
    request: CreateJobRequest,
    ctx?: RequestContext,
  ): Promise<CreateJobResponse>;
  getJobStatus(jobId: string, ctx?: RequestContext): Promise<JobStatusView>;
  getJobResult(jobId: string, ctx?: RequestContext): Promise<JobResultView>;
}

export const OCR_API_CLIENT = 'OCR_API_CLIENT';
