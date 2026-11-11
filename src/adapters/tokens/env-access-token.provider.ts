import { Inject, Injectable } from '@nestjs/common';
import { AclError } from '../../acl/errors';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import { AccessTokenProvider } from './access-token.provider';

/**
 * Interim AccessTokenProvider: returns the static OCR_BEARER_TOKEN until the
 * real client-credentials flow lands via ocr-service#42. When the variable
 * is unset, outbound calls fail explicitly — there is no unauthenticated
 * fallback, so a misconfigured deployment cannot silently bypass auth.
 */
@Injectable()
export class EnvAccessTokenProvider implements AccessTokenProvider {
  constructor(@Inject(ACL_CONFIG) private readonly config: AclConfig) {}

  getAccessToken(): Promise<string> {
    if (!this.config.ocrBearerToken) {
      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        'OCR_BEARER_TOKEN is not configured (interim credential until ocr-service#42)',
      );
    }
    return Promise.resolve(this.config.ocrBearerToken);
  }
}
