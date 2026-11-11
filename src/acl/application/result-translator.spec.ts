import { ArtifactStorage } from '../../adapters/storage/artifact-storage';
import { JobStatus, JobResultView } from '../../contracts/ocr-v1';
import { ResultTranslator } from './result-translator';

const result = (over: Partial<JobResultView> = {}): JobResultView => ({
  job_id: 'j1',
  status: JobStatus.Succeeded,
  text: 'extracted',
  page_count: 2,
  result_ref: null,
  artifacts: [],
  warnings: ['w1'],
  ...over,
});

describe('ResultTranslator', () => {
  it('resolves the searchable_pdf artifact through storage', async () => {
    const storage: ArtifactStorage = {
      put: jest.fn(),
      get: jest.fn(async () => Buffer.from('PDF-BYTES')),
    };
    const translator = new ResultTranslator(storage);
    const out = await translator.toLegacy(
      result({
        artifacts: [
          { kind: 'sidecar_text', artifact_ref: 'r/t' },
          { kind: 'searchable_pdf', artifact_ref: 'r/pdf' },
        ],
      }),
    );
    expect(storage.get).toHaveBeenCalledWith('r/pdf');
    expect(out).toEqual({
      job_id: 'j1',
      text: 'extracted',
      archive_base64: Buffer.from('PDF-BYTES').toString('base64'),
      page_count: 2,
      warnings: ['w1'],
    });
  });

  it('falls back to result_ref when no artifact list is present', async () => {
    const storage: ArtifactStorage = {
      put: jest.fn(),
      get: jest.fn(async () => Buffer.from('X')),
    };
    const translator = new ResultTranslator(storage);
    const out = await translator.toLegacy(result({ result_ref: 'r/bundle' }));
    expect(storage.get).toHaveBeenCalledWith('r/bundle');
    expect(out.archive_base64).toBe(Buffer.from('X').toString('base64'));
  });

  it('returns null archive when nothing was produced', async () => {
    const translator = new ResultTranslator({ put: jest.fn(), get: jest.fn() });
    const out = await translator.toLegacy(result());
    expect(out.archive_base64).toBeNull();
  });
});
