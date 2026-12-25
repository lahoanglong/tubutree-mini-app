import type { HttpClient } from '../http';

export type QuestKind = 'ZALO_OA' | 'SOCIAL' | 'SHARE_WIN' | 'INVITE';
/** zalo: máy chủ đọc trạng thái quan tâm OA khi được; link: chỉ ghi nhận đã mở link (chưa xác minh); share, invite: theo dữ liệu vòng quay. */
export type QuestVerify = 'zalo' | 'link' | 'share' | 'invite';

export interface EventQuest {
  id: string;
  kind: QuestKind;
  platform: string;
  title: string;
  url: string | null;
  reward: number;
  period: 'ONCE' | 'DAILY';
  max: number;
  verify: QuestVerify;
  /** Số lần đã nhận trong kỳ hiện tại (cả mùa hoặc hôm nay). */
  done: number;
  openedAt: string | null;
  /** Mili giây còn phải chờ sau khi mở link, tính ở máy chủ; null = chưa mở. */
  waitMs: number | null;
}

export type EventQuestsState =
  | { enabled: false }
  | {
      enabled: true;
      open: boolean;
      dailyBonusCap: number;
      quiz: { enabled: boolean; perDay: number; passScore: number; tickets: number };
      game: { enabled: boolean; seconds: number; passScore: number; tickets: number };
      quests: EventQuest[];
      me: null | {
        usedToday: number;
        roomToday: number;
        quizToday: { score: number; passed: boolean; ticketsGranted: number } | null;
        gameWonToday: boolean;
      };
    };

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
}

export interface QuizReview extends QuizQuestion {
  picked: number | null;
  correct: number;
  explanation: string;
}

export type QuizState =
  | { done: false; passScore: number; tickets: number; questions: QuizQuestion[] }
  | { done: true; passScore: number; score: number; passed: boolean; ticketsGranted: number; review: QuizReview[] };

export type SortBin = 'food' | 'recycle' | 'hazard' | 'other';

/** Món của ván đang chơi. Thùng đúng chỉ có trong `GameResult.review`, sau khi máy chủ chấm. */
export interface SortItem {
  id: string;
  name: string;
  emoji: string;
}

export interface GameRun {
  runId: string;
  seconds: number;
  passScore: number;
  items: SortItem[];
}

export interface GameResult {
  passed: boolean;
  score: number;
  correct?: number;
  wrong?: number;
  passScore?: number;
  ticketsGranted: number;
  /** Lý do ván không được chấm; rỗng khi đã chấm. */
  message: string;
  review: { id: string; name: string; emoji: string; bin: SortBin; picked: SortBin }[];
}

const at = (slug: string) => `/event-quests/${encodeURIComponent(slug)}`;

export const fetchEventQuests = (http: HttpClient, slug: string) => http.get<EventQuestsState>(at(slug));
export const openEventQuest = (http: HttpClient, slug: string, id: string) =>
  http.post<EventQuestsState>(`${at(slug)}/quests/${encodeURIComponent(id)}/open`);
export const claimEventQuest = (http: HttpClient, slug: string, id: string) =>
  http.post<EventQuestsState>(`${at(slug)}/quests/${encodeURIComponent(id)}/claim`);
export const fetchEcoQuiz = (http: HttpClient, slug: string) => http.get<QuizState>(`${at(slug)}/quiz`);
/** Câu bỏ trống gửi -1; `questionIds` để máy chủ từ chối khi bộ câu đã đổi (qua nửa đêm). */
export const submitEcoQuiz = (http: HttpClient, slug: string, answers: (number | null)[], questionIds: string[]) =>
  http.post<QuizState>(`${at(slug)}/quiz`, { answers: answers.map((a) => a ?? -1), questionIds });
export const startSortGame = (http: HttpClient, slug: string) => http.post<GameRun>(`${at(slug)}/game`);
export const finishSortGame = (http: HttpClient, slug: string, runId: string, answers: SortBin[]) =>
  http.post<GameResult>(`${at(slug)}/game/${encodeURIComponent(runId)}`, { answers });
