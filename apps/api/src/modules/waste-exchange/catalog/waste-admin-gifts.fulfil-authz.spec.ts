import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { WasteAdminGiftsController } from './waste-admin-gifts.controller';

const ctx = (user: { role: string; staffPermissions?: string[] }): ExecutionContext =>
  ({
    getHandler: () => WasteAdminGiftsController.prototype.fulfil,
    getClass: () => WasteAdminGiftsController,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('POST admin/waste/gift-redemptions/:id/fulfil: chỉ ADMIN và nhân viên nhóm KHO', () => {
  const guard = new RolesGuard(new Reflector());

  it('ADMIN và STAFF nhóm KHO được vào', () => {
    expect(guard.canActivate(ctx({ role: 'ADMIN' }))).toBe(true);
    expect(guard.canActivate(ctx({ role: 'STAFF', staffPermissions: ['KHO'] }))).toBe(true);
    expect(guard.canActivate(ctx({ role: 'STAFF', staffPermissions: ['MARKETING', 'KHO'] }))).toBe(true);
  });

  it.each([['MARKETING'], ['CSKH'], ['KE_TOAN']])('STAFF chỉ có nhóm %s: 403', (g) => {
    expect(() => guard.canActivate(ctx({ role: 'STAFF', staffPermissions: [g] }))).toThrow(ForbiddenException);
  });

  it('STAFF chưa có nhóm nào: 403', () => {
    expect(() => guard.canActivate(ctx({ role: 'STAFF', staffPermissions: [] }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx({ role: 'STAFF' }))).toThrow(ForbiddenException);
  });

  it('khách thường: 403', () => {
    expect(() => guard.canActivate(ctx({ role: 'CUSTOMER' }))).toThrow(ForbiddenException);
  });
});
