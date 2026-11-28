import './observability/acl-tracing';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AclConfig, ConfigError, loadConfig } from './config/acl-config';
import { JsonLogger } from './logging/json.logger';
import { registerHttpMetrics } from './observability/http-metrics';

/** Slack above the base64 expansion for JSON fields and formatting. */
const BODY_OVERHEAD_BYTES = 64 * 1024;

async function bootstrap(): Promise<void> {
  // JSON logs to stdout (12FA Factor XI); the environment routes the stream.
  const logger = new JsonLogger('acl-service');

  // Validate the environment before creating the app so an invalid config
  // exits with an aggregated diagnostic instead of a Nest stack trace.
  let config: AclConfig;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      logger.error({ message: 'invalid configuration', problems: e.problems });
      process.exit(1);
    }
    throw e;
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger,
    bodyParser: false,
  });

  registerHttpMetrics(app.getHttpAdapter().getInstance());
  
  // The document travels base64-encoded: the HTTP body limit accounts for
  // the ~4/3 expansion plus the rest of the envelope. Requests beyond it
  // are rejected before reaching the facade.
  app.useBodyParser('json', {
    limit: Math.ceil((config.ocrMaxFileBytes * 4) / 3) + BODY_OVERHEAD_BYTES,
  });
  // Map body-parser's payload-too-large to the stable error envelope so the
  // plugin sees FILE_TOO_LARGE instead of a transport error it cannot read.
  app.use(
    (
      err: { type?: string } | undefined,
      _req: unknown,
      res: { status: (n: number) => { json: (b: unknown) => void } },
      next: (e?: unknown) => void,
    ) => {
      if (err?.type === 'entity.too.large') {
        return res.status(413).json({
          error: {
            code: 'FILE_TOO_LARGE',
            message: 'request body exceeds the configured limit',
          },
        });
      }
      next(err);
    },
  );
  await app.listen(config.port, '0.0.0.0');
  logger.log({ message: 'acl-service listening', port: config.port });
}

void bootstrap();
