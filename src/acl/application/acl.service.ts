import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AclError } from '../errors';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import {
  ARTIFACT_STORAGE,
  ArtifactStorage,
} from '../../adapters/storage/artifact-storage';
import {
  OCR_API_CLIENT,
  OcrApiClient,
} from '../../adapters/ocr-api/ocr-api.client';
import { AclConfig } from '../../config/acl-config';
import { ACL_CONFIG } from '../../config/config.module';
import {
  LegacyParseRequest,
  LegacyParseResponse,
} from '../../contracts/legacy';
import { OptionsTranslator } from './options-translator';
import { RequestValidator } from './request-validator';
import { ResultPoller } from './result-poller';
import { ResultTranslator } from './result-translator';
import { updateLogContext } from '../../logging/log-context';

/**
 * Facade orchestration (C3-1): turns the synchronous legacy parse() call
 * into the asynchronous OCR job lifecycle — validate, upload the binary via
 * claim check, create the job, poll within the total budget, fetch and
 * translate the result.
 */
@Injectable()
export class AclService {
  private readonly logger = new Logger(AclService.name);

  constructor(
    private readonly validator: RequestValidator,
    private readonly options: OptionsTranslator,
    private readonly poller: ResultPoller,
    private readonly translator: ResultTranslator,
    @Inject(OCR_API_CLIENT) private readonly client: OcrApiClient,
    @Inject(ARTIFACT_STORAGE) private readonly storage: ArtifactStorage,
    @Inject(ACL_CONFIG) private readonly config: AclConfig,
  ) {}

  async parse(
    request: LegacyParseRequest,
    correlationId: string,
  ): Promise<LegacyParseResponse> {
    const { document, filename, mimeType } = this.validator.validate(request);
    const deadline = Date.now() + this.config.aclTimeoutMs;
    this.logger.log(`ACL parse started for ${filename}`);

    // Claim check (ADR-0009): the binary goes to storage; the contract only
    // carries the reference.
    const artifactRef = `inbox/${randomUUID()}-${filename}`;
    await this.storage.put(artifactRef, document, mimeType, correlationId);

    let job;
    try {
      job = await this.client.createJob(
        {
          filename,
          mime_type: mimeType,
          artifact_ref: artifactRef,
          options: this.options.toOcrOptions(request),
          external_reference: request.external_reference,
          correlation_id: correlationId,
          metadata: request.metadata,
        },
        {
          signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
          correlationId,
        },
      );
    } catch (e) {
      throw this.mapAbort(e);
    }

    updateLogContext({ jobId: job.job_id });
    this.logger.log(`OCR job ${job.job_id} created; waiting for completion`);
    await this.poller.waitForCompletion(job.job_id, deadline, correlationId);

    try {
      const result = await this.client.getJobResult(job.job_id, {
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        correlationId,
      });
      const legacy = await this.translator.toLegacy(result, correlationId);
      this.logger.log(`OCR job ${job.job_id} completed`);
      return legacy;
    } catch (e) {
      throw this.mapAbort(e);
    }
  }

  /** A fetch aborted by the budget signal means the deadline expired. */
  private mapAbort(e: unknown): never {
    const name = (e as { name?: string })?.name;
    if (name === 'AbortError' || name === 'TimeoutError') {
      throw new AclError(
        504,
        OcrErrorCode.OcrTimeout,
        `OCR call exceeded the ${this.config.aclTimeoutMs} ms budget`,
      );
    }
    throw e;
  }
}
