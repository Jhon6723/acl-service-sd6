import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import { AclError } from '../errors';

/**
 * Inbound credential check for the legacy surface (scope acl). Interim
 * implementation: static bearer from ACL_BEARER_TOKEN until JWT/JWKS lands
 * via ocr-service#42. Fails closed both ways — a missing/mismatched token
 * gets 401, and an unconfigured server token gets 503 instead of a bypass.
 */
@Injectable()
export class AclScopeGuard implements CanActivate {
  constructor(@Inject(ACL_CONFIG) private readonly config: AclConfig) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.config.aclBearerToken) {
      throw new AclError(
        503,
        OcrErrorCode.Internal,
        'ACL_BEARER_TOKEN is not configured on the server',
      );
    }
    const request = context.switchToHttp().getRequest();
    if (
      request.headers['authorization'] !==
      `Bearer ${this.config.aclBearerToken}`
    ) {
      throw new AclError(
        401,
        'UNAUTHORIZED',
        'missing or invalid acl-scope bearer token',
      );
    }
    return true;
  }
}
