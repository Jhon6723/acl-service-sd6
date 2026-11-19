/**
 * Outbound port toward S3-compatible object storage (ADR-0009 claim check).
 * The ACL uses it to upload input documents before creating the job and to
 * resolve result references afterwards. The S3/MinIO implementation is
 * coordinated by ocr-service#45; this port keeps the provider exchangeable.
 */
export interface ArtifactStorage {
  /** Stores content under the caller-chosen reference key. */
  put(
    artifactRef: string,
    content: Buffer,
    contentType: string,
    correlationId?: string,
  ): Promise<void>;
  /** Resolves a reference back to its content. */
  get(artifactRef: string, correlationId?: string): Promise<Buffer>;
}

export const ARTIFACT_STORAGE = 'ARTIFACT_STORAGE';
