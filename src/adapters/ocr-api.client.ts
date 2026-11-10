import {
  CreateJobRequest,
  CreateJobResponse,
  JobResultView,
  JobStatusView,
} from '../contracts/ocr-v1';

/**
 * Outbound port toward the OCR HTTP v1 API. The fetch-based implementation
 * lands with the parse facade (acl-service#2); circuit breaking may wrap it
 * later (ADR-0008, proposed) without changing this port.
 */
export interface OcrApiClient {
  createJob(request: CreateJobRequest): Promise<CreateJobResponse>;
  getJobStatus(jobId: string): Promise<JobStatusView>;
  getJobResult(jobId: string): Promise<JobResultView>;
}

export const OCR_API_CLIENT = 'OCR_API_CLIENT';
