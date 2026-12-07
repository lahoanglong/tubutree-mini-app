import { Module } from '@nestjs/common';
import { MerchantModule } from '../merchant/merchant.module';
import { ImageRegistryModule } from '../catalog/image-registry.module';
import { RbacService } from './rbac/rbac.service';
import { ShiftsService } from './shifts/shifts.service';
import { AttendanceService } from './attendance/attendance.service';
import { AttendanceJob } from './attendance/attendance.job';
import { PayrollService } from './payroll/payroll.service';
import { PayrollJob } from './payroll/payroll.job';
import { AdminStaffController } from './admin-staff.controller';
import { AdminShiftsController } from './admin-shifts.controller';
import { StaffController } from './staff.controller';
import { StaffConsentController } from './consent/staff-consent.controller';
import { StaffConsentService } from './consent/staff-consent.service';
import { LocationConsentGuard } from './consent/location-consent.guard';
import { AttendanceController } from './attendance/attendance.controller';
import { AdminAttendanceController } from './attendance/admin-attendance.controller';
import { PayrollController } from './payroll/payroll.controller';
import { AdminPayrollCapabilitiesController } from './payroll/admin-payroll-capabilities.controller';
import { AdminPayrollController } from './payroll/admin-payroll.controller';
import { PackingLookupController } from './packing/packing-lookup.controller';
import { PackingLookupService } from './packing/packing-lookup.service';
import { PackingPhotoCleanupService } from './packing/packing-photo-cleanup.service';
import { PackingPhotosController } from './packing/packing-photos.controller';
import { PackingPhotosService } from './packing/packing-photos.service';
import { PackingStorage } from './packing/packing-storage.service';

// PrismaModule + SystemConfigModule + ConfigModule là @Global() → không cần import ở đây.
@Module({
  imports: [MerchantModule, ImageRegistryModule],
  controllers: [
    AdminStaffController,
    AdminShiftsController,
    StaffController,
    AttendanceController,
    StaffConsentController,
    AdminAttendanceController,
    PayrollController,
    AdminPayrollController, AdminPayrollCapabilitiesController,
    PackingLookupController,
    PackingPhotosController,
  ],
  providers: [RbacService, ShiftsService, AttendanceService, AttendanceJob, PayrollService, PayrollJob, PackingLookupService, StaffConsentService, LocationConsentGuard, PackingStorage, PackingPhotosService, PackingPhotoCleanupService],
  exports: [RbacService, ShiftsService, AttendanceService, PayrollService],
})
export class StaffModule {}
