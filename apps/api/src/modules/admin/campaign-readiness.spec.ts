import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CAMPAIGN_1212_COUPONS, TET_COMBO_END, TET_COMBOS } from '../bundles/campaign-1212-tet';
import { DEFAULT_CLAUDE_ADVISOR_MODEL } from '../ai-advisor/llm.client';
import { aiReadiness, comboReadiness, couponReadiness, presetStatus } from './campaign-readiness';
import { CampaignReadinessController } from './campaign-readiness.controller';
import { CampaignReadinessService } from './campaign-readiness.service';

const NOW = new Date('2026-12-02T10:00:00+07:00');
const d = (iso: string) => new Date(iso);

describe('presetStatus', () => {
  const base = {
    isActive: true,
    startAt: d('2026-12-01T00:00:00Z'),
    endAt: d('2026-12-31T00:00:00Z'),
  };
  it('chưa tạo → missing', () => expect(presetStatus(undefined, NOW)).toBe('missing'));
  it('tắt, còn hạn → inactive', () =>
    expect(presetStatus({ ...base, isActive: false }, NOW)).toBe('inactive'));
  it('bật, trong giờ chạy → active', () => expect(presetStatus(base, NOW)).toBe('active'));
  it('bật nhưng chưa tới giờ bắt đầu → scheduled', () =>
    expect(presetStatus({ ...base, startAt: d('2026-12-10T00:00:00Z') }, NOW)).toBe('scheduled'));
  it('tắt và chưa tới giờ bắt đầu vẫn là inactive', () =>
    expect(
      presetStatus({ ...base, isActive: false, startAt: d('2026-12-10T00:00:00Z') }, NOW),
    ).toBe('inactive'));
  it('qua giờ kết thúc → expired, dù bật hay tắt', () => {
    expect(presetStatus({ ...base, endAt: d('2026-12-02T02:00:00Z') }, NOW)).toBe('expired');
    expect(presetStatus({ ...base, isActive: false, endAt: d('2026-12-01T00:00:00Z') }, NOW)).toBe(
      'expired',
    );
  });
});

describe('couponReadiness / comboReadiness (bộ W88-01)', () => {
  it('chưa có dòng nào trong DB: cả hai mã missing, giữ khung giờ theo mẫu, chưa có số lượt dùng', () => {
    const out = couponReadiness(CAMPAIGN_1212_COUPONS, [], NOW);
    expect(out.map((c) => [c.code, c.status])).toEqual([
      ['TUBU1212', 'missing'],
      ['XANH1212', 'missing'],
    ]);
    expect(out[0]).toMatchObject({
      startAt: CAMPAIGN_1212_COUPONS[0]!.startAt.toISOString(),
      endAt: CAMPAIGN_1212_COUPONS[0]!.endAt.toISOString(),
      usedCount: null,
      usageLimit: null,
    });
  });

  it('mã đã tạo: lấy trạng thái, khung giờ và lượt dùng theo DB, không theo mẫu', () => {
    const out = couponReadiness(
      CAMPAIGN_1212_COUPONS,
      [
        {
          code: 'TUBU1212',
          isActive: true,
          startAt: d('2026-12-01T00:00:00Z'),
          endAt: d('2026-12-20T00:00:00Z'),
          usedCount: 7,
          usageLimit: 300,
        },
      ],
      NOW,
    );
    expect(out[0]).toMatchObject({
      code: 'TUBU1212',
      status: 'active',
      endAt: '2026-12-20T00:00:00.000Z',
      usedCount: 7,
      usageLimit: 300,
    });
    expect(out[1]!.status).toBe('missing');
  });

  it('mã hết hạn: expired dù còn bật', () => {
    const out = couponReadiness(
      CAMPAIGN_1212_COUPONS,
      [
        {
          code: 'XANH1212',
          isActive: true,
          startAt: d('2026-11-01T00:00:00Z'),
          endAt: d('2026-11-30T00:00:00Z'),
          usedCount: 12,
          usageLimit: 500,
        },
      ],
      NOW,
    );
    expect(out[1]!.status).toBe('expired');
  });

  it('combo Tết: tắt / bật / chưa tạo theo đúng tên; mức giảm lấy từ mẫu', () => {
    const win = { startAt: d('2026-12-01T00:00:00Z'), endAt: d('2027-02-05T16:45:00Z') };
    const out = comboReadiness(
      TET_COMBOS,
      [
        { title: 'Combo Tết An Khang', isActive: false, ...win },
        { title: 'Combo Tết Sum Vầy', isActive: true, ...win },
      ],
      NOW,
    );
    expect(out.map((c) => [c.title, c.pct, c.status])).toEqual([
      ['Combo Tết An Khang', 10, 'inactive'],
      ['Combo Tết Sum Vầy', 5, 'active'],
      ['Combo Tết Đủ Đầy', 10, 'missing'],
    ]);
    expect(out[2]).toMatchObject({ startAt: null, endAt: TET_COMBO_END.toISOString() });
  });

  it('combo chưa từng tạo: sau Tết vẫn mang ngày hết hạn theo mẫu, để màn Báo cáo biết đợt đã qua', () => {
    const out = comboReadiness(TET_COMBOS, [], d('2027-03-01T00:00:00Z'));
    expect(out).toHaveLength(TET_COMBOS.length);
    for (const c of out) {
      expect(c.status).toBe('missing');
      expect(c.endAt).toBe('2027-02-05T16:45:00.000Z');
    }
  });

  it('hai combo trùng tên: lấy dòng đang chạy được nhất', () => {
    const win = { startAt: d('2026-12-01T00:00:00Z'), endAt: d('2027-02-05T16:45:00Z') };
    const out = comboReadiness(
      TET_COMBOS,
      [
        { title: 'Combo Tết An Khang', isActive: false, ...win },
        { title: 'Combo Tết An Khang', isActive: true, ...win },
      ],
      NOW,
    );
    expect(out[0]!.status).toBe('active');
  });
});

