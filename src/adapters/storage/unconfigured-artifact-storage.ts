import { Injectable } from '@nestjs/common';
import { AclError } from '../../acl/errors';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import { ArtifactStorage } from './artifact-storage';

/**
 * Placeholder ArtifactStorage: the S3-compatible adapter is coordinated by
 * ocr-service#45 (ADR-0009 pending acceptance). The service boots without
 * storage configured, but any artifact access fails explicitly with
 * ENGINE_UNAVAILABLE instead of silently dropping binaries.
 */
@Injectable()
export class UnconfiguredArtifactStorage implements ArtifactStorage {
  private fail(): never {
    throw new AclError(
      503,
      OcrErrorCode.EngineUnavailable,
      'artifact storage adapter is not configured yet (pending ocr-service#45)',
    );
  }

  put(): Promise<void> {
    this.fail();
  }

  get(): Promise<Buffer> {
    this.fail();
  }
}
