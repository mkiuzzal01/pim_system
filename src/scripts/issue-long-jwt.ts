import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppModule } from '../app.module';
import { User } from '../database/entities/user.entity';

async function bootstrap() {
  const email = process.argv[2];
  const expiresIn = process.argv[3] || '365d';

  if (!email) {
    console.error('Usage: node dist/scripts/issue-long-jwt.js <email> [expiresIn=365d]');
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const userRepo = app.get<Repository<User>>(getRepositoryToken(User));
    const jwtService = app.get(JwtService);

    const user = await userRepo.findOne({ where: { email } });
    if (!user) {
      console.error(`User with email ${email} not found`);
      process.exit(2);
    }
    if (!user.isActive) {
      console.error(`User ${email} is inactive — activate before issuing token`);
      process.exit(3);
    }

    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    const token = jwtService.sign(payload, { expiresIn });

    console.log(JSON.stringify(
      {
        email: user.email,
        role: user.role,
        userId: user.id,
        expiresIn,
        token,
      },
      null,
      2,
    ));
  } finally {
    await app.close();
  }
}

bootstrap().catch((err) => {
  console.error('Failed to issue token:', err);
  process.exit(1);
});
