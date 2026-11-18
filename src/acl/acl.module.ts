import { Module } from '@nestjs/common';
import { ACCESS_TOKEN_PROVIDER } from '../adapters/tokens/access-token.provider';
import { ARTIFACT_STORAGE } from '../adapters/storage/artifact-storage';
import { createAclBreaker } from '../adapters/circuit-breaker/acl-circuit-breaker';
import { CircuitBreakerArtifactStorage } from '../adapters/circuit-breaker/circuit-breaker-artifact-storage';
import { CircuitBreakerOcrApiClient } from '../adapters/circuit-breaker/circuit-breaker-ocr-api.client';
import { EnvAccessTokenProvider } from '../adapters/tokens/env-access-token.provider';
import { OAuth2AccessTokenProvider } from '../adapters/tokens/oauth2-access-token.provider';
import { OcrHttpClient } from '../adapters/ocr-api/ocr-api.http-client';
import { OCR_API_CLIENT } from '../adapters/ocr-api/ocr-api.client';
import { UnconfiguredArtifactStorage } from '../adapters/storage/unconfigured-artifact-storage';
import { AclConfig } from '../config/acl-config';
import { ACL_CONFIG } from '../config/config.module';
import { AclController } from './presentation/acl.controller';
import { AclScopeGuard } from './presentation/acl.guard';
import { AclService } from './application/acl.service';
import { OptionsTranslator } from './application/options-translator';
import { RequestValidator } from './application/request-validator';
import { ResultPoller } from './application/result-poller';
import { ResultTranslator } from './application/result-translator';

/**
 * Anti-corruption layer: the parse facade components per the C3-1 design.
 * Outbound integrations are bound to ports — the S3-compatible
 * ArtifactStorage arrives with ocr-service#45 and the real token provider
 * with ocr-service#42; doubles only exist in tests.
 */
@Module({
  controllers: [AclController],
  providers: [
    AclScopeGuard,
    AclService,
    RequestValidator,
    OptionsTranslator,
    ResultPoller,
    ResultTranslator,
    EnvAccessTokenProvider,
    OAuth2AccessTokenProvider,
    OcrHttpClient,
    UnconfiguredArtifactStorage,
    {
      // ADR-0008: one opossum breaker per remote dependency; an open
      // breaker fails fast with ENGINE_UNAVAILABLE instead of blocking
      // the whole parse budget.
      provide: OCR_API_CLIENT,
      useFactory: (client: OcrHttpClient, config: AclConfig) =>
        new CircuitBreakerOcrApiClient(
          client,
          createAclBreaker('ocr-api', config),
        ),
      inject: [OcrHttpClient, ACL_CONFIG],
    },
    {
      // ADR-0012: OAuth2 client credentials when OCR_OAUTH_TOKEN_URL is
      // configured; the env token stays as the local/dev fallback and both
      // fail closed when unset — no unauthenticated path.
      provide: ACCESS_TOKEN_PROVIDER,
      useFactory: (config: AclConfig) =>
        config.ocrOauthTokenUrl
          ? new OAuth2AccessTokenProvider(config)
          : new EnvAccessTokenProvider(config),
      inject: [ACL_CONFIG],
    },
    {
      provide: ARTIFACT_STORAGE,
      useFactory: (
        storage: UnconfiguredArtifactStorage,
        config: AclConfig,
      ) =>
        new CircuitBreakerArtifactStorage(
          storage,
          createAclBreaker('artifact-storage', config),
        ),
      inject: [UnconfiguredArtifactStorage, ACL_CONFIG],
    },
  ],
})
export class AclModule {}