describe('aiReadiness', () => {
  const env = (o: Record<string, string>) => (k: string) => o[k];

  it('để trống provider, có ANTHROPIC_API_KEY: tự chọn claude, model mặc định Sonnet 5.5, có khoá', () => {
    expect(aiReadiness(env({ ANTHROPIC_API_KEY: 'sk-ant-x' }))).toEqual({
      enabled: true,
      selectedProvider: null,
      providerInUse: 'claude',
      providerOrder: ['claude'],
      model: DEFAULT_CLAUDE_ADVISOR_MODEL,
      keyConfigured: true,
      gatewayInUse: false,
      available: true,
    });
    expect(DEFAULT_CLAUDE_ADVISOR_MODEL).toBe('claude-sonnet-5-5');
  });

  it('AI_ADVISOR_CLAUDE_MODEL đổi tên model; khoảng trắng thừa bị bỏ', () => {
    expect(
      aiReadiness(env({ ANTHROPIC_API_KEY: 'k', AI_ADVISOR_CLAUDE_MODEL: ' claude-haiku-5-5 ' }))
        .model,
    ).toBe('claude-haiku-5-5');
  });

  it('không có khoá nào: không provider, model null, keyConfigured false, available false', () => {
    expect(aiReadiness(env({}))).toMatchObject({
      providerInUse: null,
      providerOrder: [],
      model: null,
      keyConfigured: false,
      gatewayInUse: false,
      available: false,
      enabled: true,
    });
  });

  it('chọn cứng gemini: chỉ gemini, không rơi sang claude dù có khoá Claude; model theo GEMINI_MODEL', () => {
    const out = aiReadiness(
      env({
        AI_ADVISOR_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'g',
        GEMINI_MODEL: 'gemini-3.5-flash',
        ANTHROPIC_API_KEY: 'sk-ant-x',
      }),
    );
    expect(out).toMatchObject({
      selectedProvider: 'gemini',
      providerInUse: 'gemini',
      providerOrder: ['gemini'],
      model: 'gemini-3.5-flash',
      keyConfigured: true,
      gatewayInUse: false,
    });
  });

  it('chọn cứng claude nhưng thiếu khoá: không provider, nói rõ thiếu khoá của provider đã chọn dù gemini có khoá', () => {
    const out = aiReadiness(env({ AI_ADVISOR_PROVIDER: 'claude', GEMINI_API_KEY: 'g' }));
    expect(out).toMatchObject({
      selectedProvider: 'claude',
      providerInUse: null,
      keyConfigured: false,
      available: false,
    });
  });

  it('antigravity: chỉ dùng khi chọn rõ và đủ URL + khoá; khoá gateway còn sót không tự được chọn', () => {
    const gateway = {
      ANTIGRAVITY_GATEWAY_URL: 'https://gw.example',
      ANTIGRAVITY_GATEWAY_KEY: 'gw-secret',
      ANTIGRAVITY_MODEL: 'gemini-3.8-flash-high',
    };
    expect(aiReadiness(env({ AI_ADVISOR_PROVIDER: 'antigravity', ...gateway }))).toMatchObject({
      selectedProvider: 'antigravity',
      providerInUse: 'antigravity',
      model: 'gemini-3.8-flash-high',
      keyConfigured: true,
      gatewayInUse: true,
    });
    expect(
      aiReadiness(
        env({ AI_ADVISOR_PROVIDER: 'antigravity', ANTIGRAVITY_GATEWAY_URL: 'https://gw.example' }),
      ),
    ).toMatchObject({ providerInUse: null, keyConfigured: false, gatewayInUse: false });
    const { ANTIGRAVITY_MODEL: _unset, ...noModel } = gateway;
    expect(aiReadiness(env({ AI_ADVISOR_PROVIDER: 'antigravity', ...noModel })).model).toBe('gemini-3.8-flash-high');
    const idle = aiReadiness(env({ ...gateway, ANTHROPIC_API_KEY: 'k' }));
    expect(idle).toMatchObject({ providerInUse: 'claude', gatewayInUse: false });
  });

  it('AI_ADVISOR_ENABLED=off: enabled false và available false dù đủ khoá', () => {
    expect(aiReadiness(env({ ANTHROPIC_API_KEY: 'k', AI_ADVISOR_ENABLED: 'off' }))).toMatchObject({
      enabled: false,
      available: false,
      providerInUse: 'claude',
    });
  });

  it('giá trị AI_ADVISOR_PROVIDER lạ: coi như để trống', () => {
    expect(aiReadiness(env({ AI_ADVISOR_PROVIDER: 'gpt', ANTHROPIC_API_KEY: 'k' }))).toMatchObject({
      selectedProvider: null,
      providerInUse: 'claude',
    });
  });

  it('không bao giờ để lộ giá trị khoá trong kết quả', () => {
    const secrets = {
      ANTHROPIC_API_KEY: 'sk-ant-SECRET-1',
      GEMINI_API_KEY: 'gem-SECRET-2',
      DEEPSEEK_API_KEY: 'ds-SECRET-3',
      ANTIGRAVITY_GATEWAY_KEY: 'gw-SECRET-4',
      ANTIGRAVITY_GATEWAY_URL: 'https://gw-SECRET-5.example',
    };
    for (const provider of ['', 'claude', 'gemini', 'deepseek', 'antigravity']) {
      const json = JSON.stringify(aiReadiness(env({ ...secrets, AI_ADVISOR_PROVIDER: provider })));
      expect(json).not.toMatch(/SECRET/);
    }
  });
});

