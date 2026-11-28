import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { ARTIFACT_STORAGE } from '../src/adapters/storage/artifact-storage';
import { AppModule } from '../src/app.module';
import {
  applyTestAuthEnv,
  createTestAuth,
  signTestToken,
} from './helpers/test-auth';
import type { TestAuth } from './helpers/test-auth';
import { aclParseResults } from '../src/observability/acl-metrics';

/**
 * Facade e2e: the real OCR API is replaced by a stub HTTP server exposing
 * only the published v1 contract. ArtifactStorage is doubled in-memory;
 * everything else runs the real code over real HTTP.
 */

type Mode =
  | 'happy'
  | 'create-error'
  | 'job-failed'
  | 'malformed-status'
  | 'never-terminates';

interface CapturedRequest {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}

let mode: Mode = 'happy';
let failCode = 'INTERNAL';
let statusCalls = 0;
const captured: CapturedRequest[] = [];

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve(null);
      }
    });
  });
}

function ocrStub(): Server {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const body = await readBody(req);
    captured.push({ method: req.method!, url: req.url!, headers: req.headers, body });

    if (req.method === 'POST' && req.url === '/v1/ocr/jobs') {
      if (mode === 'create-error') {
        res.writeHead(415, { 'content-type': 'application/json' });
        return res.end(
          JSON.stringify({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'no' } }),
        );
      }
      res.writeHead(202, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ job_id: 'job-1', status: 'QUEUED' }));
    }

    if (req.method === 'GET' && req.url === '/v1/ocr/jobs/job-1') {
      statusCalls++;
      if (mode === 'malformed-status') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ unexpected: true }));
      }
      if (mode === 'job-failed') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(
          JSON.stringify({
            job_id: 'job-1',
            status: 'FAILED',
            error_code: failCode,
            error_message: 'boom',
            created_at: '',
            updated_at: '',
          }),
        );
      }
      if (mode === 'never-terminates') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(
          JSON.stringify({
            job_id: 'job-1',
            status: 'PROCESSING',
            error_code: null,
            error_message: null,
            created_at: '',
            updated_at: '',
          }),
        );
      }
      // happy: first poll PROCESSING, then SUCCEEDED
      const status = statusCalls === 1 ? 'PROCESSING' : 'SUCCEEDED';
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          job_id: 'job-1',
          status,
          error_code: null,
          error_message: null,
          created_at: '',
          updated_at: '',
        }),
      );
    }

    if (req.method === 'GET' && req.url === '/v1/ocr/jobs/job-1/result') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          job_id: 'job-1',
          status: 'SUCCEEDED',
          text: 'extracted text',
          page_count: 2,
          result_ref: null,
          artifacts: [{ kind: 'searchable_pdf', artifact_ref: 'out/job-1.pdf' }],
          warnings: ['w'],
        }),
      );
    }

    res.writeHead(404).end();
  });
}

const storage = new Map<string, Buffer>();
const storageDouble = {
  put: async (ref: string, content: Buffer) => void storage.set(ref, content),
  get: async (ref: string) => storage.get(ref)!,
};

async function getParseOutcomeCount(
  outcome: 'domain_error' | 'timeout' | 'upstream_failure',
): Promise<number> {
  const { values } = await aclParseResults.get();
  return values.find((sample) => sample.labels.outcome === outcome)?.value ?? 0;
}

