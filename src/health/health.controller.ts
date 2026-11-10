import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ProbeResult, READINESS_PROBES, ReadinessProbe } from './readiness';

export interface ReadinessReport {
  status: 'up' | 'down';
  checks: Record<string, ProbeResult>;
}

@Controller('health')
export class HealthController {
  constructor(
    @Inject(READINESS_PROBES) private readonly probes: ReadinessProbe[],
  ) {}

  /**
   * Liveness: the process is up and able to serve. Never checks remote
   * dependencies, so an OCR API outage does not mark the container as dead.
   */
  @Get('live')
  live(): { status: 'up' } {
    return { status: 'up' };
  }

  /**
   * Readiness: every required dependency must be reachable. Returns 503 with
   * the per-probe detail when any dependency is down.
   */
  @Get('ready')
  async ready(): Promise<ReadinessReport> {
    const checks: Record<string, ProbeResult> = {};
    for (const probe of this.probes) {
      checks[probe.name] = await probe.check();
    }
    const down = Object.values(checks).some((c) => c.status === 'down');
    const report: ReadinessReport = {
      status: down ? 'down' : 'up',
      checks,
    };
    if (down) {
      throw new ServiceUnavailableException(report);
    }
    return report;
  }
}
