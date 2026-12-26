'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createAdminMission,
  listAdminMissions,
  MISSION_KIND_OPTIONS,
  updateAdminMission,
  type AdminMission,
  type MissionKind,
} from '@/lib/admin-client';
import { RowMenu } from '@/app/merchant/row-menu';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { useConfirm } from './confirm-dialog';
import { useSection } from './section-hash';
import { SideDrawer } from './side-drawer';
import { BTN_PRIMARY, BTN_XS_SECONDARY, INPUT_CLASS, LoadError, ToneBadge, ListSkeleton } from './ui';
import { SeasonAdmin } from './season-admin';
import { actionErrorText } from '@/lib/admin-error-text';
import { settleWithin } from '@/lib/settle-within';

// Tab Nhiệm vụ nằm trong First Load của /admin; màn Câu đố ít dùng nên nạp khi tab mở.
const GameQuizAdmin = dynamic(() => import('./game-quiz-tab').then((m) => m.GameQuizAdmin), {
  loading: () => <ListSkeleton label="Đang tải câu đố" rows={3} className="h-16" />,
});

const REWARD_POINTS_MAX = 500_000;
const CHECKIN_NOTE = 'Nhiệm vụ điểm danh: nếu khách dùng vé giữ lửa hay hồi sinh chuỗi thì nhiệm vụ đếm lại từ ngày đó (khách chỉ thấy dòng này trên thẻ nhiệm vụ khi đã dùng vé giữ lửa hay hồi sinh sau ngày bắt đầu nhiệm vụ).';

const SECTIONS = [
  { key: 'nhiem-vu', label: 'Nhiệm vụ', add: 'Thêm nhiệm vụ' },
  { key: 'mua', label: 'Mùa', add: 'Thêm mùa' },
  { key: 'cau-do', label: 'Câu đố', add: 'Thêm câu đố' },
] as const;
type SectionKey = (typeof SECTIONS)[number]['key'];

/** Nhiệm vụ, Mùa và Câu đố của Vườn Xanh: mỗi phần một tab con theo dấu # của URL, chung một nút Thêm. */
export function EngagementTab() {
  const [section, setSection] = useSection<SectionKey>(['nhiem-vu', 'mua', 'cau-do']);
  const [adding, setAdding] = useState(false);
  const closeAdd = () => setAdding(false);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <SegmentedTabs label="Mục Nhiệm vụ" items={[...SECTIONS]} value={section} onChange={(key) => setSection(key as SectionKey)} scroll />
        </div>
        <button type="button" onClick={() => setAdding(true)} aria-label={SECTIONS.find((s) => s.key === section)!.add} className={`${BTN_PRIMARY} shrink-0`}>
          Thêm
        </button>
      </div>
      {section === 'nhiem-vu' && <Missions adding={adding} onCloseAdd={closeAdd} />}
      {section === 'mua' && <SeasonAdmin adding={adding} onCloseAdd={closeAdd} />}
      {section === 'cau-do' && <GameQuizAdmin adding={adding} onCloseAdd={closeAdd} />}
    </div>
  );
}

/** Thêm nhiệm vụ trong các loại hệ thống biết chấm; nhiệm vụ có sẵn sửa chữ, điểm thưởng và tạm dừng được (mục tiêu giữ nguyên vì đổi sẽ lệch lượt đã nhận). */
function Missions({ adding, onCloseAdd }: { adding: boolean; onCloseAdd: () => void }) {
  const missionsQ = useQuery({ queryKey: ['admin-missions'], queryFn: listAdminMissions });
  return (
    <section aria-labelledby="missions-h">
      <h2 id="missions-h" className="sr-only">Nhiệm vụ Vườn Xanh</h2>
      {missionsQ.isLoading && <ListSkeleton label="Đang tải danh sách nhiệm vụ" rows={3} className="h-16" />}
      {missionsQ.isError && <LoadError onRetry={() => void missionsQ.refetch()} retrying={missionsQ.isFetching}>Không tải được danh sách nhiệm vụ.</LoadError>}
      {missionsQ.data?.length === 0 && <p className="text-sm text-stone-500">Chưa có nhiệm vụ nào.</p>}
      <ul className="space-y-2">
        {missionsQ.data?.map((m) => <MissionRow key={m.id} item={m} />)}
      </ul>
      {adding && <NewMission onClose={onCloseAdd} />}
    </section>
  );
}

