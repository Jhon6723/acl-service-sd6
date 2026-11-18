import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose';
import type { JWTVerifyGetKey, JWTPayload } from 'jose';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import { AclError } from '../errors';

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  caller?: { sub?: string; clientId?: string };
}

/**
 * Inbound credential check for the legacy surface (scope acl, ADR-0012).
 * Validates the RS256 signature against the realm JWKS and checks issuer,
 * audience (acl-api), expiry and the acl scope. Fails closed: missing or
 * invalid credentials get 401, a missing scope gets 403 and an
 * unconfigured key source gets 503 instead of a bypass.
 */
@Injectable()
export class AclScopeGuard implements CanActivate {
  private jwks?: JWTVerifyGetKey;

  constructor(@Inject(ACL_CONFIG) private readonly config: AclConfig) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.config.aclJwtIssuer || !this.resolveJwksSource()) {
      throw new AclError(
        503,
        'AUTH_NOT_CONFIGURED',
        'JWT key material is not configured on the server (ACL_JWT_JWKS_URL or ACL_JWT_JWKS_JSON)',
      );
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers['authorization'];
    const token = (Array.isArray(authorization) ? authorization[0] : authorization)
      ?.match(/^Bearer (\S+)$/i)?.[1];

    if (!token) {
      throw new AclError(
        401,
        'UNAUTHORIZED',
        'missing or malformed bearer token',
      );
    }

    const payload = await this.verify(token);
    const scopes =
      typeof payload.scope === 'string' ? payload.scope.split(/\s+/) : [];

    if (!scopes.includes('acl')) {
      throw new AclError(
        403,
        'FORBIDDEN',
        "required scope 'acl' is missing",
      );
    }

    request.caller = {
      sub: payload.sub,
      clientId: this.clientId(payload),
    };

    return true;
  }

  private async verify(token: string): Promise<JWTPayload> {
    try {
      const { payload } = await jwtVerify(token, this.jwks as JWTVerifyGetKey, {
        algorithms: ['RS256'],
        issuer: this.config.aclJwtIssuer as string,
        audience: this.config.aclJwtAudience,
        requiredClaims: ['exp'],
      });
      return payload;
    } catch {
      throw new AclError(401, 'UNAUTHORIZED', 'invalid or expired access token');
    }
  }

  private resolveJwksSource(): JWTVerifyGetKey | null {
    if (this.jwks) {
      return this.jwks;
    }
    if (this.config.aclJwtJwksJson) {
      this.jwks = createLocalJWKSet(JSON.parse(this.config.aclJwtJwksJson));
      return this.jwks;
    }
    if (this.config.aclJwtJwksUrl) {
      this.jwks = createRemoteJWKSet(new URL(this.config.aclJwtJwksUrl));
      return this.jwks;
    }
    return null;
  }

  private clientId(payload: JWTPayload): string | undefined {
    if (typeof payload.azp === 'string') return payload.azp;
    const clientId = (payload as { client_id?: unknown }).client_id;
    if (typeof clientId === 'string') return clientId;
    return payload.sub;
  }
}
