import { useId, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import { findGeoOption, geoOptionKey } from '@tubutree/app-core/geo-option';
import { getProvinces, getCommunes, type GeoOption } from '../services/geo-api';
import { displayProvinceName, filterProvinces, mergeProvinces, provinceLabel } from '@tubutree/app-core/geo-provinces';
import { vi } from '../i18n/vi';
import { BottomSheet } from './ui/bottom-sheet';
import { Icon } from './ui/icon';
import { SearchField } from './ui/search-field';
import { Text } from './ui/text';

/** Giá trị địa giới: tên hiển thị + mã Pancake (gửi khi đặt đơn). */
export interface GeoValue {
  province: string;
  provinceCode: string;
  ward: string;
  wardCode: string;
}

export const EMPTY_GEO: GeoValue = { province: '', provinceCode: '', ward: '', wardCode: '' };

/** Lọc không dấu, không phân biệt hoa/thường; ô tìm trống giữ nguyên toàn bộ danh sách. */
export function filterGeoOptions(options: readonly GeoOption[], query: string): GeoOption[] {
  return filterProvinces(options, query);
}

const RETRY_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 44,
  marginTop: 2,
  padding: 0,
  border: 'none',
  background: 'none',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
};

/**
 * Picker địa giới 2 cấp Tỉnh → Phường/Xã, danh mục lấy TỪ Pancake (mã "84_VN*" chuẩn
 * → đặt đơn không lỗi). Chọn tỉnh, kể cả chọn lại đúng tỉnh cũ, luôn xoá phường: phường có thể do app điền sẵn từ lần trước, giữ lại thì
 * khách dễ đặt nhầm nơi giao. `provinceLocked`: tỉnh giữ theo `value` (sửa đơn chỉ trong tỉnh của đơn), không vẽ ô Tỉnh và
 * không tải danh sách tỉnh; màn chứa tự ghi tỉnh đang khoá. Cùng web `components/geo-picker.tsx`.
 */
export function GeoPicker({
  value,
  onChange,
  errorProvince,
  errorWard,
  provinceLocked = false,
}: {
  value: GeoValue;
  onChange: (v: GeoValue) => void;
  errorProvince?: string;
  errorWard?: string;
  provinceLocked?: boolean;
}) {
  const errId = useId();
  const provincesQ = useQuery({ queryKey: ['geo-provinces'], queryFn: getProvinces, staleTime: Infinity, enabled: !provinceLocked, select: mergeProvinces });
  const communesQ = useQuery({
    queryKey: ['geo-communes', value.provinceCode],
    queryFn: () => getCommunes(value.provinceCode),
    enabled: !!value.provinceCode,
    staleTime: Infinity,
  });

  return (
    <>
      {!provinceLocked && (
        <div>
          <GeoSelect
            label="Tỉnh/Thành phố"
            placeholder={
              provincesQ.isLoading ? 'Đang tải…' : provincesQ.isError ? vi.errors.loadFailed : 'Chọn tỉnh/thành'
            }
            options={provincesQ.data ?? []}
            selected={findGeoOption(provincesQ.data ?? [], value.provinceCode, value.province)}
            saved={value.province}
            invalid={!!errorProvince}
            errorId={`${errId}-province`}
            onSelect={(o) => onChange({ province: o.name, provinceCode: o.code, ward: '', wardCode: '' })}
          />
          {errorProvince && <ErrText id={`${errId}-province`}>{errorProvince}</ErrText>}
          {/* API lỗi thì Select sẽ im lặng mãi ở placeholder nếu không có dòng này — cho user biết + retry */}
          {provincesQ.isError && !errorProvince && (
            <button type="button" onClick={() => void provincesQ.refetch()} style={RETRY_STYLE}>
              <Icon icon={TriangleAlert} size="sm" tone="danger" />
              <Text variant="caption" tone="danger">
                {vi.errors.loadFailed} · {vi.common.retry}
              </Text>
            </button>
          )}
        </div>
      )}

      <div>
        <GeoSelect
          label="Phường/Xã"
          placeholder={
            !value.provinceCode
              ? 'Chọn tỉnh/thành trước'
              : communesQ.isLoading
                ? 'Đang tải…'
                : communesQ.isError
                  ? vi.errors.loadFailed
                  : 'Chọn phường/xã'
          }
          options={communesQ.data ?? []}
          selected={findGeoOption(communesQ.data ?? [], value.wardCode, value.ward)}
          saved={value.ward}
          invalid={!!errorWard}
          errorId={`${errId}-ward`}
          disabled={!value.provinceCode}
          onSelect={(o) => onChange({ ...value, ward: o.name, wardCode: o.code })}
        />
        {errorWard && <ErrText id={`${errId}-ward`}>{errorWard}</ErrText>}
        {communesQ.isError && !errorWard && (
          <button type="button" onClick={() => void communesQ.refetch()} style={RETRY_STYLE}>
            <Icon icon={TriangleAlert} size="sm" tone="danger" />
            <Text variant="caption" tone="danger">
              {vi.errors.loadFailed} · {vi.common.retry}
            </Text>
          </button>
        )}
      </div>
    </>
  );
}

