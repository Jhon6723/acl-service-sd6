import { Injectable } from '@nestjs/common';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { AclConfig } from '../../config/acl-config';
import type { ArtifactStorage } from './artifact-storage';

/**
 * S3-compatible ArtifactStorage (ADR-0009 claim check): the ACL uploads the
 * input document under inbox/{uuid}-{filename} before creating the job and
 * resolves the result reference afterwards. Only the object key travels in
 * the OCR contract — never the binary.
 */
@Injectable()
export class S3ArtifactStorage implements ArtifactStorage {
  private readonly client: S3Client;

  constructor(
    private readonly config: AclConfig,
    client?: S3Client,
  ) {
    this.client =
      client ??
      new S3Client({
        endpoint: config.s3Endpoint ?? undefined,
        region: config.s3Region,
        forcePathStyle: config.s3ForcePathStyle,
        credentials: {
          accessKeyId: config.s3AccessKey ?? '',
          secretAccessKey: config.s3SecretKey ?? '',
        },
      });
  }

  async put(
    artifactRef: string,
    content: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.s3Bucket ?? undefined,
        Key: artifactRef,
        Body: content,
        ContentType: contentType,
      }),
    );
  }

  async get(artifactRef: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.config.s3Bucket ?? undefined,
        Key: artifactRef,
      }),
    );

    if (response.Body === undefined) {
      throw new Error(`Artifact not found: ${artifactRef}`);
    }

    return Buffer.from(await response.Body.transformToByteArray());
  }
}
