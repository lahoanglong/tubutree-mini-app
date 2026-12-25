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

function questionOf(id: string): EcoQuizQuestion {
  const q = byId.get(id);
  if (!q) throw new Error(`Câu hỏi ${id} không còn trong ngân hàng`);
  return q;
}

/** Thứ tự đáp án khách thấy: phần tử thứ i là vị trí trong ngân hàng của ô thứ i. Sinh lại được từ seed nên không phải lưu. */
function optionOrder(q: EcoQuizQuestion, seed: string): number[] {
  return shuffled(q.options.map((_, i) => i), seededRandom(`options:${seed}:${q.id}`));
}

/**
 * Id câu gửi cho khách mang dấu "đáp án đã xáo". Trang tải trước khi có xáo gửi lại id trần nên máy chủ báo tải lại thay vì chấm nhầm ô.
 */
export const shownQuestionId = (id: string): string => `${id}~x`;

/** Câu hỏi gửi cho khách: đáp án đã xáo theo `seed`, không kèm đáp án đúng. */
export function publicQuestions(ids: readonly string[], seed: string): PublicQuizQuestion[] {
  return ids.map((id) => {
    const q = questionOf(id);
    return { id: shownQuestionId(id), question: q.question, options: optionOrder(q, seed).map((k) => q.options[k]!) };
  });
}

/** Đổi ô khách chọn (thứ tự đã xáo) về vị trí trong ngân hàng; bỏ trống hay chỉ số lạ thành -1. Bài lưu theo vị trí ngân hàng. */
export function bankAnswers(ids: readonly string[], shownAnswers: readonly (number | null)[], seed: string): number[] {
  return ids.map((id, i) => optionOrder(questionOf(id), seed)[shownAnswers[i] ?? -1] ?? -1);
}

/** Chấm ở máy chủ. `answers` theo vị trí trong ngân hàng (xem `bankAnswers`), -1 là sai; phần xem lại theo thứ tự khách đã thấy. */
export function scoreQuiz(
  questionIds: readonly string[],
  answers: readonly number[],
  seed: string,
): { score: number; review: QuizReviewItem[] } {
  let score = 0;
  const shown = publicQuestions(questionIds, seed);
  const review = questionIds.map((id, i) => {
    const q = questionOf(id);
    const order = optionOrder(q, seed);
    if (answers[i] === q.correct) score++;
    const picked = order.indexOf(answers[i] ?? -1);
    return { ...shown[i]!, picked: picked < 0 ? null : picked, correct: order.indexOf(q.correct), explanation: q.explanation };
  });
  return { score, review };
}
