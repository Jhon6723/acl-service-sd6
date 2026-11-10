/**
 * Readiness probes distinguish a live process from one whose required
 * dependencies are reachable. Liveness (/health/live) never runs probes, so a
 * remote outage cannot report the container as dead; readiness
 * (/health/ready) runs every registered probe.
 *
 * New dependencies register a probe by appending it to the READINESS_PROBES
 * factory in health.module.ts.
 */

export const READINESS_PROBES = 'READINESS_PROBES';

export interface ProbeResult {
  status: 'up' | 'down';
  detail?: string;
}

export interface ReadinessProbe {
  readonly name: string;
  check(): Promise<ProbeResult>;
}
