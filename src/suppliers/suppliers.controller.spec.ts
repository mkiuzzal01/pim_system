import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ExecutionContext } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import * as request from 'supertest';
import { SuppliersController } from './suppliers.controller';
import { SuppliersService } from './suppliers.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UserRole } from '../database/entities/user.entity';

describe('SuppliersController role enforcement', () => {
  let app: INestApplication;
  let currentUser: { id: string; email: string; role: UserRole } | null;

  const suppliersServiceMock = {
    findAll: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue({ id: 's1' }),
    updatePricingRules: jest.fn().mockResolvedValue({ id: 's1', pricingRules: {} }),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [SuppliersController],
      providers: [
        { provide: SuppliersService, useValue: suppliersServiceMock },
        RolesGuard,
      ],
    })
      .overrideGuard(AuthGuard('jwt'))
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          const req = ctx.switchToHttp().getRequest();
          if (!currentUser) return false;
          req.user = currentUser;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const setUser = (role: UserRole) => {
    currentUser = { id: 'u1', email: `${role}@test`, role };
  };

  describe('GET reads', () => {
    it.each([UserRole.ADMIN, UserRole.MANAGER, UserRole.VIEWER])(
      'allows %s to list',
      async (role) => {
        setUser(role);
        await request(app.getHttpServer()).get('/suppliers').expect(200);
      },
    );
  });

  describe('PUT /suppliers/:id/pricing (write)', () => {
    it('rejects VIEWER', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer())
        .put('/suppliers/s1/pricing')
        .send({ multiplier: 2 })
        .expect(403);
    });

    it('allows ADMIN', async () => {
      setUser(UserRole.ADMIN);
      await request(app.getHttpServer())
        .put('/suppliers/s1/pricing')
        .send({ multiplier: 2 })
        .expect(200);
    });

    it('allows MANAGER', async () => {
      setUser(UserRole.MANAGER);
      await request(app.getHttpServer())
        .put('/suppliers/s1/pricing')
        .send({ multiplier: 2 })
        .expect(200);
    });
  });
});
