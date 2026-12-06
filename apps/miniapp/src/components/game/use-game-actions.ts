import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'zmp-ui';
import { checkInSuccessText } from '@tubutree/app-core/daily-check-in-copy';
import {
  checkIn,
  collectDew,
  buyStreakFreeze,
  repairStreak,
  spin,
  answerQuiz,
  waterTree,
  buyTree,
  claimMission,
  unlockPlot,
  waterPlot,
  claimSeasonPass,
  type AnswerResult,
  type HarvestCouponCap,
  type HarvestReward,
} from '../../services/game-api';
import { haptic } from '../../utils/haptic';
import { getErrorMessage, isServerRejection, isStaleStateError } from '../../services/api';
import { isHttpError } from '../../services/http';
import { newIdempotencyKey } from '../../utils/idempotency';
import { gameMoreCopy, isStaleQuizMessage } from '@tubutree/app-core/game-more-copy';
import { viGame } from '../../i18n/vi-game';
import { formatDrops, formatPoints } from '../../utils/format';
import { settleWithin } from '../../utils/settle-within';
import { useLockedMutation } from './use-locked-mutation';

export type { HarvestReward };

interface HeldKey {
  key: string;
  at: number;
}
/** Hạn giữ một Idempotency-Key của một ý định chưa rõ kết quả. */
const KEY_HOLD_MS = 15 * 60 * 1000;

/** Phần của phản hồi tưới mà hộp chúc mừng cần ngoài `reward`. */
export interface HarvestMeta {
  couponCapped: HarvestCouponCap | null;
  /** Khách vãng lai: API không cấp mã và điểm cây mầm (`couponCapped` hoặc `rewardBlocked` = 'GUEST'). */
  guest: boolean;
  /** Mọi mã của lần thu hoạch: `coupons` nếu có, không thì `coupon` cũ. */
  coupons: string[];
  /** 💧 cần cho cây kế tiếp (target sau thu hoạch). */
  nextTarget: number;
  /** Lần thu hoạch có cây mầm (nhận điểm, không góp quỹ). */
  sprout: boolean;
}

interface WateringResult {
  harvested: boolean;
  progress: number;
  target: number;
  couponCapped?: HarvestCouponCap | 'GUEST';
  rewardBlocked?: 'GUEST' | string;
  reward?: HarvestReward & { coupons?: (string | { code: string })[] };
}

const harvestMeta = (r: WateringResult): HarvestMeta => {
  const list = (r.reward?.coupons ?? []).map((c) => (typeof c === 'string' ? c : c.code)).filter(Boolean);
  const coupons = list.length > 0 ? list : r.reward?.coupon ? [r.reward.coupon] : [];
  return {
    couponCapped: r.couponCapped === 'DAY' || r.couponCapped === 'MONTH' || r.couponCapped === 'OFF' ? r.couponCapped : null,
    guest: r.couponCapped === 'GUEST' || r.rewardBlocked === 'GUEST',
    coupons,
    nextTarget: r.target,
    sprout: r.reward?.sprout === true,
  };
};

/**
 * Mọi lệnh ghi của trang Vườn Xanh. Trạng thái giao diện (hộp thu hoạch, đáp án quiz) ở lại trang và
 * đi vào qua callback, để việc ẩn/hiện khối theo tab không làm mất nó. Mỗi mutation giữ nguyên danh sách
 * khoá cần làm mới: số dư Điểm Xanh đọc ở màn Thanh toán, nên thiếu khoá là hiện số cũ.
 */
