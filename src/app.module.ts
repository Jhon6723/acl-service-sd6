import { Module } from '@nestjs/common';
import { AclModule } from './acl/acl.module';
import { ConfigModule } from './config/config.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [ConfigModule, HealthModule, AclModule],
})
export class AppModule {}
