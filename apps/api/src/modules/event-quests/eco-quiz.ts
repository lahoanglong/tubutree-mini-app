import { ECO_QUIZ_BANK, type EcoQuizQuestion } from './eco-quiz-bank';
import { seededRandom, shuffled } from './event-quests.rules';

export interface PublicQuizQuestion {
  id: string;
  question: string;
  options: string[];
}

export interface QuizReviewItem extends PublicQuizQuestion {
  picked: number | null;
  correct: number;
  explanation: string;
}

const byId = new Map(ECO_QUIZ_BANK.map((q) => [q.id, q]));

/**
 * Câu hỏi hôm nay của một khách: cố định theo (sự kiện, khách, ngày) nên tải lại không đổi câu. Câu đã gặp ở những ngày trước bị
 * bỏ qua khi kho còn đủ câu chưa gặp.
 */
export function dailyQuestions(
  seed: string,
  count: number,
  seenIds: ReadonlySet<string>,
  bank: readonly EcoQuizQuestion[] = ECO_QUIZ_BANK,
): EcoQuizQuestion[] {
  const n = Math.max(1, Math.min(count, bank.length));
  const fresh = bank.filter((q) => !seenIds.has(q.id));
  const pool = fresh.length >= n ? fresh : bank;
  return shuffled(pool, seededRandom(seed)).slice(0, n);
}

export function publicQuestion(q: EcoQuizQuestion): PublicQuizQuestion {
  return { id: q.id, question: q.question, options: [...q.options] };
}

/** Câu hỏi gửi cho khách, không kèm đáp án. */
export function publicQuestions(ids: readonly string[]): PublicQuizQuestion[] {
  return ids.map((id) => {
    const q = byId.get(id);
    if (!q) throw new Error(`Câu hỏi ${id} không còn trong ngân hàng`);
    return publicQuestion(q);
  });
}

/** Chấm ở máy chủ. Câu bỏ trống hay chỉ số lạ tính là sai; `answers` dài hơn số câu thì phần thừa bị bỏ. */
export function scoreQuiz(
  questionIds: readonly string[],
  answers: readonly (number | null)[],
): { score: number; review: QuizReviewItem[] } {
  let score = 0;
  const review = questionIds.map((id, i) => {
    const q = byId.get(id);
    if (!q) throw new Error(`Câu hỏi ${id} không còn trong ngân hàng`);
    const raw = answers[i];
    const picked = Number.isInteger(raw) && (raw as number) >= 0 && (raw as number) < q.options.length ? (raw as number) : null;
    if (picked === q.correct) score++;
    return { ...publicQuestion(q), picked, correct: q.correct, explanation: q.explanation };
  });
  return { score, review };
}
