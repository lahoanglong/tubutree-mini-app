import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UsersService } from './users.service';
import { UpdateMeDto } from './dto/update-me.dto';
import { ContactPhoneDto } from './dto/contact-phone.dto';
import { CreateAddressDto, UpdateAddressDto } from './dto/address.dto';
import { Trim } from '../../common/decorators/trim.decorator';

export class OnboardingDto {
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(40, { each: true }) segments!: string[];
}

class OrderZaloUpdatesDto {
  @IsBoolean() enabled!: boolean;
}

class DeletionRequestDto {
  @IsOptional() @Trim() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsInt() @Min(0) acknowledgedWalletBalance?: number;
  @IsOptional() @IsBoolean() acceptWalletForfeit?: boolean;
}

@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  getMe(@CurrentUser('sub') userId: string) {
    return this.users.getMe(userId);
  }

  @Patch('me')
  updateMe(@CurrentUser('sub') userId: string, @Body() dto: UpdateMeDto) {
    return this.users.updateMe(userId, dto);
  }

  @Get('me/order-zalo-updates')
  getOrderZaloUpdates(@CurrentUser('sub') userId: string) {
    return this.users.orderZaloUpdates(userId);
  }

  @Patch('me/order-zalo-updates')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  setOrderZaloUpdates(@CurrentUser('sub') userId: string, @Body() dto: OrderZaloUpdatesDto) {
    return this.users.setOrderZaloUpdates(userId, dto.enabled);
  }

  @Patch('me/contact-phone')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  setContactPhone(@CurrentUser('sub') userId: string, @Body() dto: ContactPhoneDto) {
    return this.users.setContactPhone(userId, dto.phone);
  }

  @Post('me/onboarding')
  onboarding(@CurrentUser('sub') userId: string, @Body() dto: OnboardingDto) {
    return this.users.completeOnboarding(userId, dto.segments);
  }

  @Post('me/deletion-request')
  requestDeletion(@CurrentUser('sub') userId: string, @Body() dto: DeletionRequestDto) {
    return this.users.requestAccountDeletion(userId, dto.reason, {
      acknowledgedWalletBalance: dto.acknowledgedWalletBalance,
      accepted: dto.acceptWalletForfeit,
    });
  }

  @Get('me/addresses')
  listAddresses(@CurrentUser('sub') userId: string) {
    return this.users.listAddresses(userId);
  }

  @Post('me/addresses')
  createAddress(@CurrentUser('sub') userId: string, @Body() dto: CreateAddressDto) {
    return this.users.createAddress(userId, dto);
  }

  @Patch('me/addresses/:id')
  updateAddress(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAddressDto,
  ) {
    return this.users.updateAddress(userId, id, dto);
  }

  @Delete('me/addresses/:id')
  deleteAddress(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.users.deleteAddress(userId, id);
  }
}
