/**
 * Legacy-facing contract of the ACL (the "old model" side). This is the shape
 * the thin parser plugin in paperless-legacy (paperless_acl_parser) knows;
 * OCR-service concepts never leak past this file.
 *
 * The plugin calls POST /acl/v1/parse synchronously and receives the result
 * in LegacyParseResponse; failures use the LegacyErrorBody envelope.
 *
 * Binaries stay inline (base64) on THIS surface on purpose: the plugin runs
 * inside the monolith and does not reach object storage. The ACL is the
 * claim-check boundary — it uploads the document, sends artifact_ref to the
 * OCR API (ADR-0009), resolves result references and returns the archive
 * inline to the plugin.
 */

export interface LegacyParseRequest {
  filename: string;
  mime_type: string;
  /** Whole document, base64-encoded. */
  document_base64: string;
  options?: {
    ocr_mode?: string;
    language?: string;
    produce_archive?: boolean;
    [key: string]: unknown;
  };
  /** Legacy traceability reference (requester/document id). Not an identity. */
  external_reference?: string;
  /** End-to-end correlation; the x-correlation-id header wins on mismatch. */
  correlation_id?: string;
  /**
   * Opaque document metadata block (ADR-0015): title, correspondent, type,
   * tags, dates and read permissions the plugin can read at parse time.
   * The ACL forwards it untouched inside the OCR job; it never interprets
   * legacy domain fields.
   */
  metadata?: Record<string, unknown>;
}

export interface LegacyParseResponse {
  job_id: string;
  /** Extracted plain text for Document.content. */
  text: string;
  /** Searchable PDF, or null when not produced. */
  archive_base64: string | null;
  page_count: number | null;
  warnings: string[];
}

export interface LegacyErrorBody {
  error: {
    /** Stable machine-readable code mapped to ParseError by the plugin. */
    code: string;
    message: string;
  };
}
