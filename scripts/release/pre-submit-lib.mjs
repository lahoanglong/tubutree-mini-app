#!/usr/bin/env node
// Các phép kiểm có số của scripts/release/pre-submit-check.sh (trước khi gửi duyệt Zalo, tubu-w36-02). Mỗi lệnh in một dòng kết quả, thoát 0 khi đạt, 1 khi không.
//   node scripts/release/pre-submit-lib.mjs entry <apps/miniapp/www> <scripts/release/mini-entry-baseline.json>
//       entry (script module trong index.html) đúng bằng entryBytes của baseline; UPDATE_MINI_ENTRY_BASELINE=1 thì ghi số mới vào baseline.
//       Tổng www theo bánh cóc mốc 2.420.000 B (miniTotalVerdict): trên mốc chỉ được giảm, đã dưới mốc thì không vượt lại; ghi baseline cũng bị chặn.
//   node scripts/release/pre-submit-lib.mjs zalo <kết quả check-submission --json> <số mục chờ>
//       số mục ĐẠT = tổng số mục = số chờ (EXPECTED_ZALO_CHECKS): thêm hay bớt mục kiểm phải sửa số chờ có chủ đích.
//   node scripts/release/pre-submit-lib.mjs go-live <bản in của go-live:check --phase=pre-deploy>
//       0 FAIL, và không có cảnh báo db.bank_account (số tài khoản mẫu cũ) trừ khi PRE_SUBMIT_BANK_ACCEPT_LAST4 trùng đuôi số trong cảnh báo:
//       PO chốt 24/11 cho PROD dùng tạm tài khoản đuôi 6774 tới khi có tài khoản công ty, nên lần chạy theo chốt đó đặt biến này và báo cáo ghi rõ.
//   node scripts/release/pre-submit-lib.mjs typecheck <log turbo> <số task chờ>
//       dòng "Tasks: N successful, N total" của turbo đúng bằng số chờ.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const out = (ok, line) => {
  console.log(`${ok ? 'ĐẠT' : 'KHÔNG ĐẠT'}  ${line}`);
  return ok ? 0 : 1;
};

export function entryOf(www) {
  const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
  const m = /<script[^>]*type="module"[^>]*src="\.?\/?([^"]+\.js)"/.exec(html);
  if (!m) throw new Error(`không thấy script module trong ${path.join(www, 'index.html')}`);
  const file = m[1];
  return { file, bytes: fs.statSync(path.join(www, file)).size };
}

export function totalBytes(dir) {
  let sum = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    sum += e.isDirectory() ? totalBytes(p) : fs.statSync(p).size;
  }
  return sum;
}

/** Mốc tổng gói Mini (byte). Trần cứng của repo (MINIAPP_TOTAL_WARN_KB ở pre-submit-check.sh) vẫn giữ; mốc này là bánh cóc bên dưới trần đó. */
export const MINI_TOTAL_TARGET_BYTES = 2_420_000;

/**
 * Bánh cóc tổng gói Mini: baseline đã ở dưới mốc thì không bao giờ được vượt mốc nữa; baseline còn trên mốc (đang nợ) thì tổng chỉ được
 * giữ nguyên hoặc giảm. Áp cho cả lúc ghi baseline mới, nên không thể "làm mới baseline" để hợp thức hoá byte tăng.
 */
export function miniTotalVerdict(total, baselineTotal, target = MINI_TOTAL_TARGET_BYTES) {
  const locked = baselineTotal <= target;
  const allowed = locked ? target : baselineTotal;
  const ok = total <= allowed;
  const room = target - total;
  const where = room >= 0 ? `còn ${room} B tới mốc ${target} B` : `đang nợ ${-room} B so với mốc ${target} B`;
  const rule = locked ? 'đã dưới mốc: không được vượt lại' : `còn trên mốc: chỉ được giữ hoặc giảm so với baseline ${baselineTotal} B`;
  return { ok, allowed, line: `tổng www ${total} B, ${where} (${rule})` };
}

