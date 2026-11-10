import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ReadinessProbe } from './readiness';

const upProbe: ReadinessProbe = {
  name: 'fake-dep',
  check: async () => ({ status: 'up' }),
};

const downProbe: ReadinessProbe = {
  name: 'fake-dep',
  check: async () => ({ status: 'down', detail: 'connection refused' }),
};

describe('HealthController', () => {
  describe('live', () => {
    it('always reports up, even when a dependency is down', async () => {
      const controller = new HealthController([downProbe]);
      expect(controller.live()).toEqual({ status: 'up' });
      await expect(controller.ready()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      // liveness still reports up after readiness failed
      expect(controller.live()).toEqual({ status: 'up' });
    });
  });

  describe('ready', () => {
    it('reports up with per-probe checks when all probes pass', async () => {
      const controller = new HealthController([upProbe]);
      await expect(controller.ready()).resolves.toEqual({
        status: 'up',
        checks: { 'fake-dep': { status: 'up' } },
      });
    });

    it('reports up with no remote probes registered', async () => {
      const controller = new HealthController([]);
      await expect(controller.ready()).resolves.toEqual({
        status: 'up',
        checks: {},
      });
    });

    it('throws 503 with the failing probe detail', async () => {
      const controller = new HealthController([upProbe, downProbe]);
      try {
        await controller.ready();
        fail('ready() should have thrown');
      } catch (e) {
        expect(e).toBeInstanceOf(ServiceUnavailableException);
        const response = (e as ServiceUnavailableException).getResponse() as {
          status: string;
          checks: Record<string, { status: string; detail?: string }>;
        };
        expect(response.status).toBe('down');
        expect(response.checks['fake-dep']).toEqual({
          status: 'down',
          detail: 'connection refused',
        });
      }
    });
  });
});