describe('POST /acl/v1/parse (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let stub: Server;
  let saved: NodeJS.ProcessEnv;
  let auth: TestAuth;
  let aclToken: string;

  const env = {
    OCR_BEARER_TOKEN: 'out-tok',
    ACL_TIMEOUT_MS: '400',
    ACL_POLL_INTERVAL_MS: '20',
    OCR_MAX_FILE_BYTES: '1024',
  };

  const parse = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}/acl/v1/parse`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(aclToken ? { authorization: `Bearer ${aclToken}` } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    });

  const validBody = (over: Record<string, unknown> = {}) => ({
    filename: 'doc.pdf',
    mime_type: 'application/pdf',
    document_base64: Buffer.from('PDF').toString('base64'),
    options: { language: 'eng' },
    external_reference: 'doc-42',
    ...over,
  });

  beforeAll(async () => {
    saved = { ...process.env };
    auth = await createTestAuth();
    aclToken = await signTestToken(auth);
    stub = ocrStub();
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    Object.assign(process.env, env, {
      OCR_API_URL: `http://127.0.0.1:${(stub.address() as AddressInfo).port}`,
    });
    applyTestAuthEnv(auth);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ARTIFACT_STORAGE)
      .useValue(storageDouble)
      .compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app?.close();
    stub.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  });

  beforeEach(() => {
    mode = 'happy';
    statusCalls = 0;
    captured.length = 0;
    storage.clear();
  });

  it('returns the legacy parse response for a valid document', async () => {
    storage.set('out/job-1.pdf', Buffer.from('PDF-OUT'));
    const res = await parse(validBody());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      job_id: 'job-1',
      text: 'extracted text',
      archive_base64: Buffer.from('PDF-OUT').toString('base64'),
      page_count: 2,
      warnings: ['w'],
    });
  });

  it('sends the published contract to the OCR API: artifact_ref, options, references, tokens', async () => {
    storage.set('out/job-1.pdf', Buffer.from('PDF-OUT'));
    await parse(validBody({ correlation_id: 'corr-9' }), {
      'x-correlation-id': 'corr-9',
    });
    const create = captured.find((c) => c.method === 'POST');
    expect(create).toBeDefined();
    const req = create!.body as Record<string, unknown>;
    expect(req.filename).toBe('doc.pdf');
    expect(req.mime_type).toBe('application/pdf');
    expect(req.artifact_ref).toMatch(/^inbox\//);
    expect(req).not.toHaveProperty('content_base64');
    expect(req.options).toMatchObject({
      ocr_mode: 'auto',
      language: 'eng',
      produce_archive: true,
    });
    expect(req.external_reference).toBe('doc-42');
    expect(req.correlation_id).toBe('corr-9');
    expect(create!.headers.authorization).toBe('Bearer out-tok');
    expect(create!.headers['x-correlation-id']).toBe('corr-9');
    // the binary reached storage under the sent reference
    expect(storage.get(req.artifact_ref as string)?.toString()).toBe('PDF');
  });

  it('forwards the opaque metadata block to the OCR API untouched', async () => {
    storage.set('out/job-1.pdf', Buffer.from('PDF-OUT'));
    const metadata = {
      title: 'Factura FE-2026',
      correspondent: 'Acme Ltda.',
      permissions: { owner_user_id: 7, viewer_user_ids: [7, 12] },
    };
    await parse(validBody({ metadata }));
    const create = captured.find((c) => c.method === 'POST');
    const req = create!.body as Record<string, unknown>;
    expect(req.metadata).toEqual(metadata);
  });

  it('omits the metadata key in the OCR request when the legacy body omits it', async () => {
    storage.set('out/job-1.pdf', Buffer.from('PDF-OUT'));
    await parse(validBody());
    const create = captured.find((c) => c.method === 'POST');
    const req = create!.body as Record<string, unknown>;
    expect(req).not.toHaveProperty('metadata');
  });

  it('rejects requests without a valid bearer token', async () => {
    const res = await fetch(`${baseUrl}/acl/v1/parse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody()),
    });
    expect(res.status).toBe(401);
    const forged = await signTestToken(await createTestAuth());
    const wrong = await parse(validBody(), {
      authorization: `Bearer ${forged}`,
    });
    expect(wrong.status).toBe(401);
  });

  it('rejects a token issued for the OCR surface: missing acl scope', async () => {
    const ocrScoped = await signTestToken(auth, { scope: 'ocr' });
    const res = await parse(validBody(), {
      authorization: `Bearer ${ocrScoped}`,
    });
    expect(res.status).toBe(403);
  });

  it('rejects a malformed request with INVALID_REQUEST before calling OCR', async () => {
    const before = await getParseOutcomeCount('domain_error');

    const res = await parse({ filename: 'x.pdf' });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'INVALID_REQUEST' },
    });
    expect(captured).toHaveLength(0);
    expect(await getParseOutcomeCount('domain_error')).toBe(before + 1);
  });

  it('rejects a decoded document over the limit with FILE_TOO_LARGE, before OCR', async () => {
    const big = Buffer.alloc(2048, 1).toString('base64');
    const res = await parse(validBody({ document_base64: big }));
    expect(res.status).toBe(413);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'FILE_TOO_LARGE' },
    });
    expect(captured).toHaveLength(0);
  });

  it('maps an OCR API error envelope to the stable code', async () => {
    mode = 'create-error';
    const res = await parse(validBody());
    expect(res.status).toBe(415);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'UNSUPPORTED_MEDIA_TYPE' },
    });
  });

  it.each(['ENCRYPTED_PDF', 'UNSUPPORTED_MEDIA_TYPE', 'INTERNAL'])(
    'maps a failed job error_code %s to the error envelope',
    async (code) => {
      mode = 'job-failed';
      failCode = code;
      const res = await parse(validBody());
      expect(res.status).toBe(502);
      await expect(res.json()).resolves.toMatchObject({
        error: { code },
      });
    },
  );

  it('produces an explicit error on a malformed remote response, not an empty success', async () => {
    mode = 'malformed-status';
    const res = await parse(validBody());
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'INTERNAL' },
    });
  });

  it('returns OCR_TIMEOUT when the job never terminates inside the budget', async () => {
    mode = 'never-terminates';
    const before = await getParseOutcomeCount('timeout');

    const res = await parse(validBody());

    expect(res.status).toBe(504);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'OCR_TIMEOUT' },
    });
    // polling terminated: no request may outlive the budget
    const elapsed = statusCalls;
    expect(elapsed).toBeGreaterThan(1);
    expect(await getParseOutcomeCount('timeout')).toBe(before + 1);
  });

  it('propagates the x-correlation-id header and generates one when absent', async () => {
    storage.set('out/job-1.pdf', Buffer.from('PDF-OUT'));
    await parse(validBody());
    const create = captured.find((c) => c.method === 'POST');
    const generated = (create!.body as Record<string, unknown>)
      .correlation_id as string;
    expect(generated).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(create!.headers['x-correlation-id']).toBe(generated);
  });

  // Keep last: it kills the stub server for the rest of the suite.
  it('returns ENGINE_UNAVAILABLE when the OCR API is unreachable', async () => {
    await new Promise<void>((r) => stub.close(() => r()));
    const before = await getParseOutcomeCount('upstream_failure');

    const res = await parse(validBody());

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'ENGINE_UNAVAILABLE' },
    });
    expect(await getParseOutcomeCount('upstream_failure')).toBe(before + 1);
  });
});
