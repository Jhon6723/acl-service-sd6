import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { LegacyParseRequest } from '../../contracts/legacy';
import { AclScopeGuard } from './acl.guard';
import { AclService } from '../application/acl.service';
import { AclError } from '../errors';
import { runWithLogContext } from '../../logging/log-context';
import { aclParseResults } from '../../observability/acl-metrics';

/**
 * Legacy-facing surface of the ACL. The thin plugin calls POST
 * /acl/v1/parse once and gets a synchronous-looking result; job mechanics,
 * polling and storage stay behind this facade.
 *
 * Correlation: the x-correlation-id header wins; when absent or different
 * from the body's correlation_id, a new id is generated/the header value is
 * used and the discrepancy is logged — never silently mixed.
 */
@Controller('acl/v1')
@UseGuards(AclScopeGuard)
export class AclController {
  private readonly logger = new Logger(AclController.name);

  constructor(private readonly acl: AclService) {}

  @Post('parse')
  @HttpCode(200)
  async parse(
    @Body() body: LegacyParseRequest,
    @Headers('x-correlation-id') headerCorrelation?: string,
  ) {
    const correlationId = this.resolveCorrelationId(
      headerCorrelation,
      body?.correlation_id,
    );

    return runWithLogContext({ correlationId }, async () => {
      try {
        const result = await this.acl.parse(body, correlationId);
        aclParseResults.inc({ outcome: 'success' });
        this.logger.log({ message: 'parse completed' });
        return result;
      } catch (e) {
        let outcome = 'upstream_failure';

        if (e instanceof AclError) {
          if (e.code === 'OCR_TIMEOUT' || e.httpStatus === 504) {
            outcome = 'timeout';
          } else if (e.httpStatus < 500) {
            outcome = 'domain_error';
          }

          this.logger.warn({
            message: 'parse failed',
            code: e.code,
            httpStatus: e.httpStatus,
          });
        } else {
          outcome = 'internal_error';
        }

        aclParseResults.inc({ outcome });
        throw e;
      }
    });
  }

  private resolveCorrelationId(header?: string, body?: string): string {
    if (header && body && header !== body) {
      this.logger.warn({
        message:
          'x-correlation-id header and body correlation_id differ; header wins',
        header,
        body,
      });
    }
    return header ?? body ?? randomUUID();
  }
}
