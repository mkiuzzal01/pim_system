import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ExecutionContext } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import * as request from 'supertest';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UserRole } from '../database/entities/user.entity';

describe('CategoriesController role enforcement', () => {
  let app: INestApplication;
  let currentUser: { id: string; email: string; role: UserRole } | null;

  const categoriesServiceMock = {
    findAll: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue({ id: 'c1' }),
    getTree: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'c1' }),
    update: jest.fn().mockResolvedValue({ id: 'c1' }),
    remove: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [CategoriesController],
      providers: [
        { provide: CategoriesService, useValue: categoriesServiceMock },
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
    it('VIEWER can list', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer()).get('/categories').expect(200);
    });

    it('VIEWER can fetch tree', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer()).get('/categories/tree').expect(200);
    });

    it('VIEWER can fetch one', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer()).get('/categories/c1').expect(200);
    });
  });

  describe('POST /categories (write)', () => {
    it('rejects VIEWER', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer())
        .post('/categories')
        .send({ name: 'x' })
        .expect(403);
    });

    it('allows ADMIN', async () => {
      setUser(UserRole.ADMIN);
      await request(app.getHttpServer())
        .post('/categories')
        .send({ name: 'x' })
        .expect(201);
    });
  });

  describe('PUT /categories/:id (write)', () => {
    it('rejects VIEWER', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer())
        .put('/categories/c1')
        .send({ name: 'x' })
        .expect(403);
    });

    it('allows MANAGER', async () => {
      setUser(UserRole.MANAGER);
      await request(app.getHttpServer())
        .put('/categories/c1')
        .send({ name: 'x' })
        .expect(200);
    });
  });

  describe('DELETE /categories/:id (write)', () => {
    it('rejects VIEWER', async () => {
      setUser(UserRole.VIEWER);
      await request(app.getHttpServer())
        .delete('/categories/c1')
        .expect(403);
    });

    it('allows ADMIN', async () => {
      setUser(UserRole.ADMIN);
      await request(app.getHttpServer())
        .delete('/categories/c1')
        .expect(200);
    });
  });
});
