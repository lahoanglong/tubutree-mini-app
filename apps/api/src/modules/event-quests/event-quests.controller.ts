import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { GameFinishDto, QuizSubmitDto } from './event-quests.dto';
import { EventQuestsService } from './event-quests.service';

/** Lượt quay thêm từ nhiệm vụ, đố vui và trò Phân loại rác (cờ event_quests.enabled). Cờ tắt: GET trả `{ enabled: false }`. */
@Controller('event-quests')
export class EventQuestsController {
  constructor(private readonly quests: EventQuestsService) {}

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  @Get(':slug')
  view(@Param('slug') slug: string, @CurrentUser('sub') userId?: string) {
    return this.quests.view(slug, userId ?? null);
  }

  @Throttle({ default: { ttl: 60_000, limit: 40 } })
  @HttpCode(200)
  @Post(':slug/quests/:id/open')
  open(@Param('slug') slug: string, @Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.quests.openQuest(slug, id, userId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 40 } })
  @HttpCode(200)
  @Post(':slug/quests/:id/claim')
  claim(@Param('slug') slug: string, @Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.quests.claimQuest(slug, id, userId);
  }

  @Header('Cache-Control', 'no-store')
  @Get(':slug/quiz')
  quiz(@Param('slug') slug: string, @CurrentUser('sub') userId: string) {
    return this.quests.quiz(slug, userId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(200)
  @Post(':slug/quiz')
  submitQuiz(@Param('slug') slug: string, @CurrentUser('sub') userId: string, @Body() dto: QuizSubmitDto) {
    return this.quests.submitQuiz(slug, userId, dto.answers, dto.questionIds);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(200)
  @Post(':slug/game')
  startGame(@Param('slug') slug: string, @CurrentUser('sub') userId: string) {
    return this.quests.startGame(slug, userId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(200)
  @Post(':slug/game/:runId')
  finishGame(
    @Param('slug') slug: string,
    @Param('runId') runId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: GameFinishDto,
  ) {
    return this.quests.finishGame(slug, userId, runId, dto.answers);
  }
}