const pointsProblem = (raw: string) => {
  const points = Number(raw);
  const ok = raw.trim() !== '' && Number.isInteger(points) && points >= 0 && points <= REWARD_POINTS_MAX;
  return ok ? null : `Điểm thưởng từ 0 đến ${REWARD_POINTS_MAX.toLocaleString('vi-VN')}, số nguyên.`;
};

const BLANK = { title: '', description: '', kind: 'ORDER_COUNT' as MissionKind, goal: '1', rewardPoints: '' };

function NewMission({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [f, setF] = useState(BLANK);
  const [err, setErr] = useState<string | null>(null);
  const opt = MISSION_KIND_OPTIONS.find((o) => o.kind === f.kind)!;
  const goal = Number(f.goal);
  const points = Number(f.rewardPoints);
  const goalOk = f.goal.trim() !== '' && Number.isInteger(goal) && goal >= 1 && goal <= opt.goalMax;
  const badPoints = pointsProblem(f.rewardPoints);
  const create = useMutation({
    mutationFn: () => createAdminMission({ title: f.title.trim(), description: f.description.trim(), kind: f.kind, goal, rewardPoints: points }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-missions'] });
      onClose();
    },
    onError: (e) => setErr(actionErrorText(e)),
  });

  return (
    <SideDrawer
      title="Thêm nhiệm vụ"
      dirty={!create.isPending && JSON.stringify(f) !== JSON.stringify(BLANK)}
      onClose={() => {
        if (!create.isPending) onClose();
      }}
    >
      <form
        aria-label="Thêm nhiệm vụ"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          const ok = await confirm({
            title: 'Thêm nhiệm vụ mới',
            message: `Chỉ tính việc khách làm từ lúc tạo, việc đã làm trước đó không được tính. Mỗi khách nhận tối đa ${new Intl.NumberFormat("vi-VN").format(points)} Điểm Xanh một lần cho nhiệm vụ này. ${f.kind === 'CHECKIN_STREAK' ? CHECKIN_NOTE + ' ' : ''}Thêm nhiệm vụ "${f.title.trim()}"?`,
            confirmLabel: 'Thêm nhiệm vụ',
          });
          if (ok) create.mutate();
        }}
      >
        <label className="block text-xs text-stone-600">
          <span className="mb-1 block">Khách cần làm gì</span>
          <select
            name="kind"
            value={f.kind}
            onChange={(e) => setF({ ...f, kind: e.target.value as MissionKind, goal: '1' })}
            className={`${INPUT_CLASS} min-h-[44px] sm:min-h-0`}
          >
            {MISSION_KIND_OPTIONS.map((o) => (
              <option key={o.kind} value={o.kind}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs text-stone-600">
            <span className="mb-1 block">Cần đạt ({opt.unit})</span>
            <input name="goal" inputMode="numeric" value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} className={INPUT_CLASS} />
          </label>
          <label className="text-xs text-stone-600">
            <span className="mb-1 block">Điểm thưởng mỗi khách (phải nhập)</span>
            <input name="rewardPoints" inputMode="numeric" value={f.rewardPoints} onChange={(e) => setF({ ...f, rewardPoints: e.target.value })} className={INPUT_CLASS} />
          </label>
        </div>
        <label className="block text-xs text-stone-600">
          <span className="mb-1 block">Tiêu đề</span>
          <input name="title" maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={INPUT_CLASS} />
        </label>
        <label className="block text-xs text-stone-600">
          <span className="mb-1 block">Mô tả</span>
          <textarea name="description" rows={2} maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={INPUT_CLASS} />
        </label>
        <p className="text-xs text-stone-600">Chỉ tính việc khách làm từ lúc tạo nhiệm vụ. Mục tiêu đặt một lần, không sửa lại được.</p>
        {f.kind === 'CHECKIN_STREAK' && <p className="text-xs text-stone-600">{CHECKIN_NOTE}</p>}
        {!goalOk && <p className="text-xs text-warning-fg">Mục tiêu là số nguyên từ 1 đến {opt.goalMax}.</p>}
        {badPoints && <p className="text-xs text-warning-fg">{badPoints}</p>}
        {err && <p role="alert" className="text-xs text-danger-fg">{err}</p>}
        <button type="submit" disabled={!goalOk || !!badPoints || !f.title.trim() || create.isPending} className={`${BTN_PRIMARY} w-full`}>
          {create.isPending ? 'Đang thêm…' : 'Thêm nhiệm vụ'}
        </button>
      </form>
      {dialog}
    </SideDrawer>
  );
}

function EditMission({ item, onClose, onSaved }: { item: AdminMission; onClose: () => void; onSaved: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ title: item.title, description: item.description, rewardPoints: String(item.rewardPoints) });
  const [err, setErr] = useState<string | null>(null);
  const points = Number(f.rewardPoints);
  const badPoints = pointsProblem(f.rewardPoints);
  const dirty = f.title.trim() !== item.title || f.description.trim() !== item.description || f.rewardPoints.trim() !== String(item.rewardPoints);
  const save = useMutation({
    // Chỉ gửi ô đã đổi: `item` có thể là bản cũ nếu danh sách chưa tải lại, gửi cả ba là kéo điểm thưởng về số cũ.
    mutationFn: () =>
      updateAdminMission(item.id, {
        ...(f.title.trim() !== item.title && { title: f.title.trim() }),
        ...(f.description.trim() !== item.description && { description: f.description.trim() }),
        ...(f.rewardPoints.trim() !== String(item.rewardPoints) && { rewardPoints: points }),
      }),
    onSuccess: async () => {
      await settleWithin(qc.invalidateQueries({ queryKey: ['admin-missions'] }));
      onSaved();
    },
    onError: (e) => setErr(actionErrorText(e)),
  });
  return (
    <SideDrawer
      title="Sửa nhiệm vụ"
      dirty={dirty && !save.isPending}
      onClose={() => {
        if (!save.isPending) onClose();
      }}
    >
      <form
        aria-label="Sửa nhiệm vụ"
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setErr(null);
          save.mutate();
        }}
      >
        <label className="block text-xs text-stone-600">
          <span className="mb-1 block">Tiêu đề</span>
          <input name="title" maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={INPUT_CLASS} />
        </label>
        <label className="block text-xs text-stone-600">
          <span className="mb-1 block">Điểm thưởng mỗi khách (phải nhập)</span>
          <input name="rewardPoints" inputMode="numeric" value={f.rewardPoints} onChange={(e) => setF({ ...f, rewardPoints: e.target.value })} className={INPUT_CLASS} />
        </label>
        <label className="block text-xs text-stone-600">
          <span className="mb-1 block">Mô tả</span>
          <textarea name="description" rows={3} maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={INPUT_CLASS} />
        </label>
        <p className="text-xs text-stone-600">Điểm mới chỉ áp dụng cho lượt nhận sau khi lưu. Mục tiêu không sửa được.</p>
        {badPoints && <p className="text-xs text-warning-fg">{badPoints}</p>}
        {err && <p role="alert" className="text-xs text-danger-fg">{err}</p>}
        <button type="submit" disabled={!dirty || !!badPoints || !f.title.trim() || save.isPending} className={`${BTN_PRIMARY} w-full`}>
          {save.isPending ? 'Đang lưu…' : 'Lưu'}
        </button>
      </form>
    </SideDrawer>
  );
}

