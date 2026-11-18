import {
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { AclConfig } from '../../config/acl-config';
import { S3ArtifactStorage } from './s3-artifact-storage';

const config = {
  s3Endpoint: 'http://localhost:9000',
  s3Bucket: 'ocr-artifacts',
  s3AccessKey: 'key',
  s3SecretKey: 'secret',
  s3Region: 'us-east-1',
  s3ForcePathStyle: true,
} as AclConfig;

function fakeClient(body: Uint8Array | undefined) {
  const send = jest.fn(async (command: unknown) => {
    if (command instanceof GetObjectCommand) {
      return {
        Body:
          body === undefined
            ? undefined
            : { transformToByteArray: async () => body },
      };
    }
    return {};
  });

  return { send } as unknown as ConstructorParameters<
    typeof S3ArtifactStorage
  >[1] & { send: jest.Mock };
}

describe('S3ArtifactStorage (ACL)', () => {
  it('puts the input document under the caller-chosen key', async () => {
    const client = fakeClient(undefined);
    const storage = new S3ArtifactStorage(config, client);

    await storage.put(
      'inbox/abc-doc.pdf',
      Buffer.from([1, 2, 3]),
      'application/pdf',
    );

    const command = client.send.mock.calls[0][0] as PutObjectCommand;
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input.Bucket).toBe('ocr-artifacts');
    expect(command.input.Key).toBe('inbox/abc-doc.pdf');
    expect(command.input.ContentType).toBe('application/pdf');
    expect(command.input.Body).toEqual(Buffer.from([1, 2, 3]));
  });

  it('resolves a result reference back to bytes', async () => {
    const client = fakeClient(new Uint8Array([7, 7]));
    const storage = new S3ArtifactStorage(config, client);

    const bytes = await storage.get('outputs/job-1/archive.pdf');

    expect(bytes).toEqual(Buffer.from([7, 7]));
    const command = client.send.mock.calls[0][0] as GetObjectCommand;
    expect(command.input.Key).toBe('outputs/job-1/archive.pdf');
  });

  it('fails when the reference resolves to an empty body', async () => {
    const client = fakeClient(undefined);
    const storage = new S3ArtifactStorage(config, client);

    await expect(storage.get('missing')).rejects.toThrow(
      'Artifact not found: missing',
    );
  });
});
