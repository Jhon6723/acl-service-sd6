import { loadConfig } from '../../config/acl-config';
import { CreateJobRequest } from '../../contracts/ocr-v1';
import { OcrHttpClient } from './ocr-api.http-client';

const request: CreateJobRequest = {
  filename: 'fixture.pdf',
  mime_type: 'application/pdf',
  artifact_ref: 'inbox/fixture.pdf',
  external_reference: 'document-42',
};

describe('OcrHttpClient wire-contract regression tests', () => {
  let client: OcrHttpClient;
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    client = new OcrHttpClient(
      loadConfig({ OCR_API_URL: 'http://ocr.invalid:3000' }),
      { getAccessToken: async () => 'fixture-token' },
    );
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());

  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  it('maps the flat error envelope published by the OCR API', async () => {
    fetchMock.mockResolvedValue(respond({
      statusCode: 400,
      error_code: 'INVALID_REQUEST',
      message: 'external_reference is required and must be a string or null',
    }, 400));
    await expect(client.createJob(request)).rejects.toMatchObject({
      httpStatus: 400,
      code: 'INVALID_REQUEST',
    });
  });

  it.each([200, 201])('rejects creation status %s instead of the published 202', async (status) => {
    fetchMock.mockResolvedValue(respond({ job_id: 'job-1', status: 'QUEUED' }, status));
    await expect(client.createJob(request)).rejects.toMatchObject({
      httpStatus: 502,
      code: 'INTERNAL',
    });
  });

  it('rejects an empty job identifier', async () => {
    fetchMock.mockResolvedValue(respond({ job_id: '', status: 'QUEUED' }, 202));
    await expect(client.createJob(request)).rejects.toMatchObject({
      httpStatus: 502,
      code: 'INTERNAL',
    });
  });

  it('maps a null payload to the stable malformed-response error', async () => {
    fetchMock.mockResolvedValue(respond(null, 202));
    await expect(client.createJob(request)).rejects.toMatchObject({
      httpStatus: 502,
      code: 'INTERNAL',
    });
  });

  it('accepts the published nonterminal PENDING state', async () => {
    fetchMock.mockResolvedValue(respond({
      job_id: 'job-1',
      status: 'PENDING',
      attempts: 0,
      error_code: null,
      created_at: '2026-01-15T12:00:00.000Z',
      updated_at: '2026-01-15T12:00:00.000Z',
    }));
    await expect(client.getJobStatus('job-1')).resolves.toMatchObject({
      job_id: 'job-1',
      status: 'PENDING',
    });
  });

  it('rejects a result belonging to a different job', async () => {
    fetchMock.mockResolvedValue(respond({
      job_id: 'another-job',
      status: 'SUCCEEDED',
      text: 'synthetic text',
      page_count: 1,
      result_ref: null,
      warnings: [],
    }));
    await expect(client.getJobResult('job-1')).rejects.toMatchObject({
      httpStatus: 502,
      code: 'INTERNAL',
    });
  });
});
