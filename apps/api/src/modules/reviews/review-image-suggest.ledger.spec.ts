import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileDailyCounter, readLedgerUsed } from './review-image-suggest.ledger';

const DAY = '2026-12-07';
const NOW = () => new Date(`${DAY}T10:00:00.000Z`);
let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ledger-'));
  path = join(dir, 'ledger.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('readLedgerUsed: tệp đếm không đáng tin thì dừng, không coi như 0', () => {
  it('chưa có tệp: bắt đầu từ 0', () => {
    expect(readLedgerUsed(path, DAY)).toBe(0);
  });

  it.each([
    ['JSON hỏng', '{"day":'],
    ['không phải object (số)', '5'],
    ['null', 'null'],
    ['mảng', '[1,2]'],
    ['used là chuỗi', `{"day":"${DAY}","used":"5"}`],
    ['used là null', `{"day":"${DAY}","used":null}`],
    ['used thiếu', `{"day":"${DAY}"}`],
    ['used âm', `{"day":"${DAY}","used":-1}`],
    ['used không nguyên', `{"day":"${DAY}","used":1.5}`],
    ['used vô hạn (1e999)', `{"day":"${DAY}","used":1e999}`],
    ['used là mảng', `{"day":"${DAY}","used":[3]}`],
    ['ngày cũ nhưng used hỏng vẫn là hỏng', `{"day":"2020-01-01","used":"x"}`],
  ])('%s => ledger_corrupt', (_n, text) => {
    writeFileSync(path, text);
    expect(() => readLedgerUsed(path, DAY)).toThrow('ledger_corrupt');
  });

  it('hợp lệ: hôm nay trả used, ngày khác trả 0', () => {
    writeFileSync(path, JSON.stringify({ day: DAY, used: 7 }));
    expect(readLedgerUsed(path, DAY)).toBe(7);
    expect(readLedgerUsed(path, '2026-12-08')).toBe(0);
  });

  it('lỗi đọc không phải ENOENT (đường dẫn là thư mục) => ledger_unreadable, không coi như tệp mới', () => {
    expect(() => readLedgerUsed(dir, DAY)).toThrow('ledger_unreadable');
  });
});

describe('fileDailyCounter', () => {
  it('đếm tới trần rồi từ chối; ngày mới đếm lại từ 0', () => {
    const c = fileDailyCounter(path, 3, NOW);
    expect([c.tryTake(), c.tryTake(), c.tryTake(), c.tryTake()]).toEqual([true, true, true, false]);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ day: DAY, used: 3 });
    const tomorrow = fileDailyCounter(path, 3, () => new Date('2026-12-08T10:00:00.000Z'));
    expect(tomorrow.tryTake()).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ day: '2026-12-08', used: 1 });
  });

  it('tệp hỏng: ném ledger_corrupt và KHÔNG ghi đè (trần ngày không bị mở lại)', () => {
    writeFileSync(path, `{"day":"${DAY}","used":"199"}`);
    expect(() => fileDailyCounter(path, 200, NOW).tryTake()).toThrow('ledger_corrupt');
    expect(readFileSync(path, 'utf8')).toBe(`{"day":"${DAY}","used":"199"}`);
  });

  it('khoá wx: gỡ sau khi ghi xong và cả khi tệp hỏng làm ném lỗi', () => {
    const c = fileDailyCounter(path, 5, NOW);
    c.tryTake();
    expect(existsSync(`${path}.lock`)).toBe(false);
    writeFileSync(path, 'rác');
    expect(() => c.tryTake()).toThrow('ledger_corrupt');
    expect(existsSync(`${path}.lock`)).toBe(false);
  });

  it('có tiến trình khác đang giữ khoá (còn mới): chờ rồi ném ledger_locked, không đọc-ghi tệp, không gỡ khoá của người khác', () => {
    writeFileSync(`${path}.lock`, '');
    writeFileSync(path, JSON.stringify({ day: DAY, used: 1 }));
    expect(() => fileDailyCounter(path, 5, NOW).tryTake()).toThrow('ledger_locked');
    expect(existsSync(`${path}.lock`)).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ day: DAY, used: 1 });
  });

  it('khoá cũ quá 30 giây (tiến trình chết) bị gỡ và việc đếm tiếp tục', () => {
    writeFileSync(`${path}.lock`, '');
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${path}.lock`, old, old);
    expect(fileDailyCounter(path, 5, NOW).tryTake()).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ day: DAY, used: 1 });
    expect(existsSync(`${path}.lock`)).toBe(false);
  });
});
