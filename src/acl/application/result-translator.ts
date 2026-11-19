import { Inject, Injectable } from '@nestjs/common';
import {
  ARTIFACT_STORAGE,
  ArtifactStorage,
} from '../../adapters/storage/artifact-storage';
import { LegacyParseResponse } from '../../contracts/legacy';
import { JobResultView } from '../../contracts/ocr-v1';

/**
 * Translates the OCR job result back to the legacy parse contract: resolves
 * the searchable-PDF artifact reference through object storage and returns
 * it inline, because the plugin cannot reach the store itself.
 */
@Injectable()
export class ResultTranslator {
  constructor(
    @Inject(ARTIFACT_STORAGE) private readonly storage: ArtifactStorage,
  ) {}

  async toLegacy(
    result: JobResultView,
    correlationId?: string,
  ): Promise<LegacyParseResponse> {
    const archiveRef =
      result.artifacts.find((a) => a.kind === 'searchable_pdf')
        ?.artifact_ref ?? result.result_ref;
    const archive = archiveRef
      ? correlationId === undefined
        ? await this.storage.get(archiveRef)
        : await this.storage.get(archiveRef, correlationId)
      : null;
    return {
      job_id: result.job_id,
      text: result.text ?? '',
      archive_base64: archive ? archive.toString('base64') : null,
      page_count: result.page_count ?? null,
      warnings: result.warnings ?? [],
    };
  }
}
