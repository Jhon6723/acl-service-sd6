import { Injectable } from '@nestjs/common';
import { LegacyParseRequest } from '../../contracts/legacy';
import { OcrJobOptions } from '../../contracts/ocr-v1';

/**
 * Explicit translation boundary: legacy per-document options become the
 * versioned options DTO of the OCR v1 contract. Nothing from the legacy
 * model (Django settings, parser concepts) crosses into the OCR request.
 */
@Injectable()
export class OptionsTranslator {
  toOcrOptions(request: LegacyParseRequest): OcrJobOptions {
    const options = request.options ?? {};
    return {
      ocr_mode: options.ocr_mode ?? 'auto',
      language: options.language ?? 'spa',
      produce_archive: options.produce_archive ?? true,
      ...options,
    };
  }
}
