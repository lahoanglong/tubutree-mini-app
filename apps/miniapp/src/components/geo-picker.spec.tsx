import { act, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';

const mocks = vi.hoisted(() => ({ getProvinces: vi.fn(), getCommunes: vi.fn() }));
vi.mock('../services/geo-api', () => ({ getProvinces: mocks.getProvinces, getCommunes: mocks.getCommunes }));

import { GeoPicker, EMPTY_GEO, filterGeoOptions, type GeoValue } from './geo-picker';

const WARDS = [
  { code: 'w1', name: 'Phường Ba Đình' },
  { code: 'w2', name: 'Phường Đống Đa' },
  { code: 'w3', name: 'Xã Thanh Trì' },
];

describe('filterGeoOptions (R6-BUYER-11)', () => {
  it('không phân biệt dấu và hoa/thường', () => {
    expect(filterGeoOptions(WARDS, 'dong da').map((o) => o.code)).toEqual(['w2']);
    expect(filterGeoOptions(WARDS, 'BA ĐÌNH').map((o) => o.code)).toEqual(['w1']);
    expect(filterGeoOptions(WARDS, 'phuong').map((o) => o.code)).toEqual(['w1', 'w2']);
  });
  it('ô tìm trống hoặc chỉ khoảng trắng: giữ nguyên danh sách', () => {
    expect(filterGeoOptions(WARDS, '')).toHaveLength(3);
    expect(filterGeoOptions(WARDS, '  ')).toHaveLength(3);
  });
});

function Harness({ onValue }: { onValue: (v: GeoValue) => void }) {
  const [v, setV] = useState<GeoValue>({ province: 'Hà Nội', provinceCode: 'p1', ward: '', wardCode: '' });
  return (
    <GeoPicker
      value={v}
      onChange={(n) => {
        setV(n);
        onValue(n);
      }}
    />
  );
}

function renderHarness(onValue = vi.fn()) {
  mocks.getProvinces.mockResolvedValue([{ code: 'p1', name: 'Hà Nội' }]);
  mocks.getCommunes.mockResolvedValue(WARDS);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Harness onValue={onValue} />
    </QueryClientProvider>,
  );
  return onValue;
}

describe('GeoPicker: tìm phường/xã', () => {
  it('gõ không dấu lọc danh sách; chọn một dòng thì trả đúng tên + mã và đóng bảng', async () => {
    const onValue = renderHarness();
    await waitFor(() => expect(mocks.getCommunes).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /^Phường\/Xã/ }));
    const list = await screen.findByRole('listbox', { name: 'Phường/Xã' });
    expect(within(list).getAllByRole('option')).toHaveLength(3);

    fireEvent.change(screen.getByRole('searchbox', { name: /Tìm phường/i }), { target: { value: 'dong DA' } });
    const options = within(screen.getByRole('listbox', { name: 'Phường/Xã' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Phường Đống Đa']);

    fireEvent.click(options[0]!);
    expect(onValue).toHaveBeenLastCalledWith({ province: 'Hà Nội', provinceCode: 'p1', ward: 'Phường Đống Đa', wardCode: 'w2' });
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Phường/Xã' })).not.toBeInTheDocument());
  });

  it('không khớp: báo không tìm thấy', async () => {
    renderHarness();
    await waitFor(() => expect(mocks.getCommunes).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /^Phường\/Xã/ }));
    fireEvent.change(await screen.findByRole('searchbox', { name: /Tìm phường/i }), { target: { value: 'zzz' } });
    expect(screen.getByText('Không tìm thấy kết quả phù hợp')).toBeInTheDocument();
  });

  it('nhãn hai ô chọn dùng bậc field-label (12px/1,33/500) như nhãn của Field', async () => {
    renderHarness();
    await waitFor(() => expect(mocks.getCommunes).toHaveBeenCalled());
    for (const name of ['Tỉnh/Thành phố', 'Phường/Xã']) {
      const el = screen.getAllByText(name).find((e) => e.style.fontSize !== '')!;
      expect(el.style.fontSize).toBe('var(--type-field-label-size)');
      expect(el.style.fontWeight).toBe('var(--type-field-label-weight)');
    }
  });

  it('tỉnh cũ chung mã sau sáp nhập (dữ liệu Pancake thật): chọn Hồ Chí Minh thì lưu và hiện Hồ Chí Minh, một dòng có dấu chọn', async () => {
    mocks.getProvinces.mockResolvedValue([
      { code: '84_VN129', name: 'Bà Rịa-Vũng Tàu' },
      { code: '84_VN129', name: 'Bình Dương' },
      { code: '84_VN129', name: 'Hồ Chí Minh' },
    ]);
    mocks.getCommunes.mockResolvedValue(WARDS);
    const onValue = vi.fn();
    function Host() {
      const [v, setV] = useState<GeoValue>(EMPTY_GEO);
      return <GeoPicker value={v} onChange={(n) => (setV(n), onValue(n))} />;
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Host />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mocks.getProvinces).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /^Tỉnh\/Thành phố/ }));
    const list = await screen.findByRole('listbox', { name: 'Tỉnh/Thành phố' });
    expect(within(list).getAllByRole('option')).toHaveLength(1);
    fireEvent.click(within(list).getByRole('option', { name: 'Hồ Chí Minh (gồm Bà Rịa-Vũng Tàu, Bình Dương)' }));
    expect(onValue).toHaveBeenLastCalledWith({ province: 'Hồ Chí Minh', provinceCode: '84_VN129', ward: '', wardCode: '' });
    expect(screen.getByRole('button', { name: /^Tỉnh\/Thành phố/ })).toHaveAccessibleName('Tỉnh/Thành phố: Hồ Chí Minh');
    fireEvent.click(screen.getByRole('button', { name: /^Tỉnh\/Thành phố/ }));
    const again = await screen.findByRole('listbox', { name: 'Tỉnh/Thành phố' });
    expect(within(again).getAllByRole('option', { selected: true }).map((o) => o.textContent)).toEqual(['Hồ Chí Minh (gồm Bà Rịa-Vũng Tàu, Bình Dương)']);
  });

  it('tên tỉnh đã lưu khác tên dòng đã gộp: ô vẫn hiện tên đã lưu như web, dòng cùng mã được đánh dấu', async () => {
    mocks.getProvinces.mockResolvedValue([
      { code: '84_VN129', name: 'Bà Rịa-Vũng Tàu' },
      { code: '84_VN129', name: 'Bình Dương' },
      { code: '84_VN129', name: 'Hồ Chí Minh' },
    ]);
    mocks.getCommunes.mockResolvedValue(WARDS);
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <GeoPicker value={{ province: 'Thành phố Hồ Chí Minh', provinceCode: '84_VN129', ward: '', wardCode: '' }} onChange={onChange} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mocks.getProvinces).toHaveBeenCalled());
    const trigger = await screen.findByRole('button', { name: 'Tỉnh/Thành phố: Thành phố Hồ Chí Minh' });
    fireEvent.click(trigger);
    const list = await screen.findByRole('listbox', { name: 'Tỉnh/Thành phố' });
    expect(within(list).queryAllByRole('option', { selected: true })).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('chưa chọn tỉnh: ô Phường/Xã bị khoá', () => {
    mocks.getProvinces.mockResolvedValue([]);
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <GeoPicker value={EMPTY_GEO} onChange={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: /^Phường\/Xã/ })).toBeDisabled();
  });
});

