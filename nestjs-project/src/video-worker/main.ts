import { NestFactory } from '@nestjs/core';
import { VideoWorkerModule } from './video-worker.module';

async function bootstrap(): Promise<void> {
  const worker = await NestFactory.createApplicationContext(VideoWorkerModule);
  worker.enableShutdownHooks();
}

void bootstrap();
