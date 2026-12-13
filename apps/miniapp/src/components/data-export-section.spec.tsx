import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DATA_EXPORT_COPY } from '@tubutree/app-core/data-export-copy';

const mocks = vi.hoisted(() => ({ enabled: true, get: vi.fn(), copyText: vi.fn() }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => ({ dataExportEnabled: mocks.enabled, isLoaded: true }) }));
vi.mock('../services/api', () => ({ api: { get: mocks.get } }));
vi.mock('../utils/clipboard', () => ({ copyText: mocks.copyText }));

import { DataExportSection } from './data-export-section';

beforeEach(() => {
  mocks.enabled = true;
  mocks.get.mockReset();
  mocks.copyText.mockReset();
});

describe('Tải dữ liệu của tôi (Mini)', () => {
  it('cờ tắt: không vẽ gì', () => {
    mocks.enabled = false;
    const { container } = render(<DataExportSection />);
    expect(container.querySelector('[data-data-export]')).toBeNull();
  });

  it('cờ bật: gọi API, sao chép JSON, báo đã sao chép', async () => {
    mocks.get.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mocks.copyText.mockResolvedValue(true);
    render(<DataExportSection />);
    fireEvent.click(screen.getByRole('button', { name: DATA_EXPORT_COPY.button }));
    await waitFor(() => expect(screen.getByText(DATA_EXPORT_COPY.doneCopied)).toBeTruthy());
    expect(mocks.get).toHaveBeenCalledWith('/me/data-export');
    expect(mocks.copyText.mock.calls[0]![0]).toContain('"id": "u1"');
  });

  it('clipboard từ chối: báo chưa sao chép được', async () => {
    mocks.get.mockResolvedValue({ data: {} });
    mocks.copyText.mockResolvedValue(false);
    render(<DataExportSection />);
    fireEvent.click(screen.getByRole('button', { name: DATA_EXPORT_COPY.button }));
    await waitFor(() => expect(screen.getByText(DATA_EXPORT_COPY.copyFailed)).toBeTruthy());
  });

  it('Q-T28: chép lỗi thì giữ dữ liệu; bấm "Sao chép lại" chép lần nữa mà KHÔNG gọi API lại (tránh 429)', async () => {
    mocks.get.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mocks.copyText.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<DataExportSection />);
    fireEvent.click(screen.getByRole('button', { name: DATA_EXPORT_COPY.button }));
    await waitFor(() => expect(screen.getByText(DATA_EXPORT_COPY.copyFailed)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: DATA_EXPORT_COPY.copyAgain }));
    await waitFor(() => expect(screen.getByText(DATA_EXPORT_COPY.doneCopied)).toBeTruthy());
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.copyText).toHaveBeenCalledTimes(2);
    expect(mocks.copyText.mock.calls[1]![0]).toBe(mocks.copyText.mock.calls[0]![0]);
    expect(screen.getByRole('button', { name: DATA_EXPORT_COPY.button })).toBeTruthy();
  });

  it('Q-T28: chép lại vẫn lỗi thì vẫn giữ dữ liệu và nút "Sao chép lại"', async () => {
    mocks.get.mockResolvedValue({ data: {} });
    mocks.copyText.mockResolvedValue(false);
    render(<DataExportSection />);
    fireEvent.click(screen.getByRole('button', { name: DATA_EXPORT_COPY.button }));
    await waitFor(() => expect(screen.getByText(DATA_EXPORT_COPY.copyFailed)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: DATA_EXPORT_COPY.copyAgain }));
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: DATA_EXPORT_COPY.copyAgain })).toBeTruthy();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it('429: báo đã tải trong 24 giờ', async () => {
    mocks.get.mockRejectedValue({ response: { status: 429 } });
    render(<DataExportSection />);
    fireEvent.click(screen.getByRole('button', { name: DATA_EXPORT_COPY.button }));
    await waitFor(() => expect(screen.getByText(DATA_EXPORT_COPY.tooSoon)).toBeTruthy());
    expect(mocks.copyText).not.toHaveBeenCalled();
  });
});
