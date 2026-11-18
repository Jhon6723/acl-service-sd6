import { Inject, Injectable } from '@nestjs/common';
import { AclError } from '../../acl/errors';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import { AccessTokenProvider } from './access-token.provider';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
}

/**
 * OAuth2 Client Credentials token provider for outbound calls to the OCR
 * API (scope ocr, ADR-0012). Caches the token in memory and renews it
 * OCR_OAUTH_REFRESH_MARGIN_MS before its declared expiry; concurrent
 * callers share a single in-flight request. There is no unauthenticated
 * fallback: a misconfigured or unreachable IdP fails with
 * ENGINE_UNAVAILABLE.
 */
@Injectable()
export class OAuth2AccessTokenProvider implements AccessTokenProvider {
  private cached: { token: string; expiresAtMs: number } | null = null;
  private inflight: Promise<string> | null = null;

  constructor(@Inject(ACL_CONFIG) private readonly config: AclConfig) {}

  getAccessToken(): Promise<string> {
    const margin = this.config.ocrOauthRefreshMarginMs;
    if (this.cached && Date.now() < this.cached.expiresAtMs - margin) {
      return Promise.resolve(this.cached.token);
    }

    this.inflight ??= this.requestToken().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async requestToken(): Promise<string> {
    const {
      ocrOauthTokenUrl,
      ocrOauthClientId,
      ocrOauthClientSecret,
      ocrOauthScope,
    } = this.config;

    if (!ocrOauthTokenUrl || !ocrOauthClientId || !ocrOauthClientSecret) {
      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        'OAuth2 client credentials are not configured (OCR_OAUTH_TOKEN_URL, OCR_OAUTH_CLIENT_ID, OCR_OAUTH_CLIENT_SECRET)',
      );
    }

    let response: Response;
    try {
      response = await fetch(ocrOauthTokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: ocrOauthClientId,
          client_secret: ocrOauthClientSecret,
          scope: ocrOauthScope,
        }),
      });
    } catch {
      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        'OAuth2 token endpoint is unreachable',
      );
    }

    if (!response.ok) {
      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        `OAuth2 token endpoint rejected the credentials (HTTP ${response.status})`,
      );
    }

    const body = (await response.json().catch(() => null)) as TokenResponse | null;
    if (!body?.access_token || typeof body.access_token !== 'string') {
      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        'OAuth2 token endpoint returned a malformed response',
      );
    }

    const expiresInMs =
      typeof body.expires_in === 'number' && body.expires_in > 0
        ? body.expires_in * 1000
        : 60_000;
    this.cached = {
      token: body.access_token,
      expiresAtMs: Date.now() + expiresInMs,
    };

    return body.access_token;
  }
}
