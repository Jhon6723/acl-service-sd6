import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { ARTIFACT_STORAGE } from '../src/adapters/storage/artifact-storage';
import { AppModule } from '../src/app.module';

/**
 * Real Keycloak integration for the ACL (ADR-0012). Skipped unless the
 * environment points at a running IdP:
 *
 *   KEYCLOAK_ISSUER                e.g. http://localhost:8081/realms/paperless-ocr
 *   KEYCLOAK_PLUGIN_CLIENT_ID      client allowed to call this surface (acl)
 *   KEYCLOAK_PLUGIN_CLIENT_SECRET
 *   KEYCLOAK_ACL_CLIENT_ID         client the ACL uses to call the OCR API
 *   KEYCLOAK_ACL_CLIENT_SECRET
 *
 * The OCR API itself stays stubbed: this suite proves the real inbound JWT
 * validation and the real outbound OAuth2 token fetch — the captured
 * authorization header must carry a JWT signed by Keycloak.
 */

const issuer = process.env.KEYCLOAK_ISSUER?.trim() ?? '';
const pluginClient = {
  id: process.env.KEYCLOAK_PLUGIN_CLIENT_ID?.trim() ?? '',
  secret: process.env.KEYCLOAK_PLUGIN_CLIENT_SECRET?.trim() ?? '',
};
const aclClient = {
  id: process.env.KEYCLOAK_ACL_CLIENT_ID?.trim() ?? '',
  secret: process.env.KEYCLOAK_ACL_CLIENT_SECRET?.trim() ?? '',
};

const ready =
  issuer.length > 0 &&
  pluginClient.id.length > 0 &&
  pluginClient.secret.length > 0 &&
  aclClient.id.length > 0 &&
  aclClient.secret.length > 0;

const maybeDescribe = ready ? describe : describe.skip;

async function fetchToken(client: {
  id: string;
  secret: string;
}): Promise<string> {
  const response = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: client.id,
      client_secret: client.secret,
    }),
  });
  if (!response.ok) {
    throw new Error(
      `Keycloak token endpoint rejected ${client.id}: HTTP ${response.status}`,
    );
  }
  const body = (await response.json()) as { access_token?: string };
  return body.access_token as string;
}

function decodeClaims(token: string): Record<string, unknown> {
  return JSON.parse(
    Buffer.from(token.split('.')[1], 'base64url').toString(),
  ) as Record<string, unknown>;
}

maybeDescribe('Keycloak JWT integration (real IdP)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let stub: Server;
  let saved: NodeJS.ProcessEnv;
  let capturedAuth: string | undefined;

  const storage = new Map<string, Buffer>();

  beforeAll(async () => {
    saved = { ...process.env };

    stub = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/ocr/jobs') {
        capturedAuth = req.headers.authorization;
        res.writeHead(202, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ job_id: 'job-1', status: 'QUEUED' }));
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));

    Object.assign(process.env, {
      OCR_API_URL: `http://127.0.0.1:${(stub.address() as AddressInfo).port}`,
      ACL_JWT_ISSUER: issuer,
      ACL_JWT_AUDIENCE: 'acl-api',
      ACL_JWT_JWKS_URL: `${issuer}/protocol/openid-connect/certs`,
      OCR_OAUTH_TOKEN_URL: `${issuer}/protocol/openid-connect/token`,
      OCR_OAUTH_CLIENT_ID: aclClient.id,
      OCR_OAUTH_CLIENT_SECRET: aclClient.secret,
      OCR_OAUTH_SCOPE: 'ocr',
      ACL_TIMEOUT_MS: '5000',
      ACL_POLL_INTERVAL_MS: '500',
    });
    delete process.env.ACL_JWT_JWKS_JSON;
    delete process.env.OCR_BEARER_TOKEN;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ARTIFACT_STORAGE)
      .useValue({
        put: async (ref: string, content: Buffer) =>
          void storage.set(ref, content),
        get: async (ref: string) => storage.get(ref),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app?.close();
    stub?.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, saved);
  });

  const parse = (token?: string) =>
    fetch(`${baseUrl}/acl/v1/parse`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        filename: 'doc.pdf',
        mime_type: 'application/pdf',
        document_base64: Buffer.from('PDF').toString('base64'),
        external_reference: 'keycloak-it',
      }),
    });

  it('accepts a real token from the plugin client (scope acl)', async () => {
    const token = await fetchToken(pluginClient);
    const res = await parse(token);
    // The parse proceeds past the guard; downstream polling may end in a
    // domain error but never in an auth rejection.
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('sends a real Keycloak-issued token to the OCR API', async () => {
    const token = await fetchToken(pluginClient);
    await parse(token);

    expect(capturedAuth).toMatch(/^Bearer /);
    const outbound = capturedAuth!.replace('Bearer ', '');
    const claims = decodeClaims(outbound);
    expect(claims.iss).toBe(issuer);
    expect(claims.aud).toBe('ocr-api');
    expect(claims.azp).toBe(aclClient.id);
    expect(String(claims.scope)).toContain('ocr');
  });

  it('rejects a real token from the ocr-surface client (defense in depth)', async () => {
    const ocrToken = await fetchToken(aclClient);
    const res = await parse(ocrToken);
    expect(res.status).toBe(401);
  });

  it('rejects requests without a token', async () => {
    const res = await parse();
    expect(res.status).toBe(401);
  });
});