function checkEntry(www, baselineFile) {
  const base = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
  const { file, bytes } = entryOf(www);
  const total = totalBytes(www);
  const totalCheck = miniTotalVerdict(total, base.totalBytes);
  if (process.env.UPDATE_MINI_ENTRY_BASELINE === '1') {
    if (!totalCheck.ok) return out(false, `KHÔNG ghi baseline: ${totalCheck.line}. Cắt byte Mini trước rồi đo lại.`);
    fs.writeFileSync(baselineFile, `${JSON.stringify({ ...base, entryBytes: bytes, totalBytes: total }, null, 2)}\n`);
    return out(true, `ghi baseline mới: entry ${file} ${bytes} B (cũ ${base.entryBytes} B), ${totalCheck.line}`);
  }
  const diff = bytes - base.entryBytes;
  return out(diff === 0 && totalCheck.ok, `entry ${file} ${bytes} B, baseline ${base.entryBytes} B (${diff >= 0 ? '+' : ''}${diff} B); ${totalCheck.line}`);
}

export function zaloVerdict(report, expected) {
  const checks = Array.isArray(report?.checks) ? report.checks : [];
  const passed = checks.filter((c) => c.ok === true).length;
  const failed = checks.filter((c) => c.ok !== true).map((c) => c.id);
  return { ok: checks.length > 0 && passed === checks.length && checks.length === expected, passed, total: checks.length, failed };
}

function checkZalo(file, expectedRaw) {
  const expected = Number(expectedRaw);
  if (!Number.isInteger(expected) || expected <= 0) return out(false, `số mục chờ "${expectedRaw}" không phải số nguyên dương`);
  const v = zaloVerdict(JSON.parse(fs.readFileSync(file, 'utf8')), expected);
  return out(v.ok, `check-submission ${v.passed}/${v.total} mục đạt, chờ ${expected}${v.failed.length ? `; không đạt: ${v.failed.join(', ')}` : ''}`);
}

/** Đọc bản in của go-live-check (đầy đủ hay đã lọc chỉ còn WARN/FAIL như log dep1). */
export function goLiveVerdict(text, acceptLast4 = '') {
  const total = /Tổng:\s*(\d+)\s*PASS,\s*(\d+)\s*WARN,\s*(\d+)\s*FAIL/.exec(text);
  const phase = /Kiểm tra go-live \(giai đoạn ([^)]+)\)/.exec(text)?.[1] ?? null;
  const fails = text.split('\n').filter((l) => /^\s*\[FAIL\]/.test(l)).map((l) => l.trim());
  const bankLine = text.split('\n').find((l) => /^\s*\[WARN\]\s+db\.bank_account\b/.test(l))?.trim() ?? null;
  const bankLast4 = bankLine ? (/đuôi (\d{4})/.exec(bankLine)?.[1] ?? '????') : null;
  const bankAccepted = bankLine !== null && acceptLast4 !== '' && bankLast4 === acceptLast4;
  const reasons = [];
  if (!total) reasons.push('không thấy dòng "Tổng: N PASS, N WARN, N FAIL"');
  if (phase !== null && phase !== 'pre-deploy') reasons.push(`giai đoạn ${phase}, cần pre-deploy`);
  if (total && Number(total[3]) > 0) reasons.push(`${total[3]} FAIL`);
  if (fails.length > 0) reasons.push(...fails);
  if (bankLine && !bankAccepted) reasons.push(`cảnh báo tài khoản ngân hàng mẫu cũ (đuôi ${bankLast4})`);
  return {
    ok: reasons.length === 0,
    pass: total ? Number(total[1]) : null,
    warn: total ? Number(total[2]) : null,
    fail: total ? Number(total[3]) : null,
    bankLast4,
    bankAccepted,
    reasons,
  };
}

function checkGoLive(file) {
  const v = goLiveVerdict(fs.readFileSync(file, 'utf8'), process.env.PRE_SUBMIT_BANK_ACCEPT_LAST4 ?? '');
  const note = v.bankAccepted ? `; cảnh báo db.bank_account đuôi ${v.bankLast4} được chấp nhận theo PRE_SUBMIT_BANK_ACCEPT_LAST4 (chốt PO 24/11)` : '';
  return out(v.ok, `go-live ${v.pass ?? '?'} PASS, ${v.warn ?? '?'} WARN, ${v.fail ?? '?'} FAIL${note}${v.reasons.length ? `; ${v.reasons.join('; ')}` : ''}`);
}