describe('CampaignReadinessService.overview', () => {
  const win = { startAt: d('2026-12-01T00:00:00Z'), endAt: d('2027-02-05T16:45:00Z') };
  const variation = (o: {
    sku: string;
    retailPrice: number;
    salePrice?: number | null;
    isActive?: boolean;
    productActive?: boolean;
    approval?: string;
  }) => ({
    sku: o.sku,
    pancakeId: null,
    retailPrice: o.retailPrice,
    salePrice: o.salePrice ?? null,
    isActive: o.isActive ?? true,
    product: {
      name: `SP ${o.sku}`,
      slug: `sp-${o.sku}`,
      isActive: o.productActive ?? true,
      approvalStatus: o.approval ?? 'APPROVED',
    },
  });

  function build(env: Record<string, string>) {
    const prisma = {
      coupon: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            {
              code: 'TUBU1212',
              isActive: false,
              startAt: d('2026-12-09T17:00:00Z'),
              endAt: d('2026-12-12T16:59:59Z'),
              usedCount: 0,
              usageLimit: 300,
            },
          ]),
      },
      bundle: {
        findMany: jest.fn().mockResolvedValue([
          { title: 'Combo Tết An Khang', isActive: false, ...win },
          { title: 'Combo Tết Sum Vầy', isActive: true, ...win },
        ]),
      },
      variation: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            variation({ sku: 'OK', retailPrice: 120_000 }),
            variation({ sku: 'ZERO', retailPrice: 0 }),
            variation({ sku: 'LOW', retailPrice: 880 }),
            variation({ sku: 'HIDDEN-LOW', retailPrice: 500, isActive: false }),
            variation({ sku: 'BAD-DISCOUNT', retailPrice: 100_000, salePrice: 100_000 }),
            variation({ sku: 'DRAFT-LOW', retailPrice: 700, productActive: false }),
          ]),
      },
      product: { count: jest.fn().mockResolvedValue(3) },
    };
    const config = { get: jest.fn((k: string) => env[k]) };
    return { prisma, svc: new CampaignReadinessService(prisma as never, config as never) };
  }

  it('gộp bộ 12.12, combo Tết, số giá lỗi (qua priceHygieneReport) và AI', async () => {
    const { svc } = build({ ANTHROPIC_API_KEY: 'sk-ant-SECRET', AI_ADVISOR_PROVIDER: 'claude' });
    const out = await svc.overview(NOW);

    expect(out.generatedAt).toBe(NOW.toISOString());
    expect(out.coupons.map((c) => [c.code, c.status])).toEqual([
      ['TUBU1212', 'inactive'],
      ['XANH1212', 'missing'],
    ]);
    expect(out.combos.map((c) => [c.title, c.status])).toEqual([
      ['Combo Tết An Khang', 'inactive'],
      ['Combo Tết Sum Vầy', 'active'],
      ['Combo Tết Đủ Đầy', 'missing'],
    ]);
    expect(out.priceAnomalies).toEqual({
      thresholdVnd: PRICE_ANOMALY_MAX_VND,
      scanned: 6,
      flagged: 5,
      lowPrice: 4,
      invalidDiscount: 1,
      // ZERO, LOW và BAD-DISCOUNT: phân loại đang bán ở sản phẩm công khai. HIDDEN-LOW (phân loại ẩn) và DRAFT-LOW (sản phẩm ẩn) khách không thấy.
      customerFacing: 3,
      publicProductsLowBasePrice: 3,
    });
    expect(out.ai).toMatchObject({
      providerInUse: 'claude',
      model: 'claude-sonnet-5-5',
      keyConfigured: true,
      gatewayInUse: false,
      available: true,
    });
    expect(JSON.stringify(out)).not.toContain('SECRET');
    // Không có danh sách dòng lỗi trong phản hồi: danh sách ở "Kiểm tra catalog".
    expect(Object.keys(out.priceAnomalies)).not.toContain('findings');
  });

  it('tìm mã theo code và combo theo đúng tên mẫu; đếm sản phẩm giá dự phòng thấp chỉ trong sản phẩm công khai', async () => {
    const { prisma, svc } = build({});
    await svc.overview(NOW);
    expect(prisma.coupon.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { code: { in: ['TUBU1212', 'XANH1212'] } } }),
    );
    expect(prisma.bundle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { title: { in: ['Combo Tết An Khang', 'Combo Tết Sum Vầy', 'Combo Tết Đủ Đầy'] } },
      }),
    );
    expect(prisma.product.count).toHaveBeenCalledWith({
      where: {
        isActive: true,
        approvalStatus: 'APPROVED',
        basePrice: { lte: PRICE_ANOMALY_MAX_VND },
      },
    });
  });

  it('AI chưa cấu hình: trả provider null thay vì ném lỗi', async () => {
    const { svc } = build({});
    const out = await svc.overview(NOW);
    expect(out.ai).toMatchObject({
      providerInUse: null,
      model: null,
      keyConfigured: false,
      available: false,
    });
  });
});

