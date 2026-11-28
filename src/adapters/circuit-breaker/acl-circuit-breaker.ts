import CircuitBreaker from 'opossum';
import { AclError } from '../../acl/errors';
import { OcrErrorCode } from '../../contracts/ocr-v1';
import type { AclConfig } from '../../config/acl-config';
import { JsonLogger } from '../../logging/json.logger';
import { runWithLogContext } from '../../logging/log-context';
import { aclCircuitBreakerState } from '../../observability/acl-metrics';

const BREAKER_OPEN_MESSAGE = 'Breaker is open';
const logger = new JsonLogger('acl-service');

function logBreakerEvent(
  dependency: string,
  event: string,
  level: 'log' | 'warn',
): void {
  const entry = { dependency, event: `circuit_breaker_${event}` };

  if (level === 'warn') {
    logger.warn(entry);
    return;
  }

  logger.log(entry);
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
  aclCircuitBreakerState.set({ dependency }, 0);

  breaker.on('open', () => {
    aclCircuitBreakerState.set({ dependency }, 1);
    logBreakerEvent(dependency, 'open', 'warn');
  });
  breaker.on('halfOpen', () => {
    aclCircuitBreakerState.set({ dependency }, 2);
    logBreakerEvent(dependency, 'half_open', 'log');
  });
  breaker.on('close', () => {
    aclCircuitBreakerState.set({ dependency }, 0);
    logBreakerEvent(dependency, 'close', 'log');
  });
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
      const entry = {
        dependency: breaker.name,
        event: 'circuit_breaker_rejected',
      };

      if (correlationId !== undefined) {
        runWithLogContext({ correlationId }, () => logger.warn(entry));
      } else {
        logger.warn(entry);
      }

      throw new AclError(
        503,
        OcrErrorCode.EngineUnavailable,
        `dependency ${breaker.name} is unavailable (circuit breaker open)`,
      );
    }
    throw error;
  }
}
