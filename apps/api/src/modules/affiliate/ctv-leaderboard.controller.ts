import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CTV_LEADERBOARD_PERIODS, type CtvLeaderboardPeriod } from './ctv-leaderboard';
import { CtvLeaderboardService } from './ctv-leaderboard.service';

export class LeaderboardQuery {
  /** Bỏ trống = tháng này; chỉ xem được tháng này và tháng trước. */
  @IsOptional() @IsIn([...CTV_LEADERBOARD_PERIODS]) month?: CtvLeaderboardPeriod;
}

export class LeaderboardOptInDto {
  @IsBoolean() optIn!: boolean;
}

@Controller('affiliate/leaderboard')
export class CtvLeaderboardController {
  constructor(private readonly leaderboard: CtvLeaderboardService) {}

  @Get()
  get(@CurrentUser('sub') userId: string, @Query() q: LeaderboardQuery) {
    return this.leaderboard.get(userId, q.month ?? 'current');
  }

  @Post('opt-in')
  @HttpCode(HttpStatus.OK)
  setOptIn(@CurrentUser('sub') userId: string, @Body() dto: LeaderboardOptInDto) {
    return this.leaderboard.setOptIn(userId, dto.optIn);
  }
}
