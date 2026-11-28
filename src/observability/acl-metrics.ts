import { Counter, Gauge } from 'prom-client';

export const aclParseResults = new Counter({
  name: 'acl_parse_results_total',
  help: 'Total de operaciones de parseo por resultado',
  labelNames: ['outcome'] as const,
  registers: [],
});

export const aclCircuitBreakerState = new Gauge({
  name: 'acl_circuit_breaker_state',
  help: 'Estado del circuit breaker: 0 cerrado, 1 abierto, 2 semiabierto',
  labelNames: ['dependency'] as const,
  registers: [],
});
