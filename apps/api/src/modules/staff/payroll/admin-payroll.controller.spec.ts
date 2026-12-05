import { BadRequestException } from '@nestjs/common';
import { AdminPayrollController } from './admin-payroll.controller';

function make() {
  const payroll = {
    getStaffPayrollForAdmin: jest.fn().mockResolvedValue({ month: {}, days: [], profile: null }),
    recomputeStaffMonthForAdmin: jest.fn().mockResolvedValue({}),
    getMyPayroll: jest.fn(),
    recomputeStaffMonth: jest.fn(),
  };
  const attendance = { history: jest.fn().mockResolvedValue([]) };
  return { ctl: new AdminPayrollController(payroll as never, attendance as never), payroll, attendance };
}

describe('AdminPayrollController: detail và recompute đi qua kiểm tra nhân viên', () => {
  it('detail gọi bản admin (có assertStaffMember), không gọi getMyPayroll trần', async () => {
    const { ctl, payroll } = make();
    await ctl.detail('s1', { year: 2026, month: 12 } as never);
    expect(payroll.getStaffPayrollForAdmin).toHaveBeenCalledWith('s1', 2026, 12);
    expect(payroll.getMyPayroll).not.toHaveBeenCalled();
  });

  it('detail với id không phải nhân viên: lỗi trước khi đọc lịch sử chấm công', async () => {
    const { ctl, payroll, attendance } = make();
    payroll.getStaffPayrollForAdmin.mockRejectedValue(new BadRequestException('Tài khoản này không phải nhân viên'));
    await expect(ctl.detail('khach1', { year: 2026, month: 12 } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(attendance.history).not.toHaveBeenCalled();
  });

  it('recompute gọi bản admin, không gọi recomputeStaffMonth trần', async () => {
    const { ctl, payroll } = make();
    await ctl.recompute('s1', { year: 2026, month: 12, reprice: '1' } as never);
    expect(payroll.recomputeStaffMonthForAdmin).toHaveBeenCalledWith('s1', 2026, 12, { reprice: true });
    expect(payroll.recomputeStaffMonth).not.toHaveBeenCalled();
  });
});
