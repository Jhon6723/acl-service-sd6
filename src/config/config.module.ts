import { Global, Module, Provider } from '@nestjs/common';
import { AclConfig, loadConfig } from './acl-config';

export const ACL_CONFIG = 'ACL_CONFIG';

const configProvider: Provider = {
  provide: ACL_CONFIG,
  useFactory: (): AclConfig => loadConfig(),
};

/**
 * Global configuration module. A single validated AclConfig instance is
 * shared with every consumer; loadConfig() throws at bootstrap if the
 * environment is invalid, so injecting ACL_CONFIG always yields valid values.
 */
@Global()
@Module({ providers: [configProvider], exports: [ACL_CONFIG] })
export class ConfigModule {}
