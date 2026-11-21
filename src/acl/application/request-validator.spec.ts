import { AclConfig } from '../../config/acl-config';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import { AclError } from '../errors';
import { RequestValidator } from './request-validator';

const config = (max: number): AclConfig => ({
  ocrApiUrl: 'http://ocr:3001',
  port: 3000,
  aclTimeoutMs: 120_000,
  aclPollIntervalMs: 2_000,
  ocrMaxFileBytes: max,
  ocrBearerToken: null,
  aclJwtIssuer: null,
  aclJwtAudience: 'acl-api',
  aclJwtJwksUrl: null,
  aclJwtJwksJson: null,
  ocrOauthTokenUrl: null,
  ocrOauthClientId: null,
  ocrOauthClientSecret: null,
  ocrOauthScope: 'ocr',
  ocrOauthRefreshMarginMs: 15_000,
  s3Endpoint: null,
  s3Bucket: null,
  s3AccessKey: null,
  s3SecretKey: null,
  s3Region: 'us-east-1',
  s3ForcePathStyle: true,
  aclCbErrorThresholdPct: 50,
  aclCbVolumeThreshold: 5,
  aclCbResetTimeoutMs: 30_000,
});

const valid = () => ({
  filename: 'doc.pdf',
  mime_type: 'application/pdf',
  document_base64: Buffer.from('hello').toString('base64'),
});

describe('RequestValidator', () => {
  const validator = new RequestValidator(config(1024));

  it('accepts a valid request and decodes the document', () => {
    const result = validator.validate(valid());
    expect(result.document.toString()).toBe('hello');
    expect(result.mimeType).toBe('application/pdf');
  });

  it.each([
    [{}, 'filename is required'],
    [{ ...valid(), filename: ' ' }, 'filename is required'],
    [{ ...valid(), mime_type: 'pdf' }, 'mime_type must be a valid'],
    [{ ...valid(), document_base64: '' }, 'document_base64 is required'],
    [
      { ...valid(), document_base64: '%%%not-base64%%%' },
      'document_base64 is not valid base64',
    ],
    [{ ...valid(), options: 42 }, 'options must be an object'],
    [
      { ...valid(), external_reference: 123 },
      'external_reference must be a string',
    ],
    [{ ...valid(), metadata: 'title' }, 'metadata must be an object'],
    [{ ...valid(), metadata: [1, 2] }, 'metadata must be an object'],
  ])('rejects invalid input with INVALID_REQUEST: %j', (body, message) => {
    try {
      validator.validate(body as never);
      fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(AclError);
      const err = e as AclError;
      expect(err.httpStatus).toBe(400);
      expect(err.code).toBe(OcrErrorCode.InvalidRequest);
      expect(err.message).toContain(message);
    }
  });

  it('rejects an oversized decoded document with FILE_TOO_LARGE', () => {
    const small = new RequestValidator(config(4));
    try {
      small.validate(valid());
      fail('should have thrown');
    } catch (e) {
      expect((e as AclError).httpStatus).toBe(413);
      expect((e as AclError).code).toBe(OcrErrorCode.FileTooLarge);
    }
  });

  it('rejects a huge base64 payload by estimate without decoding it all', () => {
    const small = new RequestValidator(config(10));
    const huge = 'A'.repeat(400); // decodes to ~300 bytes >> 10
    try {
      small.validate({ ...valid(), document_base64: huge });
      fail('should have thrown');
    } catch (e) {
      expect((e as AclError).code).toBe(OcrErrorCode.FileTooLarge);
    }
  });
});
