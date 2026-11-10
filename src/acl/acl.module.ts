import { Module } from '@nestjs/common';

/**
 * Anti-corruption layer module: shell for the parse facade implemented in
 * acl-service#2 (AclController, RequestValidator, OptionsTranslator,
 * ResultPoller, ResultTranslator per the C3-1 design). Kept empty on purpose;
 * ports and contract DTOs live in src/adapters and src/contracts.
 */
@Module({})
export class AclModule {}
