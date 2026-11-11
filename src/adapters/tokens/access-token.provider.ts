/**
 * Port for the OAuth2 client-credentials token provider (scope `ocr`). The
 * real JWT/JWKS integration is coordinated by ocr-service#42; test doubles
 * implement this port meanwhile, and no authentication bypass exists for
 * production use.
 */
export interface AccessTokenProvider {
  getAccessToken(): Promise<string>;
}

export const ACCESS_TOKEN_PROVIDER = 'ACCESS_TOKEN_PROVIDER';
