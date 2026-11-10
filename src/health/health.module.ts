import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { OcrApiConnectivityProbe } from './ocr-api.probe';
import { READINESS_PROBES, ReadinessProbe } from './readiness';

@Module({
  controllers: [HealthController],
  providers: [
    OcrApiConnectivityProbe,
    {
      // Assembles the readiness probe list. New dependencies get appended
      // here (and injected) as they are implemented.
      provide: READINESS_PROBES,
      useFactory: (ocrApi: OcrApiConnectivityProbe): ReadinessProbe[] => [
        ocrApi,
      ],
      inject: [OcrApiConnectivityProbe],
    },
  ],
})
export class HealthModule {}