function checkTypecheck(file, expectedRaw) {
  const expected = Number(expectedRaw);
  const m = /Tasks:\s*(\d+)\s+successful,\s*(\d+)\s+total/.exec(fs.readFileSync(file, 'utf8'));
  if (!m) return out(false, 'không thấy dòng "Tasks: N successful, N total" của turbo');
  return out(Number(m[1]) === expected && Number(m[2]) === expected, `typecheck ${m[1]}/${m[2]} task, chờ ${expected}`);
}

const CLS_LINE = /^CLS (\/\S*) = (\d+(?:\.\d+)?) footerHiddenWhileLoading=(true|false)(?: project=(.+?))?(?: max=(\d+(?:\.\d+)?))?\s*$/;
// Reporter `line` của Playwright chèn mã xoá dòng (ESC[1A ESC[2K) trước mỗi lần test in ra stdout, kể cả khi không có terminal.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

/**
 * Dòng `CLS <đường> = <số> footerHiddenWhileLoading=<bool> project=<tên> max=<trần>` do footer-cls.web.spec.ts in ra trong log Playwright; trùng
 * (đường, project) thì lấy dòng sau. `max` là trần riêng của trang (chặt hơn trần chung ở trang đã giữ chỗ đủ); dòng không có thì dùng `max` truyền vào.
 */
export function footerClsVerdict(text, minRows, max = 0.1) {
  const rows = new Map();
  for (const line of text.split('\n')) {
    const m = CLS_LINE.exec(line.replace(ANSI, '').trim());
    if (m) rows.set(`${m[1]}|${m[4] ?? ''}`, { path: m[1], cls: Number(m[2]), footerHidden: m[3] === 'true', project: m[4] ?? null, max: m[5] ? Number(m[5]) : max });
  }
  const list = [...rows.values()].sort((a, b) => a.path.localeCompare(b.path) || String(a.project).localeCompare(String(b.project)));
  const bad = list.filter((r) => !(r.cls < r.max) || !r.footerHidden);
  return { ok: list.length >= minRows && bad.length === 0, rows: list, bad, worst: list.reduce((w, r) => Math.max(w, r.cls), 0) };
}

function checkFooterCls(file, minRaw) {
  const min = Number(minRaw);
  if (!Number.isInteger(min) || min <= 0) return out(false, `số dòng chờ "${minRaw}" không phải số nguyên dương`);
  if (!fs.existsSync(file)) return out(false, `không thấy ${file}: bước pw-web chưa chạy`);
  const v = footerClsVerdict(fs.readFileSync(file, 'utf8'), min);
  for (const r of v.rows) console.log(`  ${r.path} [${r.project ?? '?'}] CLS ${r.cls.toFixed(4)} (trần ${r.max}), chân trang ẩn lúc chờ: ${r.footerHidden ? 'có' : 'KHÔNG'}`);
  const why = v.rows.length < min ? `; chỉ ${v.rows.length}/${min} dòng (spec bị bỏ qua hay fixme?)` : v.bad.length ? `; vượt: ${v.bad.map((r) => `${r.path} [${r.project ?? '?'}]`).join(', ')}` : '';
  return out(v.ok, `footer CLS ${v.rows.length} lượt đo, cao nhất ${v.worst.toFixed(4)} (trần từng trang ở trên)${why}`);
}

const COMMANDS = { entry: checkEntry, zalo: checkZalo, 'go-live': checkGoLive, typecheck: checkTypecheck, 'footer-cls': checkFooterCls };

// So đường thật: gọi qua symlink hay đường có dấu cách mà so chuỗi thô thì khối dưới không chạy và script thoát 0 không kiểm gì.
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [cmd, ...args] = process.argv.slice(2);
  const fn = COMMANDS[cmd];
  if (!fn) {
    console.error(`lệnh không biết: ${cmd ?? '(trống)'}; dùng: ${Object.keys(COMMANDS).join(', ')}`);
    process.exit(2);
  }
  try {
    process.exit(fn(...args));
  } catch (e) {
    console.error(`KHÔNG ĐẠT  ${cmd}: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