describe('GeoPicker: "Thử lại" khi tải tỉnh/phường lỗi (kiểm hồi quy, W88A không đổi nguồn)', () => {
  it('chạm đúp cùng một khung hình vào mỗi nút Thử lại chỉ gọi lại API một lần (query-core gộp refetch của truy vấn chưa có dữ liệu)', async () => {
    let provincesReady: (v: unknown) => void = () => undefined;
    let communesReady: (v: unknown) => void = () => undefined;
    mocks.getProvinces.mockReset().mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(new Promise((r) => (provincesReady = r)));
    mocks.getCommunes.mockReset().mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(new Promise((r) => (communesReady = r)));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness onValue={vi.fn()} />
      </QueryClientProvider>,
    );
    const [provincesRetry, communesRetry] = await screen.findAllByRole('button', { name: /Thử lại/ });
    await act(async () => {
      fireEvent.click(provincesRetry!);
      fireEvent.click(provincesRetry!);
    });
    await act(async () => {
      fireEvent.click(communesRetry!);
      fireEvent.click(communesRetry!);
    });
    expect(mocks.getProvinces).toHaveBeenCalledTimes(2);
    expect(mocks.getCommunes).toHaveBeenCalledTimes(2);
    // Phản hồi của cú chạm: dòng lỗi nhường chỗ cho "Đang tải…" trong lúc chờ (api-feedback-guard.spec.ts dựa vào điều này).
    await waitFor(() => {
      expect(screen.queryAllByRole('button', { name: /Thử lại/ })).toHaveLength(0);
      expect(screen.getAllByText('Đang tải…')).not.toHaveLength(0);
    });
    await act(async () => {
      provincesReady([{ code: 'p1', name: 'Hà Nội' }]);
      communesReady(WARDS);
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Thử lại/ })).toBeNull());
  });
});

describe('GeoPicker: provinceLocked (khách sửa đơn trong tỉnh của đơn, tubu-w39-03)', () => {
  it('không vẽ ô Tỉnh, không tải danh sách tỉnh; chọn Phường/Xã của tỉnh đơn và giữ mã tỉnh', async () => {
    mocks.getProvinces.mockReset();
    mocks.getCommunes.mockResolvedValue(WARDS);
    const onChange = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <GeoPicker provinceLocked value={{ province: 'Hà Nội', provinceCode: 'p1', ward: '', wardCode: '' }} onChange={onChange} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mocks.getCommunes).toHaveBeenCalledWith('p1'));
    expect(screen.queryByRole('button', { name: /^Tỉnh\/Thành phố/ })).toBeNull();
    expect(mocks.getProvinces).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Phường\/Xã/ }));
    const list = await screen.findByRole('listbox', { name: 'Phường/Xã' });
    fireEvent.click(within(list).getByRole('option', { name: 'Phường Đống Đa' }));
    expect(onChange).toHaveBeenCalledWith({ province: 'Hà Nội', provinceCode: 'p1', ward: 'Phường Đống Đa', wardCode: 'w2' });
  });
});