/** Ô chọn mở bảng có ô tìm không dấu — danh sách phường của thành phố lớn dài hàng trăm mục. */
function GeoSelect({
  label,
  placeholder,
  options,
  selected,
  saved,
  invalid,
  errorId,
  disabled,
  onSelect,
}: {
  label: string;
  placeholder: string;
  options: readonly GeoOption[];
  /** Dòng đang chọn, là phần tử của `options` nên so tham chiếu; nhiều tỉnh cũ chung mã nên không so bằng mã. */
  selected: GeoOption | undefined;
  /** Tên đã lưu: hiện khi không khớp dòng nào (mã chung nhiều tỉnh cũ), như web; không dòng nào có dấu chọn. */
  saved?: string;
  invalid: boolean;
  errorId?: string;
  disabled?: boolean;
  onSelect: (option: GeoOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const shown = filterGeoOptions(options, query);
  // Tên đang lưu là tên sẽ gửi đi; danh sách tỉnh đã gộp nên dòng được tick có thể mang tên khác.
  const text = displayProvinceName(saved || selected?.name || '');

  const close = () => {
    setOpen(false);
    setQuery('');
  };
  const pick = (o: GeoOption) => {
    onSelect(o);
    close();
  };

  return (
    <>
      <Text variant="field-label" tone="secondary" as="div" style={{ marginBottom: 4 }}>
        {label}
      </Text>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${label}: ${text || placeholder}`}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        disabled={disabled}
        onClick={() => setOpen(true)}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          width: '100%',
          minHeight: 44,
          padding: '0 12px',
          boxSizing: 'border-box',
          font: 'inherit',
          textAlign: 'left',
          background: 'var(--color-bg-surface)',
          border: `1px solid ${invalid ? 'var(--color-text-danger)' : 'var(--color-border-default)'}`,
          borderRadius: 'var(--radius-control)',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.6 : 1,
        }}
      >
        <Text variant="body-md" tone={text ? 'primary' : 'tertiary'}>
          {text || placeholder}
        </Text>
        <Icon icon={ChevronDown} size="sm" tone="muted" />
      </button>
      <BottomSheet open={open} onClose={close} title={label} size="full">
        <SearchField
          value={query}
          onChange={setQuery}
          onSubmit={() => {
            if (shown.length === 1) pick(shown[0]!);
          }}
          label={`Tìm ${label.toLowerCase()}`}
          clearLabel="Xoá từ khoá"
          placeholder="Tìm theo tên, không cần gõ dấu"
        />
        <div
          role="listbox"
          aria-label={label}
          style={{ marginTop: 8, maxHeight: 'calc(92vh - 200px)', overflowY: 'auto' }}
        >
          {shown.length === 0 && (
            <Text variant="body-sm" tone="secondary" as="div" style={{ padding: '12px 4px' }}>
              Không tìm thấy kết quả phù hợp
            </Text>
          )}
          {shown.map((o) => (
            <button
              key={geoOptionKey(o)}
              type="button"
              role="option"
              aria-selected={o === selected}
              onClick={() => pick(o)}
              style={{
                display: 'block',
                width: '100%',
                minHeight: 44,
                padding: '10px 4px',
                font: 'inherit',
                textAlign: 'left',
                background: 'none',
                border: 'none',
                borderBottom: '1px solid var(--color-border-subtle)',
                cursor: 'pointer',
              }}
            >
              <Text variant="body-md" style={o === selected ? { fontWeight: 600 } : undefined}>
                {provinceLabel(o)}
              </Text>
            </button>
          ))}
        </div>
      </BottomSheet>
    </>
  );
}

function ErrText({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <div id={id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
      <Icon icon={TriangleAlert} size="sm" tone="danger" />
      <Text variant="caption" tone="danger">
        {children}
      </Text>
    </div>
  );
}
