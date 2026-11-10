import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { AppModule } from '../src/app.module';

/**
 * Health endpoints over real HTTP. A stub HTTP server stands in for the OCR
 * API: readiness probes it, liveness ignores it.
 */
describe('health endpoints (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let ocrStub: Server;
  let savedOcrApiUrl: string | undefined;

  beforeAll(async () => {
    savedOcrApiUrl = process.env.OCR_API_URL;

    ocrStub = createServer((_req, res) => {
      res.statusCode = 200;
      res.end('ok');
    });
    await new Promise<void>((resolve) =>
      ocrStub.listen(0, '127.0.0.1', resolve),
    );
    const ocrPort = (ocrStub.address() as AddressInfo).port;
    process.env.OCR_API_URL = `http://127.0.0.1:${ocrPort}`;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    const port = (app.getHttpServer().address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app?.close();
    if (savedOcrApiUrl === undefined) {
      delete process.env.OCR_API_URL;
    } else {
      process.env.OCR_API_URL = savedOcrApiUrl;
    }
  });

  it('GET /health/live returns 200 up', async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: 'up' });
  });

  it('GET /health/ready returns 200 while the OCR API is reachable', async () => {
    const res = await fetch(`${baseUrl}/health/ready`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      checks: Record<string, { status: string }>;
    };
    expect(body.status).toBe('up');
    expect(body.checks['ocr-api']).toEqual({ status: 'up' });
  });

  it('GET /health/ready returns 503 when the OCR API goes down, but liveness stays 200', async () => {
    await new Promise<void>((resolve) => ocrStub.close(() => resolve()));

    const ready = await fetch(`${baseUrl}/health/ready`);
    expect(ready.status).toBe(503);
    const body = (await ready.json()) as {
      status: string;
      checks: Record<string, { status: string }>;
    };
    expect(body.status).toBe('down');
    expect(body.checks['ocr-api'].status).toBe('down');

    // The key distinction: a dead dependency never kills liveness.
    const live = await fetch(`${baseUrl}/health/live`);
    expect(live.status).toBe(200);
  });
});
