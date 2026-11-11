import { OptionsTranslator } from './options-translator';

describe('OptionsTranslator', () => {
  const translator = new OptionsTranslator();

  it('applies documented defaults when options are absent', () => {
    expect(
      translator.toOcrOptions({
        filename: 'a.pdf',
        mime_type: 'application/pdf',
        document_base64: 'eA==',
      }),
    ).toEqual({ ocr_mode: 'auto', language: 'spa', produce_archive: true });
  });

  it('passes through explicit legacy options', () => {
    expect(
      translator.toOcrOptions({
        filename: 'a.pdf',
        mime_type: 'application/pdf',
        document_base64: 'eA==',
        options: { language: 'eng', produce_archive: false, dpi: 300 },
      }),
    ).toEqual({
      ocr_mode: 'auto',
      language: 'eng',
      produce_archive: false,
      dpi: 300,
    });
  });
});
