import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ExecutionContext } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import * as request from 'supertest';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UserRole } from '../database/entities/user.entity';

describe('ProductsController role enforcement', () => {
  let app: INestApplication;
  let currentUser: { id: string; email: string; role: UserRole } | null;

  const productsServiceMock = {
    findAll: jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, limit: 50, totalPages: 0 }),
    findOne: jest.fn().mockResolvedValue({ id: 'p1' }),
    getStatistics: jest.fn().mockResolvedValue({ total: 0 }),
    update: jest.fn().mockResolvedValue({ id: 'p1', updated: true }),
    toggleActive: jest.fn().mockResolvedValue({ id: 'p1', isActive: false }),
    bulkToggleActive: jest.fn().mockResolvedValue({ updated: 0 }),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [
        { provide: ProductsService, useValue: productsServiceMock },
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

  describe('GET /products (read)', () => {
    it.each([UserRole.ADMIN, UserRole.MANAGER, UserRole.VIEWER])(
      'allows %s',
      async (role) => {
        setUser(role);
        await request(app.getHttpServer()).get('/products').expect(200);
      },
    );
  });

  describe('GET /products/:id (read)', () => {
    it('allows VIEWER', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer()).get('/products/p1').expect(200);
    });
  });

  describe('PUT /products/:id (write)', () => {
    it('allows ADMIN', async () => {
      setUser(UserRole.ADMIN);
      await request(app.getHttpServer())
        .put('/products/p1')
        .send({ title: 'x' })
        .expect(200);
    });

    it('allows MANAGER', async () => {
      setUser(UserRole.MANAGER);
      await request(app.getHttpServer())
        .put('/products/p1')
        .send({ title: 'x' })
        .expect(200);
    });

    it('rejects VIEWER with 403', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer())
        .put('/products/p1')
        .send({ title: 'x' })
        .expect(403);
    });
  });

  describe('POST /products/:id/toggle-active (write)', () => {
    it('rejects VIEWER with 403', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer())
        .post('/products/p1/toggle-active')
        .expect(403);
    });

    it('allows ADMIN', async () => {
      setUser(UserRole.ADMIN);
      await request(app.getHttpServer())
        .post('/products/p1/toggle-active')
        .expect(201);
    });
  });

  describe('POST /products/bulk/toggle-active (write)', () => {
    it('rejects VIEWER with 403', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer())
        .post('/products/bulk/toggle-active')
        .send({ productIds: ['p1'], isActive: false })
        .expect(403);
    });

    it('allows MANAGER', async () => {
      setUser(UserRole.MANAGER);
      await request(app.getHttpServer())
        .post('/products/bulk/toggle-active')
        .send({ productIds: ['p1'], isActive: false })
        .expect(201);
    });
  });
});
