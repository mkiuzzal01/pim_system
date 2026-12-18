import { config as loadEnv } from 'dotenv';

// Ensure .env on disk wins over stale OS/shell variables during local dev
loadEnv({ override: true });

import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));

  // Enable CORS
  app.enableCors({
    origin: process.env.CORS_ORIGINS?.split(',').map((o) => o.trim()) || [
      'http://localhost:5173',
    ],
    credentials: true,
  });

  // Cookie parser for httpOnly JWT cookies
  app.use(cookieParser());

  // Global exception filter - sanitize error responses
  app.useGlobalFilters(new GlobalExceptionFilter());

  // Set global prefix for all API routes
  app.setGlobalPrefix('api');

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Serve static files from client-dist (frontend)
  app.useStaticAssets(join(__dirname, '..', 'client-dist'), {
    index: false,
    prefix: '/',
  });

  // Swagger API documentation
  const config = new DocumentBuilder()
    .setTitle('DigiFun PIM API')
    .setDescription('Product Information Management System API')
    .setVersion('1.0')
    .addBearerAuth()
    .addApiKey(
      { type: 'apiKey', name: 'X-API-Key', in: 'header' },
      'api-key',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  // Serve frontend for all non-API routes (SPA fallback)
  app.use((req, res, next) => {
    if (!req.url.startsWith('/api')) {
      res.sendFile(join(__dirname, '..', 'client-dist', 'index.html'));
    } else {
      next();
    }
  });

  const port = process.env.PORT || 3000;
  await app.listen(port);

  console.log(`🚀 Application is running on: http://localhost:${port}`);
  console.log(`📚 API documentation available at: http://localhost:${port}/api`);
}
bootstrap();