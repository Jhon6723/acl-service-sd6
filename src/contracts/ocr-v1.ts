/**
 * Own copy of the OCR service HTTP contract v1 wire DTOs (the "new model"
 * side of the ACL).
 *
 * ADR-0007: the ACL maintains these DTOs itself and validates responses
 * against them; it never imports entities, enums or modules from the
 * ocr-service repository. Incompatible contract changes are handled by
 * versioning and coordination, not shared imports.
 *
 * ADR-0009 (claim check): binaries never travel in this contract. The ACL
 * uploads the input document to S3-compatible object storage and sends its
 * artifact_ref; result artifacts come back as references the ACL resolves
 * through the same storage port. Gap B6 resolved: the upload owner is the
 * ACL.
 *
 *   POST /v1/ocr/jobs              -> 202 + job id
 *   GET  /v1/ocr/jobs/{id}         -> job status
 *   GET  /v1/ocr/jobs/{id}/result  -> text + artifact references once SUCCEEDED
 */

export enum JobStatus {
  Pending = 'PENDING',
  Queued = 'QUEUED',
  Processing = 'PROCESSING',
  Succeeded = 'SUCCEEDED',
  Failed = 'FAILED',
}

/** Stable error-code taxonomy shared with the legacy plugin contract. */
export enum OcrErrorCode {
  UnsupportedMediaType = 'UNSUPPORTED_MEDIA_TYPE',
  FileTooLarge = 'FILE_TOO_LARGE',
  EncryptedPdf = 'ENCRYPTED_PDF',
  OcrTimeout = 'OCR_TIMEOUT',
  EngineUnavailable = 'ENGINE_UNAVAILABLE',
  Internal = 'INTERNAL',
  InvalidRequest = 'INVALID_REQUEST',
}

export interface OcrJobOptions {
  ocr_mode?: string;
  language?: string;
  produce_archive?: boolean;
  [key: string]: unknown;
}

export interface CreateJobRequest {
  filename: string;
  mime_type: string;
  /** Reference to the input document in S3-compatible storage (claim check);
   * uploaded by the ACL before creating the job. */
  artifact_ref: string;
  options?: OcrJobOptions;
  external_reference?: string;
  correlation_id?: string;
  /** Opaque document metadata block forwarded from the legacy parse
   * request (ADR-0015). */
  metadata?: Record<string, unknown>;
}

/** Wire shape of POST /v1/ocr/jobs -> 202. */
export interface CreateJobResponse {
  job_id: string;
  status: JobStatus;
}

/** Wire shape of GET /v1/ocr/jobs/{id}. */
export interface JobStatusView {
  job_id: string;
  status: JobStatus;
  error_code: OcrErrorCode | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

/** A produced artifact reference (e.g. searchable_pdf, sidecar_text). */
export interface ResultArtifact {
  kind: string;
  artifact_ref: string;
}

/** Wire shape of GET /v1/ocr/jobs/{id}/result. */
export interface JobResultView {
  job_id: string;
  status: JobStatus;
  text: string;
  page_count: number | null;
  /** Reference to the result bundle in object storage, when produced. */
  result_ref: string | null;
  artifacts: ResultArtifact[];
  warnings: string[];
}

/** Shared error envelope: { error: { code, message } }. */
export interface ApiErrorBody {
  statusCode?: number;
  error_code?: string;
  message?: string;
  error?: {
    code?: string;
    message?: string;
  };
}
