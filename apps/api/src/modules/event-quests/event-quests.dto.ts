import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { QUEST_KINDS, QUEST_PERIODS, QUEST_PLATFORMS } from './event-quests.rules';
import { RUN_ITEMS, SORT_BINS } from './sort-game';

export class QuizSubmitDto {
  /** Chỉ số đáp án theo thứ tự câu hỏi đã phát; -1 = bỏ trống (tính sai). */
  @IsArray()
  @ArrayMaxSize(20)
  @IsInt({ each: true })
  @Min(-1, { each: true })
  @Max(9, { each: true })
  answers!: number[];

  /** Id câu khách đã thấy; khác bộ câu máy chủ tính lúc nộp thì trả 409, không chấm. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(16, { each: true })
  questionIds?: string[];
}

export class GameFinishDto {
  @IsArray()
  @ArrayMaxSize(RUN_ITEMS)
  @IsIn(SORT_BINS, { each: true })
  answers!: string[];
}

export class SaveQuestDto {
  @OptionalNotNull() @IsString() @MaxLength(40) id?: string;
  @IsIn(QUEST_KINDS) kind!: (typeof QUEST_KINDS)[number];
  @IsIn(QUEST_PLATFORMS) platform!: string;
  @IsString() @MaxLength(80) title!: string;
  /** Bắt buộc với ZALO_OA và SOCIAL (khách phải mở link); bỏ trống với SHARE_WIN, INVITE. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(300)
  url?: string | null;
  @IsInt() @Min(1) @Max(5) ticketsReward!: number;
  @IsIn(QUEST_PERIODS) period!: string;
  @IsInt() @Min(1) @Max(10) maxPerPeriod!: number;
  @IsInt() @Min(0) @Max(10_000) sortOrder!: number;
  @IsBoolean() isActive!: boolean;
}

export class SaveQuestSettingsDto {
  @IsInt() @Min(0) @Max(20) dailyBonusCap!: number;
  @IsInt() @Min(0) @Max(20) unverifiedDailyCap!: number;
  @IsBoolean() quizEnabled!: boolean;
  @IsInt() @Min(3) @Max(10) quizPerDay!: number;
  @IsInt() @Min(1) @Max(10) quizPassScore!: number;
  @IsInt() @Min(1) @Max(5) quizTickets!: number;
  @IsBoolean() gameEnabled!: boolean;
  @IsInt() @Min(1) @Max(5) gameTickets!: number;
  @IsInt() @Min(1) @Max(80) gamePassScore!: number;
  /** Chủ chốt ván 30–45 giây. */
  @IsInt() @Min(30) @Max(45) gameSeconds!: number;
}
