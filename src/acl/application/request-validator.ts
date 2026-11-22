import { Inject, Injectable } from '@nestjs/common';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import { LegacyParseRequest } from '../../contracts/legacy';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import { AclError } from '../errors';

export interface ValidatedDocument {
  document: Buffer;
  filename: string;
  mimeType: string;
}

const MIME_RE = /^[\w.+-]+\/[\w.+-]+$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function invalid(message: string): AclError {
  return new AclError(400, OcrErrorCode.InvalidRequest, message);
}

/**
 * Defense at the entry point: validates the legacy request and decodes the
 * document BEFORE any call to the OCR API. Size is estimated from the base64
 * length first (cheap rejection without materializing the buffer).
 */
@Injectable()
export class RequestValidator {
  constructor(@Inject(ACL_CONFIG) private readonly config: AclConfig) {}

  validate(request: LegacyParseRequest): ValidatedDocument {
    if (!request || typeof request !== 'object') {
      throw invalid('request body must be a JSON object');
    }
    const { filename, mime_type, document_base64 } = request;

    if (typeof filename !== 'string' || filename.trim() === '') {
      throw invalid('filename is required');
    }
    if (typeof mime_type !== 'string' || !MIME_RE.test(mime_type)) {
      throw invalid('mime_type must be a valid type/subtype value');
    }
    if (typeof document_base64 !== 'string' || document_base64 === '') {
      throw invalid('document_base64 is required');
    }
    if (
      request.options !== undefined &&
      (typeof request.options !== 'object' || request.options === null)
    ) {
      throw invalid('options must be an object when present');
    }
    for (const field of ['external_reference', 'correlation_id'] as const) {
      if (request[field] !== undefined && typeof request[field] !== 'string') {
        throw invalid(`${field} must be a string when present`);
      }
    }
    if (
      request.metadata !== undefined &&
      (typeof request.metadata !== 'object' ||
        request.metadata === null ||
        Array.isArray(request.metadata))
    ) {
      throw invalid('metadata must be an object when present');
    }

    const b64 = document_base64.replace(/\s/g, '');
    if (!BASE64_RE.test(b64)) {
      throw invalid('document_base64 is not valid base64');
    }
    // decoded bytes = ceil(len * 3/4) minus padding; reject before decoding.
    const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    const estimatedBytes = Math.floor((b64.length * 3) / 4) - padding;
    if (estimatedBytes > this.config.ocrMaxFileBytes) {
      throw new AclError(
        413,
        OcrErrorCode.FileTooLarge,
        `decoded document exceeds OCR_MAX_FILE_BYTES (${this.config.ocrMaxFileBytes})`,
      );
    }

    const document = Buffer.from(b64, 'base64');
    if (document.length === 0) {
      throw invalid('document_base64 decodes to an empty document');
    }
    if (document.length > this.config.ocrMaxFileBytes) {
      throw new AclError(
        413,
        OcrErrorCode.FileTooLarge,
        `decoded document exceeds OCR_MAX_FILE_BYTES (${this.config.ocrMaxFileBytes})`,
      );
    }

    return { document, filename: filename.trim(), mimeType: mime_type };
  }
}
