import { Injectable } from '@nestjs/common';
import type CircuitBreaker from 'opossum';
import type { ArtifactStorage } from '../storage/artifact-storage';
import { fireOrUnavailable } from './acl-circuit-breaker';

/**
 * ArtifactStorage decorator with the same per-dependency breaker policy as
 * the OCR client (ADR-0008): an unavailable object storage fails fast with
 * ENGINE_UNAVAILABLE instead of blocking the parse budget.
 */
@Injectable()
export class CircuitBreakerArtifactStorage implements ArtifactStorage {
  constructor(
    private readonly inner: ArtifactStorage,
    private readonly breaker: CircuitBreaker,
  ) {}

  put(
    artifactRef: string,
    content: Buffer,
    contentType: string,
    correlationId?: string,
  ): Promise<void> {
    return fireOrUnavailable(
      this.breaker,
      () => this.inner.put(artifactRef, content, contentType),
      correlationId,
    );
  }

  get(artifactRef: string, correlationId?: string): Promise<Buffer> {
    return fireOrUnavailable(
      this.breaker,
      () => this.inner.get(artifactRef),
      correlationId,
    );
  }
}
