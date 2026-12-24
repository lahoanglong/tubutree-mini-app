import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const MODULES = join(__dirname, '../..');
const read = (rel: string) => readFileSync(join(MODULES, rel), 'utf8');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (name.endsWith('.ts') && !/\.(spec|race-spec|e2e-spec)\.ts$/.test(name) && !name.includes('.race')) out.push(p);
  }
  return out;
}

/** Cột của Order mà bản sao MSS đọc: trạng thái, thanh toán, địa chỉ giao, mã đơn Pancake, tiền. */
const MIRRORED = /\b(status|paymentStatus|paymentMethod|pancakeOrderId|shippingAddress|total|subtotal|discount|shippingFee|type)\b\s*[:,}]/;

/** File có câu `order.update/updateMany/upsert` mà khối `data:` ghi một cột được phản chiếu. */
function writersOfMirroredColumns(): Map<string, number[]> {
  const found = new Map<string, number[]>();
  for (const file of sources(MODULES)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/\border\.(update|updateMany|upsert)\(/.test(line)) return;
      let j = i;
      while (j < Math.min(i + 25, lines.length) && !/\bdata:/.test(lines[j]!)) j++;
      if (j >= Math.min(i + 25, lines.length)) return;
      let depth = 0;
      let started = false;
      const block: string[] = [];
      for (let k = j; k < Math.min(j + 14, lines.length); k++) {
        block.push(lines[k]!);
        depth += (lines[k]!.match(/\{/g) ?? []).length - (lines[k]!.match(/\}/g) ?? []).length;
        if (lines[k]!.includes('{')) started = true;
        if (started && depth <= 0) break;
      }
      if (MIRRORED.test(block.join(' ').split('data:')[1] ?? '')) found.set(relative(MODULES, file), [...(found.get(relative(MODULES, file)) ?? []), i + 1]);
    });
  }
  return found;
}

/** Chỗ ghi cột được phản chiếu mà KHÔNG gọi touchOrderMirror, kèm lý do. Thêm chỗ ghi mới thì phải móc touch hoặc thêm vào đây và giải thích. */
const EXEMPT: Record<string, string> = {
  'integrations/gomdon/gomdon-order.service.ts': 'khoá `status` nằm trong shippingHistory (lịch sử vận đơn), không phải trạng thái đơn',
  'orders/order-reversal.service.ts': 'PAID→REFUNDED chạy trong transaction của setStatus / duyệt trả / khách huỷ; cả ba touch sau commit',
  'orders/customer-refunds.service.ts': 'GAP đã biết: settleHeldReturn lật PAID→REFUNDED trong transaction kế toán, chưa có touch; bản sao MSS cũ tới lần đổi sau',
};

describe('phản chiếu đơn sang MSS: mọi chỗ ghi đơn đều có touch, và touch nằm ngoài transaction', () => {
  it('mỗi file ghi cột được phản chiếu gọi touchOrderMirror hoặc có lý do miễn', () => {
    const missing: string[] = [];
    for (const [file, at] of writersOfMirroredColumns()) {
      const calls = read(file).includes('touchOrderMirror(');
      if (!calls && !EXEMPT[file]) missing.push(`${file}:${at.join(',')}`);
    }
    expect(missing).toEqual([]);
  });

  it('mọi file tạo đơn (order.create) gọi touchOrderMirror hoặc có lý do miễn', () => {
    const CREATE_EXEMPT: Record<string, string> = {
      'subscriptions/subscription-boxes.service.ts': 'đơn hộp định kỳ đi qua SubscriptionsService.afterOrderPlaced, nơi touch',
    };
    const missing = sources(MODULES)
      .filter((f) => /\border\.create\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(MODULES, f))
      .filter((f) => !read(f).includes('touchOrderMirror(') && !CREATE_EXEMPT[f]);
    expect(missing).toEqual([]);
    expect(read('subscriptions/subscriptions.service.ts')).toMatch(/async afterOrderPlaced\([^)]*\)[^{]*\{\s*await touchOrderMirror\(order\.id\)/);
    expect(read('subscriptions/subscription-boxes.service.ts')).toContain('this.subs.afterOrderPlaced(');
  });

  it('markPaid: touch ngay sau commit tiền, trước các bước có thể ném', () => {
    const src = read('orders/order-status.service.ts');
    const underpaid = src.indexOf('await clearPancakeAttention(this.prisma, order.id, ATTENTION_UNDERPAID)');
    const committed = src.lastIndexOf('if (!won) continue;', underpaid);
    expect(committed).toBeGreaterThan(0);
    expect(src.slice(committed, underpaid).match(/\bawait ([\w.?]+)\(/)?.[1]).toBe('touchOrderMirror');
  });

  it('danh sách miễn không còn mục thừa (file đã móc touch hoặc không còn ghi cột đó)', () => {
    const writers = writersOfMirroredColumns();
    for (const file of Object.keys(EXEMPT)) {
      expect(writers.has(file)).toBe(true);
      expect(read(file)).not.toContain('touchOrderMirror(');
    }
  });

  it('các chỗ phải móc theo yêu cầu đều có touch', () => {
    for (const file of [
      'checkout/checkout.service.ts',
      'orders/order-status.service.ts',
      'orders/orders.service.ts',
      'integrations/payment/zalopay.service.ts',
      'dealer/dealer.service.ts',
      'orders/order-cod-switch.service.ts',
      'orders/order-returns.service.ts',
      'orders/order-customer-edit.service.ts',
      'integrations/pancake/pancake-order.service.ts',
      'integrations/pancake/pancake-sync-hooks.ts',
      'affiliate/affiliate.service.ts',
      'subscriptions/subscriptions.service.ts',
    ]) {
      expect(read(file)).toContain('touchOrderMirror(');
    }
  });

  it('không dòng touchOrderMirror nào dùng tx (luôn sau commit)', () => {
    for (const file of sources(MODULES)) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (line.includes('touchOrderMirror(') && !line.includes('export ')) expect(line).not.toMatch(/\btx\b/);
      }
    }
  });

  it('checkout: touch nằm sau khối transaction đặt đơn, trước vòng đẩy Pancake', () => {
    const src = read('checkout/checkout.service.ts');
    const at = src.indexOf('await touchOrderMirror(o.id)');
    expect(at).toBeGreaterThan(src.indexOf('ORDER_PLACE_TRANSACTION_OPTIONS'));
    expect(at).toBeLessThan(src.indexOf('Đẩy Pancake + thông báo (ngoài transaction chính)'));
  });

  it('pancake: touch sau khi lưu pancakeOrderId (saveCreated) để bản sao có số đơn Pancake', () => {
    const src = read('integrations/pancake/pancake-order.service.ts');
    const fn = src.slice(src.indexOf('private async saveCreated('));
    expect(fn.slice(0, 1600)).toContain('touchOrderMirror(order.id)');
  });
});
