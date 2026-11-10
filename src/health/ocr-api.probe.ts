import { Inject, Injectable } from '@nestjs/common';
import { AclConfig } from '../config/acl-config';
import { ACL_CONFIG } from '../config/config.module';
import { ProbeResult, ReadinessProbe } from './readiness';

/**
 * Connectivity probe for the OCR API declared by OCR_API_URL. Any HTTP
 * response counts as reachable: the probe verifies network reachability, not
 * the health semantics of the OCR service itself.
 */
@Injectable()
export class OcrApiConnectivityProbe implements ReadinessProbe {
  readonly name = 'ocr-api';

  /** Reachability timeout; overridable in tests. */
  timeoutMs = 3_000;

  constructor(@Inject(ACL_CONFIG) private readonly config: AclConfig) {}

  async check(): Promise<ProbeResult> {
    try {
      await fetch(this.config.ocrApiUrl, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return { status: 'up' };
    } catch (e) {
      return {
        status: 'down',
        detail: `OCR API unreachable: ${(e as Error).name}`,
      };
    }
  }
}
