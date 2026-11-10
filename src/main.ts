import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AclConfig, ConfigError, loadConfig } from './config/acl-config';

async function bootstrap(): Promise<void> {
  // JSON logs to stdout (12FA Factor XI); the environment routes the stream.
  const logger = new ConsoleLogger('acl-service', { json: true });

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

  const app = await NestFactory.create(AppModule, { logger });
  await app.listen(config.port, '0.0.0.0');
  logger.log({ message: 'acl-service listening', port: config.port });
}

void bootstrap();
