'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import Link from 'next/link';
import { useIsMutating, useMutation } from '@tanstack/react-query';
import { useStickyBarOffset } from '@/components/use-sticky-bar-offset';
import { ChevronRight, Sparkles } from 'lucide-react';
import { aiChat, type AiChatTurn, type AiProduct } from '@tubutree/app-core/api/ai';
import { appendAdvisorMessage, clearAdvisorMessages, truncateAdvisorMessages, useAdvisorMessages, type AdvisorMessage } from '@/lib/ai-advisor-store';
import { useAuth } from '@/lib/auth-context';
import { coreHttp } from '@/lib/core-http';
import { useAuthPhase } from '@/lib/auth-phase';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';
import { rememberLoginIntent, takeLoginIntent } from '@/lib/login-intent';
import { loginHref } from '@/lib/return-to';
import { usePublicConfig } from '@/lib/use-public-config';
import { AdvisorPaused } from '@/components/advisor-paused';
import { AuthLoading, SessionUnavailable, useLoginWallShown } from '@/components/login-required';
import { GameNoticeBar, useGameNotice } from '@/components/game/game-notice';
import { PageHeader } from '@/components/ui/page-header';
import { miniBtnSecondary, miniOutline } from '@/components/loyalty/mini-surface';
import { PAGE_WIDE } from '@/lib/page-frame';
import { MatcherEntryLink } from '@/components/game/matcher/matcher-entry-link';
import { ProductThumb } from '@/components/mini';
import { loadErrorText } from '@/lib/error-text';

const SUGGESTIONS = [
  'Nước rửa chén nào an toàn cho bé?',
  'Mình cần sản phẩm tẩy rửa nhà bếp xanh',
  'Gợi ý quà tặng sống xanh',
];

const SORRY = 'Xin lỗi, mình chưa trả lời được lúc này 🌿';

// BE (ChatDto.history) chỉ cho tối đa 200 lượt và chỉ thực dùng 6 lượt gần nhất (AiAdvisorService
// MAX_HISTORY) — gửi cả lịch sử chat vừa tốn băng thông vừa có thể vượt cap sau phiên chat dài,
// khiến MỌI tin nhắn sau đó bị 400 và tính năng hỏng hẳn cho tới khi reload. Cắt còn cửa sổ gần nhất.
const MAX_HISTORY_TURNS = 20;

// Mutation sống ở QueryClient chứ không ở trang: khách rời trang lúc trợ lý đang soạn rồi quay lại vẫn phải thấy "đang soạn" và bị chặn gửi chồng.
const CHAT_MUTATION_KEY = ['ai-advisor-chat'] as const;

const errText = loadErrorText;

const toHistory = (list: readonly AdvisorMessage[]): AiChatTurn[] =>
  list.slice(-MAX_HISTORY_TURNS).map((m) => ({ role: m.role, content: m.content }));

function ProductRow({ p }: { p: AiProduct }) {
  return (
    <Link href={`/san-pham/${p.slug}`} className={`${miniOutline} flex min-h-11 items-center gap-3 p-2 hover:bg-stone-50`}>
      <ProductThumb src={p.thumbnail} alt={p.name} size={44} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-stone-900">{p.name}</div>
        <div className="text-xs font-semibold text-forest-700">{formatVnd(p.salePrice ?? p.basePrice)}</div>
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
    </Link>
  );
}

const PATH = '/tu-van';
const SUGGESTION_CARD = `${miniOutline} flex min-h-11 items-center px-4 py-3 text-left text-sm text-stone-900 hover:bg-stone-50 max-md:font-semibold`;

/** Lời chào chung cho khách và thành viên. Dưới md cùng bố cục với Mini App; máy tính bỏ hình trang trí để nút bấm đầu tiên lên cao. */
function Welcome({ intro, children }: { intro: string; children: ReactNode }) {
  return (
    <div className="px-3 py-8 text-center md:py-4">
      <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full border border-stone-200 bg-forest-50 text-forest-600 shadow-card md:hidden">
        <Sparkles className="h-6 w-6" aria-hidden="true" />
      </div>
      <h2 className={ui.sectionTitle}>Chào bạn! Mình là Trợ lý Tubu</h2>
      <p className="mt-1 text-sm text-stone-600">{intro}</p>
      {children}
    </div>
  );
}

