import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { EnvironmentVariables } from '../config/env.validation';
import { JuntosSeFazClient } from './juntosefaz/juntosefaz.client';
import { PAYMENT_GATEWAY } from './payment-gateway.port';

@Module({
  providers: [
    {
      provide: PAYMENT_GATEWAY,
      inject: [ConfigService, PinoLogger],
      useFactory: (config: ConfigService<EnvironmentVariables, true>, logger: PinoLogger) => {
        logger.setContext(JuntosSeFazClient.name);
        return new JuntosSeFazClient({
          baseUrl: config.get('JUNTOSEFAZ_BASE_URL', { infer: true }),
          apiToken: config.get('JUNTOSEFAZ_API_TOKEN', { infer: true }),
          timeoutMs: config.get('JUNTOSEFAZ_TIMEOUT_MS', { infer: true }),
          logger,
        });
      },
    },
  ],
  exports: [PAYMENT_GATEWAY],
})
export class GatewayModule {}