export function useGameActions({
  onHarvest,
  onAnswered,
}: {
  onHarvest: (reward: HarvestReward | undefined, meta: HarvestMeta) => void;
  onAnswered: (result: AnswerResult, vars: { id: string; choice: number }) => void;
}) {
  const { openSnackbar } = useSnackbar();
  const queryClient = useQueryClient();

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['game'] }),
      queryClient.invalidateQueries({ queryKey: ['me'] }),
      // Điểm Xanh vừa đổi → màn Thanh toán đọc số dư từ ['loyalty'], phải làm mới cùng lúc, nếu không
      // khách vừa tiêu xong sang checkout vẫn thấy số cũ.
      queryClient.invalidateQueries({ queryKey: ['loyalty'] }),
    ]);
  // Việc một-lần (nhận thưởng, hứng sương, mở lô) giữ khoá tới khi dữ liệu mới về: nhả sớm thì nút còn sáng trên dữ liệu cũ và
  // cú chạm kế tiếp bị máy chủ từ chối ngay sau lời báo thành công. Có hạn để mạng chậm không giữ nút lâu hơn lệnh vừa xong.
  const refreshThenRelease = () => settleWithin(refresh());
  // Hết thời gian: máy chủ có thể đã ghi nhận thao tác, nên làm mới để màn hình khớp với sổ.
  const onError = (e: unknown) => {
    openSnackbar({ text: getErrorMessage(e), type: 'error' });
    if (isHttpError(e) && e.code === 'ECONNABORTED') void refresh();
  };

  // Máy chủ từ chối một lệnh ghi bằng 400/404/409 (đã nhận, lô đã đổi, không còn đủ điều kiện, thiếu nước/điểm): thẻ đang hiện đã cũ nên tải lại
  // rồi mới nhả khoá. Nhả ngay thì nút còn sáng trên dữ liệu cũ và chạm lại nhận đúng lời từ chối đó. Mất mạng, quá hạn, 401 và 5xx
  // không nói gì về trạng thái thật nên không tải lại ở đây.
  const onRejectedOnce = (e: unknown) => {
    onError(e);
    return isStaleStateError(e) ? refreshThenRelease() : undefined;
  };

  const checkInM = useLockedMutation({
    mutationFn: checkIn,
    onSuccess: (r) => {
      openSnackbar({ text: checkInSuccessText(r), type: r.pending.length > 0 ? 'warning' : 'success' });
      // Cả hai phần xong thì khoá nút ngay, đừng chờ refetch (trong lúc đó nút Vườn Xanh sẽ bật lại).
      if (r.pending.length === 0) {
        queryClient.setQueryData<{ checkedInToday: boolean }>(['loyalty-checkin'], (old) => (old ? { ...old, checkedInToday: true } : old));
      }
      void queryClient.invalidateQueries({ queryKey: ['loyalty-checkin'] });
      void queryClient.invalidateQueries({ queryKey: ['points-txn'] });
      void refresh();
    },
    // Trạng thái điểm danh nằm ở ['loyalty-checkin'] (không thuộc ['loyalty']) cạnh hồ sơ ['game'], nên bị từ chối vì đã điểm danh
    // thì phải tải lại cả hai, kẻo nút còn sáng trên dữ liệu cũ.
    onError: (e: unknown) => {
      onError(e);
      return isStaleStateError(e)
        ? settleWithin(Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ['loyalty-checkin'] })]))
        : undefined;
    },
  });
  const dewM = useLockedMutation({
    mutationFn: collectDew,
    onSuccess: (r) => {
      openSnackbar({ text: `Hứng được +${formatDrops(r.seedsEarned)} từ giọt sương sáng 💦`, type: 'success' });
      return refreshThenRelease();
    },
    onError: onRejectedOnce,
  });
  // Một ý định = một Idempotency-Key: giữ qua lần bấm lại sau lỗi tạm (mạng, quá hạn, 401, 5xx: lần trước có thể đã trừ rồi, máy chủ trả lại kết quả cũ),
  // đổi sau khi thành công hoặc khi máy chủ từ chối hẳn (400/404/409/422: bấm lại là ý định mới trên dữ liệu mới).
  // Khoá có hạn 15 phút: giữ vô thời hạn thì một lần lỗi mạng từ hôm trước làm lần bấm hôm sau nhận lại kết quả cũ (máy chủ giữ khoá 30 ngày).
  const freezeKey = useRef<HeldKey | null>(null);
  const spinKey = useRef<HeldKey | null>(null);
  const keyFor = (ref: { current: HeldKey | null }) => {
    if (!ref.current || Date.now() - ref.current.at > KEY_HOLD_MS) ref.current = { key: newIdempotencyKey(), at: Date.now() };
    return ref.current.key;
  };
  const alreadyRecorded = () => openSnackbar({ text: viGame.idempotentReplay, type: 'warning' });
  const freezeM = useLockedMutation({
    mutationFn: () => buyStreakFreeze(keyFor(freezeKey)),
    onSuccess: (r) => {
      freezeKey.current = null;
      if (r.replayed) {
        alreadyRecorded();
        void refresh();
        return;
      }
      openSnackbar({ text: `Đã mua vé giữ lửa 🧊 (còn ${r.streakFreezes} vé)`, type: 'success' });
      void refresh();
    },
    onError: (e) => {
      if (isServerRejection(e)) freezeKey.current = null;
      return onRejectedOnce(e);
    },
  });
  const repairM = useLockedMutation({
    mutationFn: repairStreak,
    onSuccess: () => {
      haptic('medium');
      openSnackbar({ text: viGame.streakRepair.ok, type: 'success' });
      return settleWithin(queryClient.invalidateQueries({ queryKey: ['game', 'profile'] }));
    },
    onError: onRejectedOnce,
  });
  const handleSpin = async () => {
    try {
      const r = await spin(keyFor(spinKey));
      spinKey.current = null;
      if (r.replayed) alreadyRecorded();
      void refresh();
      return r;
    } catch (e) {
      if (isServerRejection(e)) spinKey.current = null;
      // Bánh xe giữ khoá quay tới khi Promise này xong: bị từ chối thì điểm và lượt quay đang hiện đã cũ nên tải lại trước khi nhả.
      await onRejectedOnce(e);
      throw e;
    }
  };

  const afterWatering = (label: string, r: WateringResult) => {
    if (r.harvested) {
      onHarvest(r.reward, harvestMeta(r));
    } else {
      const left = Math.max(0, r.target - r.progress);
      openSnackbar({ text: `${label} · còn ${formatDrops(left)} nữa là thu hoạch`, type: 'success' });
    }
    void refresh();
    void queryClient.invalidateQueries({ queryKey: ['game', 'forest'] });
  };

  const waterM = useLockedMutation({
    mutationFn: (drops: number) => waterTree(drops),
    onSuccess: (r, drops) => afterWatering(`Đã tưới −${formatDrops(drops)}`, r),
    // Bị từ chối bằng 400/404/409 (thiếu nước, cây đã thu hoạch ở máy khác…): số giọt và thẻ cây đang hiện đã cũ, nên tải lại rồi mới nhả khoá.
    onError: onRejectedOnce,
  });
  // Khoá chống chạm đúp của lượt góp nằm ở TreeActions (cần biết kết quả để quyết định đóng hộp hay giữ key), nên
  // đây dùng useMutation thường và caller gọi mutateAsync. Promise trả từ onError được chờ trước khi mutateAsync reject,
  // nên khoá ref ở caller giữ tới khi dữ liệu mới về.
  const buyTreeM = useMutation({
    mutationFn: (idempotencyKey: string) => buyTree(idempotencyKey),
    onSuccess: (r) => {
      openSnackbar({ text: `Đã góp 1 cây vào quỹ trồng cây 🌳 (−${formatPoints(r.cost)}) · mã ${r.certificateCode}`, type: 'success' });
      void refresh();
      void queryClient.invalidateQueries({ queryKey: ['game', 'forest'] });
    },
    onError: onRejectedOnce,
  });
  const unlockM = useLockedMutation({
    mutationFn: (slot: number) => unlockPlot(slot),
    onSuccess: () => {
      openSnackbar({ text: 'Đã mở lô đất mới 🪴', type: 'success' });
      return refreshThenRelease();
    },
    onError: onRejectedOnce,
  });
  const waterPlotM = useLockedMutation({
    mutationFn: (plotId: string) => waterPlot(plotId, 20),
    onSuccess: (r) => afterWatering(`Đã tưới lô −${formatDrops(20)}`, r),
    onError: onRejectedOnce,
  }, (plotId) => plotId);
  const claimPassM = useLockedMutation({
    mutationFn: ({ tier, track }: { tier: number; track: 'free' | 'premium' }) => claimSeasonPass(tier, track),
    onSuccess: () => {
      haptic('medium');
      openSnackbar({ text: viGame.seasonPass.claimOk, type: 'success' });
      return settleWithin(
        Promise.all([
          queryClient.invalidateQueries({ queryKey: ['game', 'seasonPass'] }),
          queryClient.invalidateQueries({ queryKey: ['game', 'profile'] }),
          // Thưởng bậc có thể là Điểm Xanh.
          queryClient.invalidateQueries({ queryKey: ['loyalty'] }),
        ]),
      );
    },
    onError: onRejectedOnce,
  }, ({ tier, track }) => `${tier}:${track}`);
  const claimMissionM = useLockedMutation({
    mutationFn: (code: string) => claimMission(code),
    onSuccess: (r) => {
      haptic('medium');
      openSnackbar({ text: viGame.missions.claimOk(r.rewardPoints), type: 'success' });
      return settleWithin(
        Promise.all([
          queryClient.invalidateQueries({ queryKey: ['game', 'missions'] }),
          queryClient.invalidateQueries({ queryKey: ['me'] }),
          // Thưởng nhiệm vụ cộng Điểm Xanh: màn Thanh toán đọc số dư từ ['loyalty'].
          queryClient.invalidateQueries({ queryKey: ['loyalty'] }),
        ]),
      );
    },
    onError: onRejectedOnce,
  }, (code) => code);
  const answerM = useLockedMutation({
    mutationFn: ({ id, choice }: { id: string; choice: number }) => answerQuiz(id, choice),
    onSuccess: (r, vars) => {
      // Hiện reveal "Bạn có biết…"; chỉ sang câu kế khi user bấm "Câu tiếp theo".
      onAnswered(r, vars);
      void queryClient.invalidateQueries({ queryKey: ['game', 'profile'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (e: unknown) => {
      const message = getErrorMessage(e);
      if (!isStaleQuizMessage(message)) return onError(e);
      openSnackbar({ text: gameMoreCopy.quiz.staleSet, type: 'warning' });
      return settleWithin(queryClient.invalidateQueries({ queryKey: ['game', 'quiz'] }));
    },
  }, ({ id }) => id);

  return {
    checkInM,
    dewM,
    freezeM,
    repairM,
    handleSpin,
    waterM,
    buyTreeM,
    unlockM,
    waterPlotM,
    claimPassM,
    claimMissionM,
    answerM,
  };
}
