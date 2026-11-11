import { HttpException } from '@nestjs/common';
import { OcrErrorCode } from '../contracts/ocr-v1';

/**
 * Domain error of the ACL: carries the HTTP status for the legacy surface
 * and a stable machine-readable code the plugin maps to ParseError. It
 * extends HttpException so guards and pipes produce the same error envelope
 * as controller code — and never an empty/fake success.
 */
export class AclError extends HttpException {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string,
  ) {
    super({ error: { code, message } }, httpStatus);
    this.name = 'AclError';
    // HttpException derives its message from the class name when the
    // response is an object; keep the actionable message instead.
    this.message = message;
  }
}

const KNOWN_CODES = new Set<string>(Object.values(OcrErrorCode));

/** Maps a remote/job error_code to the stable taxonomy; unknown -> INTERNAL. */
export function stableErrorCode(code: string | null | undefined): OcrErrorCode {
  return code && KNOWN_CODES.has(code)
    ? (code as OcrErrorCode)
    : OcrErrorCode.Internal;
}
