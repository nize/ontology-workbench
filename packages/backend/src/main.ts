import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { MAX_SNAPSHOT_BYTES } from './saved-diagrams/snapshot.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useBodyParser('json', { limit: MAX_SNAPSHOT_BYTES });
  app.enableCors();
  // Node is PID 1 in the container image, so SIGTERM is ignored unless handled.
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT) || 4000);
}
bootstrap();
