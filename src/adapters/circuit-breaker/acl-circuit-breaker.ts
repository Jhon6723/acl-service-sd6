import CircuitBreaker from 'opossum';
import { AclError } from '../../acl/errors';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import type { AclConfig } from '../../config/acl-config';

const BREAKER_OPEN_MESSAGE = 'Breaker is open';

function logBreakerEvent(
  dependency: string,
  event: string,
  level: 'log' | 'warn',
): void {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      service: 'acl-service',
      dependency,
      event: `circuit_breaker_${event}`,
    }),
  );
}

/** Remote 4xx means the dependency is alive; only real failures trip it. */
function isContractFailure(error: unknown): boolean {
  return (
    error instanceof AclError &&
    error.httpStatus >= 400 &&
    error.httpStatus < 500
  );
}

/**
 * Builds the opossum breaker that wraps one remote dependency (ADR-0008).
 * The deadline stays with the caller's AbortSignal budget, so the opossum
 * timeout is disabled; thresholds and the half-open probe delay come from
 * the environment. State transitions land in the JSON log stream.
 */
export function createAclBreaker(
  dependency: string,
  config: Pick<
    AclConfig,
    'aclCbErrorThresholdPct' | 'aclCbVolumeThreshold' | 'aclCbResetTimeoutMs'
  >,
): CircuitBreaker {
  const breaker = new CircuitBreaker(
    async (fn: () => Promise<unknown>) => fn(),
    {
      name: dependency,
      timeout: false,
      errorThresholdPercentage: config.aclCbErrorThresholdPct,
      volumeThreshold: config.aclCbVolumeThreshold,
      resetTimeout: config.aclCbResetTimeoutMs,
      errorFilter: (error: unknown) => isContractFailure(error),
    },
  );
  breaker.on('open', () => logBreakerEvent(dependency, 'open', 'warn'));
  breaker.on('halfOpen', () => logBreakerEvent(dependency, 'half_open', 'log'));
  breaker.on('close', () => logBreakerEvent(dependency, 'close', 'log'));
  return breaker;
}

/**
 * Runs fn through the dependency breaker. An open breaker fails fast with
 * ENGINE_UNAVAILABLE instead of occupying a Celery worker for the whole
 * parse budget; real errors pass through untouched.
 */
export async function fireOrUnavailable<T>(
  breaker: CircuitBreaker,
  fn: () => Promise<T>,
  correlationId?: string,
): Promise<T> {
  try {
    return (await breaker.fire(fn)) as T;
  } catch (error) {
    if (error instanceof Error && error.message === BREAKER_OPEN_MESSAGE) {
      console.warn(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'warn',
          service: 'acl-service',
          dependency: breaker.name,
          event: 'circuit_breaker_rejected',
          correlation_id: correlationId ?? null,
        }),
      );
      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        `dependency ${breaker.name} is unavailable (circuit breaker open)`,
      );
    }
    throw error;
  }
}