describe('CampaignReadinessController', () => {
  it('đường dẫn GET admin/campaign-readiness', () => {
    expect(Reflect.getMetadata('path', CampaignReadinessController)).toBe(
      'admin/campaign-readiness',
    );
    expect(Reflect.getMetadata('method', CampaignReadinessController.prototype.overview)).toBe(0);
  });

  it('@Roles ADMIN ở lớp, không mở thêm cho nhóm nhân viên nào', () => {
    expect(Reflect.getMetadata(ROLES_KEY, CampaignReadinessController)).toEqual(['ADMIN']);
    expect(
      Reflect.getMetadata(ROLES_KEY, CampaignReadinessController.prototype.overview),
    ).toBeUndefined();
  });

  it('RolesGuard thật: ADMIN qua; khách, CTV, đại lý, nhân viên mọi nhóm bị chặn', () => {
    const guard = new RolesGuard(new Reflector());
    const ctx = (user: object) =>
      ({
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
        getHandler: () => CampaignReadinessController.prototype.overview,
        getClass: () => CampaignReadinessController,
      }) as unknown as ExecutionContext;
    expect(guard.canActivate(ctx({ role: 'ADMIN' }))).toBe(true);
    for (const user of [
      { role: 'CUSTOMER' },
      { role: 'AFFILIATE' },
      { role: 'DEALER' },
      { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'KE_TOAN', 'MARKETING'] },
    ]) {
      expect(() => guard.canActivate(ctx(user))).toThrow(ForbiddenException);
    }
  });

  it('trả đúng kết quả của service', async () => {
    const dto = { generatedAt: 'x' };
    const svc = { overview: jest.fn().mockResolvedValue(dto) };
    await expect(new CampaignReadinessController(svc as never).overview()).resolves.toBe(dto);
  });
});