function MissionRow({ item }: { item: AdminMission }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const toggle = useMutation({
    mutationFn: () => updateAdminMission(item.id, { disabled: !item.disabled }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-missions'] }),
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  return (
    <li data-mission={item.code} className="rounded-card border border-stone-200 bg-stone-0 px-3 py-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 text-xs text-stone-600">
          <p className="break-words text-sm font-medium text-stone-900">
            {item.title} · {item.rewardPoints.toLocaleString('vi-VN')} điểm
          </p>
          <p className="break-words">
            {MISSION_KIND_OPTIONS.find((o) => o.kind === item.kind)?.label ?? item.code} · Mục tiêu {item.goal}
            {item.isRepeatable ? ' · lặp lại' : ''} · {item.claimedCount} lượt đã nhận
          </p>
          {item.description && <p className="truncate text-stone-500">{item.description}</p>}
          {item.disabled && <ToneBadge tone="warning">Đang tạm dừng</ToneBadge>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMsg(null);
              setEditing(true);
            }}
            aria-label={`Sửa nhiệm vụ: ${item.title}`}
            className={BTN_XS_SECONDARY}
          >
            Sửa
          </button>
          <RowMenu
            label={`Thao tác khác: ${item.title}`}
            items={[
              {
                label: item.disabled ? 'Bật lại' : 'Tạm dừng (ẩn với khách)',
                disabled: toggle.isPending,
                onSelect: () => {
                  setMsg(null);
                  toggle.mutate();
                },
              },
            ]}
          />
        </div>
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {msg.text}
        </p>
      )}
      {editing && (
        <EditMission
          item={item}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setMsg({ ok: true, text: 'Đã lưu.' });
          }}
        />
      )}
    </li>
  );
}
