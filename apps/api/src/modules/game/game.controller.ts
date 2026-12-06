import { Body, Controller, Get, Headers, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { GameService } from './game.service';
import { GameEconomyService } from './game-economy.service';
import { GameQuizService } from './game-quiz.service';
import { GameCommunityService } from './game-community.service';
import { GameCollectionService } from './game-collection.service';
import { GameSeasonService } from './game-season.service';
import { GameGiftService } from './game-gift.service';
import { GameGardenService } from './game-garden.service';
import { SeasonPassService } from './season-pass.service';
import { GameArcadeService } from './game-arcade.service';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { ARCADE_GAME_IDS, type ArcadeGameId } from './game-arcade.constants';

class AnswerDto { @IsInt() @Min(0) choice!: number; }
class WaterDto { @IsInt() @Min(1) drops!: number; }
class TreeWaterDto { @IsInt() @Min(0) drops!: number; }
class BuySeedsDto { @IsInt() @Min(1) seeds!: number; }
// 'XU' vẫn nhận ở DTO để GameGardenService trả 410 (PD-3: mở lô bằng xu đã ngừng) thay vì 400.
class UnlockPlotDto {
  @IsIn(['SEEDS', 'XU']) currency!: 'SEEDS' | 'XU';
  // Ô khách định mở: server dựa vào đây để phân biệt bấm đúp với mở ô kế tiếp có chủ đích.
  @IsOptional() @IsInt() @Min(1) slot?: number;
}
class SeasonPassClaimDto {
  @IsInt() @Min(0) tier!: number;
  @IsIn(['free', 'premium']) track!: 'free' | 'premium';
}

class ArcadeStartDto {
  @IsIn(ARCADE_GAME_IDS) gameId!: ArcadeGameId;
}
class ArcadeCompleteDto {
  @IsIn(ARCADE_GAME_IDS) gameId!: ArcadeGameId;
  @IsInt() @Min(0) score!: number;
  @IsInt() durationMs!: number;
  @IsString() @MaxLength(200) runId!: string;
}
class HomeQuizDto {
  @IsIn(['baby_pet', 'adult_only']) family!: 'baby_pet' | 'adult_only';
  @IsIn(['dry_skin', 'strong_scent', 'grease']) worry!: 'dry_skin' | 'strong_scent' | 'grease';
  @IsIn(['bottle', 'refill']) format!: 'bottle' | 'refill';
}

@Controller('game')
export class GameController {
  constructor(
    private readonly game: GameService,
    private readonly economy: GameEconomyService,
    private readonly quiz: GameQuizService,
    private readonly community: GameCommunityService,
    private readonly collection: GameCollectionService,
    private readonly season: GameSeasonService,
    private readonly gift: GameGiftService,
    private readonly garden: GameGardenService,
    private readonly seasonPass: SeasonPassService,
    private readonly arcade: GameArcadeService,
    private readonly analytics: AnalyticsEventsService,
  ) {}

  @Get('profile')
  profile(@CurrentUser('sub') userId: string) { return this.game.getProfile(userId); }

  @Post('dew/collect')
  dew(@CurrentUser('sub') userId: string) { return this.economy.collectDew(userId); }

  @Post('streak-freeze/buy')
  buyFreeze(@CurrentUser('sub') userId: string, @Headers('idempotency-key') idempotencyKey?: string) { return this.economy.buyStreakFreeze(userId, idempotencyKey); }

  @Post('streak/repair')
  repairStreak(@CurrentUser('sub') userId: string) { return this.economy.repairStreak(userId); }

  @Post('spin')
  spin(@CurrentUser('sub') userId: string, @Headers('idempotency-key') idempotencyKey?: string) { return this.game.spin(userId, idempotencyKey); }

  @Get('quiz/today')
  quizToday(@CurrentUser('sub') userId: string) { return this.quiz.getTodayQuiz(userId); }

  @Post('quiz/:id/answer')
  answer(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: AnswerDto) {
    return this.quiz.answerQuiz(userId, id, dto.choice);
  }

  // Mỗi lượt giữ một khoá tư vấn và một kết nối pool; 5 lượt/phút như route đăng bài của Cộng đồng.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('harvest/share')
  shareHarvest(@CurrentUser('sub') userId: string) { return this.game.shareHarvest(userId); }

  @Post('tree/water')
  water(@CurrentUser('sub') userId: string, @Body() dto: TreeWaterDto) { return this.game.waterTree(userId, dto.drops); }

  @Post('seeds/buy')
  buySeeds(@CurrentUser('sub') userId: string, @Body() dto: BuySeedsDto) { return this.game.buySeeds(userId, dto.seeds); }

  @Post('tree/buy')
  buyTree(@CurrentUser('sub') userId: string, @Headers('idempotency-key') idempotencyKey?: string) {
    return this.game.buyTree(userId, idempotencyKey);
  }

  @Get('missions')
  missions(@CurrentUser('sub') userId: string) { return this.game.getMissions(userId); }

  @Post('missions/:code/claim')
  claimMission(@CurrentUser('sub') userId: string, @Param('code') code: string) {
    return this.game.claimMission(userId, code);
  }

  @Get('forest')
  forest(@CurrentUser('sub') userId: string) { return this.game.getForest(userId); }

  @Get('community')
  communityState(@CurrentUser('sub') userId: string) { return this.community.getCommunityState(userId); }

  @Get('collection')
  collectionCodex(@CurrentUser('sub') userId: string) { return this.collection.getCodex(userId); }

  @Public()
  @Get('season')
  // Không có mùa thì trả JSON `null` thật: Nest bỏ thân khi handler trả null, và client đọc thân rỗng bằng res.json() sẽ ném lỗi.
  async activeSeason(@Res() res: Response) {
    res.json(await this.season.getActiveSeason());
  }

  @Public()
  @Get('season/leaderboard')
  seasonLeaderboard() { return this.season.getSeasonLeaderboard(); }

  @Get('season-pass')
  getSeasonPass(@CurrentUser('sub') userId: string) { return this.seasonPass.getState(userId); }

  @Post('season-pass/claim')
  claimSeasonPass(@CurrentUser('sub') userId: string, @Body() dto: SeasonPassClaimDto) {
    return this.seasonPass.claim(userId, dto.tier, dto.track);
  }

  @Get('garden')
  getGarden(@CurrentUser('sub') userId: string) { return this.garden.getGarden(userId); }

  @Post('garden/unlock')
  unlockPlot(@CurrentUser('sub') userId: string, @Body() dto: UnlockPlotDto) {
    return this.garden.unlockPlot(userId, dto.currency, dto.slot);
  }

  @Post('garden/plot/:id/water')
  waterPlot(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: WaterDto) {
    return this.garden.waterPlot(userId, id, dto.drops);
  }

  @Get('friends')
  friends(@CurrentUser('sub') userId: string) { return this.gift.getFriends(userId); }

  @Post('gift/:recipientId')
  giftWater(@CurrentUser('sub') userId: string, @Param('recipientId') recipientId: string) {
    return this.gift.giftWater(userId, recipientId);
  }

  // Công khai: khách chưa đăng nhập cũng chơi thử và cần mã ván để đăng nhập xong mới nhận thưởng. Mỗi ván một lần lúc bấm Chơi.
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('arcade-start')
  arcadeStart(@Body() dto: ArcadeStartDto) {
    return this.arcade.start(dto.gameId);
  }

  // Mỗi ván gọi một lần lúc kết thúc; 12 ván/phút là nhiều hơn mức người chơi thật chạm tới (ván ngắn nhất 5 giây).
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Post('arcade-complete')
  async arcadeComplete(@CurrentUser('sub') userId: string, @Body() dto: ArcadeCompleteDto) {
    const result = await this.arcade.complete(userId, dto);
    // Số đo cho tab Noel của Admin (điểm TB, số ván kể cả ván không thưởng): ghi SAU khi giao dịch thưởng đã xong, ngoài nó, không bao giờ ném.
    void this.analytics.recordBestEffort({
      eventName: 'arcade_run',
      userId,
      platform: 'system',
      props: { gameId: dto.gameId, score: dto.score, rewarded: result.rewarded, water: result.waterEarned, points: result.pointsEarned },
    });
    return result;
  }

  @Get('arcade/status')
  arcadeStatus(@CurrentUser('sub') userId: string) { return this.arcade.status(userId); }

  // Đáp án chỉ để chọn sản phẩm gợi ý ở client; server chỉ thưởng một lần cho mỗi tài khoản.
  @Post('home-quiz/complete')
  homeQuizComplete(@CurrentUser('sub') userId: string, @Body() _dto: HomeQuizDto) { return this.arcade.completeHomeQuiz(userId); }

  @Public()
  @Get('leaderboard')
  leaderboard() { return this.game.getLeaderboard(); }
}
