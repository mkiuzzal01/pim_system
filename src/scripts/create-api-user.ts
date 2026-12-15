import { NestFactory } from '@nestjs/core';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { AppModule } from '../app.module';
import { User, UserRole } from '../database/entities/user.entity';

async function bootstrap() {
  const email = process.argv[2];
  const name = process.argv[3] || email;

  if (!email) {
    console.error('Usage: node dist/scripts/create-api-user.js <email> [name]');
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const userRepo = app.get<Repository<User>>(getRepositoryToken(User));

    const existing = await userRepo.findOne({ where: { email } });
    if (existing) {
      console.error(`User with email ${email} already exists (id=${existing.id}, role=${existing.role}, active=${existing.isActive})`);
      process.exit(2);
    }

    const password = randomBytes(24).toString('base64url');

    const user = userRepo.create({
      email,
      password,
      name,
      role: UserRole.VIEWER,
      isActive: true,
    });

    const saved = await userRepo.save(user);

    console.log(JSON.stringify(
      {
        id: saved.id,
        email: saved.email,
        name: saved.name,
        role: saved.role,
        generatedPassword: password,
        note: 'Password is only shown once. For API access use issue-long-jwt.ts.',
      },
      null,
      2,
    ));
  } finally {
    await app.close();
  }
}

bootstrap().catch((err) => {
  console.error('Failed to create API user:', err);
  process.exit(1);
});
