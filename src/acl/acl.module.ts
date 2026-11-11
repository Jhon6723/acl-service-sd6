import { Module } from '@nestjs/common';
import { ACCESS_TOKEN_PROVIDER } from '../adapters/tokens/access-token.provider';
import { ARTIFACT_STORAGE } from '../adapters/storage/artifact-storage';
import { EnvAccessTokenProvider } from '../adapters/tokens/env-access-token.provider';
import { OcrHttpClient } from '../adapters/ocr-api/ocr-api.http-client';
import { OCR_API_CLIENT } from '../adapters/ocr-api/ocr-api.client';
import { UnconfiguredArtifactStorage } from '../adapters/storage/unconfigured-artifact-storage';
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
    OcrHttpClient,
    { provide: OCR_API_CLIENT, useExisting: OcrHttpClient },
    { provide: ACCESS_TOKEN_PROVIDER, useExisting: EnvAccessTokenProvider },
    { provide: ARTIFACT_STORAGE, useClass: UnconfiguredArtifactStorage },
  ],
})
export class AclModule {}
