import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { UserRole } from '../../database/entities/user.entity';

function buildContext(user: any): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

function guardWithRoles(requiredRoles: UserRole[] | undefined): RolesGuard {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === ROLES_KEY) return requiredRoles;
      return undefined;
    }),
  } as unknown as Reflector;
  return new RolesGuard(reflector);
}

describe('RolesGuard', () => {
  it('allows when no @Roles metadata is set', () => {
    const guard = guardWithRoles(undefined);
    const ctx = buildContext({ role: UserRole.VIEWER });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows when required roles is empty array', () => {
    const guard = guardWithRoles([]);
    const ctx = buildContext({ role: UserRole.VIEWER });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows when request has no user (localhost bypass case)', () => {
    const guard = guardWithRoles([UserRole.ADMIN, UserRole.MANAGER]);
    const ctx = buildContext(undefined);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows ADMIN even when not explicitly listed', () => {
    const guard = guardWithRoles([UserRole.MANAGER]);
    const ctx = buildContext({ role: UserRole.ADMIN });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows MANAGER when listed', () => {
    const guard = guardWithRoles([UserRole.ADMIN, UserRole.MANAGER]);
    const ctx = buildContext({ role: UserRole.MANAGER });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('rejects VIEWER when not listed', () => {
    const guard = guardWithRoles([UserRole.ADMIN, UserRole.MANAGER]);
    const ctx = buildContext({ role: UserRole.VIEWER });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });
});