/** Khách chưa đăng nhập: bấm câu gợi ý thì nhớ câu đó, đăng nhập xong `Advisor` gửi luôn. */
function GuestIntro() {
  useLoginWallShown(PATH);
  return (
    <div data-testid="advisor-guest-intro" className="mx-auto max-w-2xl lg:max-w-4xl">
      <Welcome intro="Đăng nhập để hỏi về sản phẩm sinh học an lành cho gia đình.">
        {/* Mở câu gợi ý ở tab mới thì câu đó còn nhớ ở tab này: nút Đăng nhập không được kéo nó theo. */}
        <Link href={loginHref(PATH)} onClick={() => void takeLoginIntent('ask', PATH)} className={`${ui.btnPrimary} mt-4`}>
          Đăng nhập
        </Link>
        <div className="mt-5 flex flex-col gap-2.5 text-left">
          {SUGGESTIONS.map((s) => (
            <Link key={s} href={loginHref(PATH)} onClick={() => rememberLoginIntent({ kind: 'ask', id: s, path: PATH })} className={SUGGESTION_CARD}>
              {s}
            </Link>
          ))}
        </div>
      </Welcome>
      <div className="px-3">
        <MatcherEntryLink from="tu_van" />
      </div>
    </div>
  );
}

function Advisor({ userId, ready }: { userId: string; ready: boolean }) {
  const { notice, notify } = useGameNotice();
  const messages = useAdvisorMessages(userId);
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useStickyBarOffset(barRef);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // Ô nhập bắt đầu ở 44px (một dòng) và giãn theo chữ tới trần 160px rồi mới cuộn; gửi xong (draft rỗng) co lại một dòng.
  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 160)}px`;
  }, [draft]);
  // Khoá đồng bộ: `pending` (useIsMutating) chỉ đúng sau lần vẽ kế, hai cú bấm gợi ý / Enter / Thử lại trong cùng khung hình đều thấy `pending` = false,
  // đều ghi tin của khách vào hội thoại và đều gọi chat. Nhả khi xong hay lỗi.
  const sendingRef = useRef(false);

  const chatM = useMutation({
    mutationKey: CHAT_MUTATION_KEY,
    mutationFn: ({ text, history }: { text: string; history: AiChatTurn[] }) => aiChat(coreHttp, text, history),
    // Ghi vào store (không phải state của trang): trả lời đến sau khi khách đã rời trang vẫn còn khi quay lại.
    onSuccess: (r) => {
      appendAdvisorMessage(userId, { role: 'assistant', content: r.reply, products: r.products });
    },
    onError: (e: unknown) => {
      notify(errText(e), 'error');
      appendAdvisorMessage(userId, { role: 'assistant', content: SORRY, failed: true });
    },
    onSettled: () => {
      sendingRef.current = false;
    },
  });

  const pending = useIsMutating({ mutationKey: CHAT_MUTATION_KEY }) > 0;

  // Tin mới (của bạn, trả lời, hay trạng thái "đang soạn") phải hiện trong tầm nhìn mà khách không phải tự kéo xuống.
  useEffect(() => {
    if (messages.length === 0) return;
    const reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    endRef.current?.scrollIntoView?.({ block: 'end', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [messages.length, pending]);

  const post = (text: string): boolean => {
    const t = text.trim();
    if (!t || pending || sendingRef.current) return false;
    sendingRef.current = true;
    appendAdvisorMessage(userId, { role: 'user', content: t });
    chatM.mutate({ text: t, history: toHistory(messages) });
    return true;
  };

  // Khách đã tự hỏi thì câu nhớ từ trước khi đăng nhập hết việc: để lại sẽ gửi trùng khi cấu hình về sau.
  const send = (text: string) => {
    if (!post(text)) return;
    takeLoginIntent('ask', PATH);
    setDraft('');
  };

  // Câu gợi ý khách bấm trước khi đăng nhập. Chờ có cấu hình: lúc chưa biết trợ lý đang bật hay tắt mà gửi thì khách nhận lỗi.
  // Gọi `post` chứ không `send`: khách có thể đang gõ dở câu khác.
  const postLatest = useRef(post);
  postLatest.current = post;
  useEffect(() => {
    if (!ready) return;
    const asked = takeLoginIntent('ask', PATH)?.id;
    if (asked && SUGGESTIONS.includes(asked)) postLatest.current(asked);
  }, [ready]);

  // Gửi lại đúng câu hỏi vừa lỗi: bỏ tin xin lỗi, giữ tin của khách (không nhân đôi), lịch sử là các lượt trước câu đó.
  const retry = (failedIndex: number) => {
    const question = messages[failedIndex - 1];
    if (pending || sendingRef.current || question?.role !== 'user') return;
    sendingRef.current = true;
    truncateAdvisorMessages(userId, failedIndex);
    chatM.mutate({ text: question.content, history: toHistory(messages.slice(0, failedIndex - 1)) });
  };

  // Enter gửi, Shift+Enter xuống dòng. Bộ gõ tiếng Việt dùng Enter để chốt chữ đang gõ dở (isComposing / keyCode 229): không gửi lúc đó.
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    send(draft);
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col lg:max-w-4xl">
      <div role="log" aria-label="Cuộc trò chuyện" className="min-h-[50vh] py-3">
        {messages.length === 0 && (
          <Welcome intro="Bạn đang tìm giải pháp hay sản phẩm sinh học an lành nào cho gia đình?">
            <div className="mt-5 flex flex-col gap-2.5 text-left">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => send(s)} className={SUGGESTION_CARD}>
                  {s}
                </button>
              ))}
            </div>
          </Welcome>
        )}

        {messages.map((m, i) => (
          <div key={i} className={`mb-3 ${m.role === 'user' ? 'text-right' : 'text-left'}`}>
            <div
              className={`inline-block max-w-[85%] lg:max-w-[70%] whitespace-pre-wrap break-words rounded-card px-3 py-2 text-left text-sm ${
                m.role === 'user' ? 'bg-forest-600 text-stone-0' : 'bg-stone-0 text-stone-900 shadow-card'
              }`}
            >
              {m.content}
            </div>
            {m.failed && i === messages.length - 1 && !pending && (
              <div className="mt-1.5">
                <button type="button" className={miniBtnSecondary} onClick={() => retry(i)}>
                  Thử lại
                </button>
              </div>
            )}
            {m.products && m.products.length > 0 && (
              <div className="mt-2 flex max-w-md flex-col gap-1.5 text-left lg:max-w-lg">
                {m.products.map((p) => (
                  <ProductRow key={p.id} p={p} />
                ))}
              </div>
            )}
          </div>
        ))}

        {pending && (
          <div role="status" className="text-xs text-stone-600">
            Trợ lý đang soạn…
          </div>
        )}
        <div ref={endRef} aria-hidden="true" className="max-md:scroll-mb-[var(--sticky-bar-h)]" />
      </div>

      <p className="py-1 text-center text-xs text-stone-600">Gợi ý chỉ để tham khảo.</p>

      <div ref={barRef} data-sticky-bar className="sticky bottom-0 flex items-end gap-2 border-t border-stone-200 bg-stone-0 p-2 md:px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] max-md:fixed max-md:inset-x-0 max-md:z-30 max-md:items-center">
        <textarea
          ref={fieldRef}
          className={`${ui.field} min-w-0 flex-1 resize-none py-2`}
          placeholder="Nhập câu hỏi…"
          aria-label="Nhập câu hỏi"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={500}
        />
        {/* Không gộp isPending vào disabled (nút đang giữ focus mà disabled thì Chromium thả focus về body): nút báo bận bằng aria-busy + aria-disabled, bấm lại thì send() tự chặn. */}
        <button
          type="button"
          className={`${ui.btnPrimary} max-md:px-8`}
          disabled={!draft.trim()}
          aria-busy={pending || undefined}
          aria-disabled={pending || undefined}
          onClick={() => send(draft)}
        >
          Gửi
        </button>
      </div>
      <GameNoticeBar notice={notice} raised />
    </div>
  );
}

export default function AdvisorPage() {
  const phase = useAuthPhase();
  const { user } = useAuth();
  const cfg = usePublicConfig();
  // Đã đăng xuất (biết chắc là khách) thì xoá hội thoại; 'loading'/'unavailable' chỉ là chưa rõ nên giữ.
  useEffect(() => {
    if (phase === 'guest') clearAdvisorMessages();
  }, [phase]);
  // Link cũ/đã lưu tới trang khi AI bị tắt: nói rõ trợ lý đang nghỉ thay vì để khách gõ rồi nhận lỗi hay bị đẩy đi không một lời.
  const aiOff = cfg.isLoaded && cfg.aiAdvisorEnabled !== true;

  return (
    <main className={`${PAGE_WIDE} py-6 pb-24 max-md:pb-0 max-md:pt-0`}>
      <PageHeader title="Trợ lý AI Tubu" backHref="/" subtitle={aiOff || !cfg.isLoaded ? undefined : 'Tư vấn sản phẩm tiêu dùng xanh 24/7'} />
      <div className="mt-4">
        {aiOff ? (
          <AdvisorPaused />
        ) : (
          <>
            {phase === 'loading' && <AuthLoading />}
            {phase === 'unavailable' && <SessionUnavailable />}
            {phase === 'guest' && <GuestIntro />}
            {phase === 'authenticated' && <Advisor userId={user?.id ?? ''} ready={cfg.isLoaded} />}
          </>
        )}
      </div>
    </main>
  );
}
