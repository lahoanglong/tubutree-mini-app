import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SuperAdminOnly, SuperAdminOnReprice } from '../../../common/super-admin';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { PayrollService } from './payroll.service';
import { AttendanceService } from '../attendance/attendance.service';
import { AdjustDto, FinalizeDto, MarkPaidDto, SetRateDto } from './payroll.dto';
import { RecomputePayrollQuery, YearMonthQuery } from '../dto/staff-query.dto';
import { parseYearMonth } from '../date-range';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

@ApiTags('admin-payroll')
@Roles('ADMIN')
@Controller('admin')
export class AdminPayrollController {
  constructor(
    private readonly payroll: PayrollService,
    private readonly attendance: AttendanceService,
  ) {}

  @Get('payroll')
  month(@Query() query: YearMonthQuery) {
    const { y, m } = parseYearMonth(query.year, query.month);
    return this.payroll.adminMonth(y, m);
  }

  /** Chi tiết 1 NV trong tháng: giờ theo ngày + lịch sử phiên (để QL rà & sửa trước khi duyệt). */
  @Get('payroll/:staffId/detail')
  async detail(@Param('staffId') staffId: string, @Query() query: YearMonthQuery) {
    const { y, m } = parseYearMonth(query.year, query.month);
    const base = await this.payroll.getStaffPayrollForAdmin(staffId, y, m);
    // Biên tháng theo giờ VN quy đổi sang UTC — attendance.history() lọc theo checkinAt (mốc
    // thời gian thật), khác với workDate (@db.Date, đã là date-key VN) dùng cho payroll ngày/tháng.
    // Biên UTC "trần" (Date.UTC(y, m-1, 1)) lệch tới 7h, làm rơi/nhiễu phiên ở đầu-cuối tháng.
    const start = new Date(Date.UTC(y, m - 1, 1) - VN_OFFSET_MS);
    const end = new Date(Date.UTC(y, m, 1) - VN_OFFSET_MS - 1);
    const sessions = await this.attendance.history(staffId, start, end);
    return { ...base, sessions };
  }

  @SuperAdminOnly()
  @Put('staff/:userId/rate')
  setRate(@Param('userId') userId: string, @Body() dto: SetRateDto) {
    return this.payroll.setRate(userId, dto.hourlyRate);
  }

  /**
   * Tính lại lương tháng. `reprice=1` áp đơn giá HIỆN TẠI cho cả những ngày đã có bản ghi —
   * dùng khi đơn giá bị nhập sai và quản lý cố ý định giá lại. Mặc định KHÔNG reprice: đổi đơn
   * giá không được âm thầm tính lại công đã làm xong (xem PayrollService.recomputeDayIn).
   */
  @SuperAdminOnReprice()
  @Post('payroll/:staffId/recompute')
  recompute(@Param('staffId') staffId: string, @Query() query: RecomputePayrollQuery) {
    const { y, m } = parseYearMonth(query.year, query.month);
    return this.payroll.recomputeStaffMonthForAdmin(staffId, y, m, { reprice: query.reprice === '1' || query.reprice === 'true' });
  }

  /** Mở lại tháng đã chốt/đã trả để sửa — trước đây FINALIZED là ngõ cụt, không có đường về. */
  @SuperAdminOnly()
  @Post('payroll/:staffId/reopen')
  reopen(
    @CurrentUser('sub') adminId: string,
    @Param('staffId') staffId: string,
    @Query() query: YearMonthQuery,
  ) {
    const { y, m } = parseYearMonth(query.year, query.month);
    return this.payroll.reopen(staffId, y, m, adminId);
  }

  @SuperAdminOnly()
  @Post('payroll/:staffId/finalize')
  finalize(@Param('staffId') staffId: string, @Body() dto: FinalizeDto) {
    return this.payroll.finalize(staffId, dto.year, dto.month);
  }

  @SuperAdminOnly()
  @Post('payroll/:staffId/mark-paid')
  markPaid(
    @CurrentUser('sub') adminId: string,
    @Param('staffId') staffId: string,
    @Body() dto: MarkPaidDto,
  ) {
    return this.payroll.markPaid(staffId, dto.year, dto.month, dto.proofImageUrl, dto.note, adminId);
  }

  @SuperAdminOnly()
  @Post('payroll/adjust')
  adjust(@CurrentUser('sub') adminId: string, @Body() dto: AdjustDto) {
    return this.payroll.adjust(
      dto.staffId,
      new Date(`${dto.workDate}T00:00:00.000Z`),
      dto.amount,
      dto.reason,
      adminId,
      { allowDuplicate: dto.allowDuplicate === true },
    );
  }
}
