import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { STAFF_PERMISSIONS_KEY } from '../../common/staff-permissions';
import { StaffController } from './staff.controller';
import { AdminStaffController } from './admin-staff.controller';
import { PayrollController } from './payroll/payroll.controller';
import { AdminPayrollCapabilitiesController } from './payroll/admin-payroll-capabilities.controller';
import { PackingLookupController, PackingLookupQuery } from './packing/packing-lookup.controller';
import type { ShiftsService } from './shifts/shifts.service';
import type { PayrollService } from './payroll/payroll.service';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

/** P-T-TG-STAFF: quyền (vai trò) của từng controller nhân viên, và nhân viên chỉ thao tác trên chính mình (id lấy từ phiên, không từ body). */
const rolesOf = (target: object) => Reflect.getMetadata(ROLES_KEY, target) as string[] | undefined;
const handlerNames = (proto: object) => Object.getOwnPropertyNames(proto).filter((k) => k !== 'constructor' && typeof (proto as Record<string, unknown>)[k] === 'function');

describe('vai trò của controller nhân viên', () => {
  it('self-service ca và lương: STAFF và ADMIN; CUSTOMER, AFFILIATE, DEALER không có', () => {
    expect(rolesOf(StaffController)?.sort()).toEqual(['ADMIN', 'STAFF']);
    expect(rolesOf(PayrollController)?.sort()).toEqual(['ADMIN', 'STAFF']);
  });

  it('phân quyền nhân viên và bảng quyền lương: chỉ ADMIN, và không route nào mở cho nhóm việc của STAFF', () => {
    expect(rolesOf(AdminStaffController)).toEqual(['ADMIN']);
    expect(rolesOf(AdminPayrollCapabilitiesController)).toEqual(['ADMIN']);
    for (const C of [AdminStaffController, AdminPayrollCapabilitiesController]) {
      for (const name of handlerNames(C.prototype)) {
        expect(Reflect.getMetadata(STAFF_PERMISSIONS_KEY, (C.prototype as never)[name])).toBeUndefined();
      }
    }
  });

  it('tra mã đóng gói: ADMIN, và STAFF chỉ nhóm KHO', () => {
    const handler = PackingLookupController.prototype.lookup;
    expect(rolesOf(handler)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata(STAFF_PERMISSIONS_KEY, handler)).toEqual(['KHO']);
  });

  it('PackingLookupQuery: code bắt buộc là chuỗi, tối đa 512 ký tự', async () => {
    const keys = async (plain: Record<string, unknown>) => (await validate(plainToInstance(PackingLookupQuery, plain))).flatMap((e) => Object.keys(e.constraints ?? {}));
    expect(await keys({ code: 'TUBU123' })).toEqual([]);
    expect(await keys({ code: 'x'.repeat(512) })).toEqual([]);
    expect(await keys({ code: 'x'.repeat(513) })).toContain('maxLength');
    expect(await keys({})).toContain('isString');
    expect(await keys({ code: ['a', 'b'] })).toContain('isString');
  });
});

describe('StaffController: nhân viên chỉ thao tác trên chính mình', () => {
  const shifts = {
    listTemplates: jest.fn(),
    listShifts: jest.fn().mockResolvedValue([]),
    createShifts: jest.fn().mockResolvedValue([]),
    updateShift: jest.fn().mockResolvedValue({}),
    deleteShift: jest.fn().mockResolvedValue({}),
    copyWeek: jest.fn().mockResolvedValue({}),
    cancelShift: jest.fn().mockResolvedValue({}),
  };
  const ctl = new StaffController(shifts as unknown as ShiftsService);
  beforeEach(() => jest.clearAllMocks());

  it('xem ca: mã nhân viên là mã phiên, khoảng ngày thành Date', () => {
    ctl.listShifts('staff-1', { from: '2026-11-01T00:00:00Z', to: '2026-11-08T00:00:00Z' });
    expect(shifts.listShifts).toHaveBeenCalledWith('staff-1', new Date('2026-11-01T00:00:00Z'), new Date('2026-11-08T00:00:00Z'));
  });

  it('khoảng ngày sai: 400, không gọi service', () => {
    expect(() => ctl.listShifts('staff-1', { from: 'x', to: '2026-11-08' })).toThrow(BadRequestException);
    expect(() => ctl.listShifts('staff-1', {})).toThrow(BadRequestException);
    expect(shifts.listShifts).not.toHaveBeenCalled();
  });

  it('đăng ca, sửa, xoá, sao chép tuần, huỷ: luôn truyền mã nhân viên của phiên làm đối số đầu', () => {
    ctl.createShifts('staff-1', { items: [{ workDate: '2026-11-02', startAt: '2026-11-02T01:00:00Z', endAt: '2026-11-02T09:00:00Z', templateId: 't1' }] } as never);
    expect(shifts.createShifts).toHaveBeenCalledWith('staff-1', [{ workDate: new Date('2026-11-02'), startAt: new Date('2026-11-02T01:00:00Z'), endAt: new Date('2026-11-02T09:00:00Z'), templateId: 't1' }]);
    ctl.updateShift('staff-1', 's9', { startAt: '2026-11-02T02:00:00Z' } as never);
    expect(shifts.updateShift).toHaveBeenCalledWith('staff-1', 's9', { startAt: new Date('2026-11-02T02:00:00Z'), endAt: undefined });
    ctl.deleteShift('staff-1', 's9');
    expect(shifts.deleteShift).toHaveBeenCalledWith('staff-1', 's9');
    ctl.copyWeek('staff-1', { sourceWeekStart: '2026-11-02', targetWeekStart: '2026-11-09' } as never);
    expect(shifts.copyWeek).toHaveBeenCalledWith('staff-1', new Date('2026-11-02'), new Date('2026-11-09'));
    ctl.cancelShift('staff-1', 's9', { reason: 'ốm' } as never);
    expect(shifts.cancelShift).toHaveBeenCalledWith('staff-1', 's9', { reason: 'ốm' });
  });

  it('sửa ca chỉ đổi giờ được gửi lên: thiếu giờ nào thì để undefined, không ép Date(null)', () => {
    ctl.updateShift('staff-1', 's9', {} as never);
    expect(shifts.updateShift).toHaveBeenCalledWith('staff-1', 's9', { startAt: undefined, endAt: undefined });
  });
});

describe('PayrollController: lương và tài khoản ngân hàng của chính mình', () => {
  const payroll = { getMyPayroll: jest.fn().mockResolvedValue({}), updateBank: jest.fn().mockResolvedValue({}) };
  const ctl = new PayrollController(payroll as unknown as PayrollService);
  beforeEach(() => jest.clearAllMocks());

  it('xem lương: mã nhân viên của phiên, năm/tháng đã kiểm', () => {
    ctl.myPayroll('staff-1', { year: '2026', month: '11' });
    expect(payroll.getMyPayroll).toHaveBeenCalledWith('staff-1', 2026, 11);
  });
  it('năm/tháng sai: 400, không đọc lương', () => {
    expect(() => ctl.myPayroll('staff-1', { year: '2026', month: '13' })).toThrow(BadRequestException);
    expect(() => ctl.myPayroll('staff-1', {})).toThrow(BadRequestException);
    expect(payroll.getMyPayroll).not.toHaveBeenCalled();
  });
  it('đổi tài khoản ngân hàng: ghi cho mã nhân viên của phiên', () => {
    const dto = { bankName: 'X', bankAccountNo: '1', bankAccountName: 'A' };
    ctl.updateBank('staff-1', dto as never);
    expect(payroll.updateBank).toHaveBeenCalledWith('staff-1', dto);
  });
});
