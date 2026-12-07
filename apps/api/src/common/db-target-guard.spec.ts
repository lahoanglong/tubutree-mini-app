import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions, parseDbTarget } from './db-target-guard';

const LOCAL = 'postgresql://tubu:secretpw@localhost:5432/tubudb';
const bad = (u: string | undefined) => expect(() => parseDbTarget(u)).toThrow(DbTargetError);

describe('parseDbTarget: nhãn và URL nguyên văn', () => {
  it('nhãn user@host:port/db, không có mật khẩu; URL trả về nguyên văn', () => {
    const t = parseDbTarget(LOCAL);
    expect(t).toMatchObject({ label: 'tubu@localhost:5432/tubudb', host: 'localhost', port: '5432', db: 'tubudb', user: 'tubu', schema: null, socket: false, local: true, url: LOCAL });
    expect(t.label).not.toContain('secretpw');
  });
  it('cổng mặc định 5432; postgres:// cũng được; user rỗng ghi "-"', () => {
    expect(parseDbTarget('postgres://localhost/d').label).toBe('-@localhost:5432/d');
  });
  it('schema đi vào nhãn (cùng DB khác schema là đích khác)', () => {
    expect(parseDbTarget(`${LOCAL}?schema=other`).label).toBe('tubu@localhost:5432/tubudb?schema=other');
    expect(parseDbTarget(`${LOCAL}?schema=public&sslmode=disable&connection_limit=3`).label).toBe('tubu@localhost:5432/tubudb?schema=public');
  });
  it('IPv6 ::1 là local, nhãn không có ngoặc', () => {
    const t = parseDbTarget('postgresql://u:p@[::1]:5433/d');
    expect(t).toMatchObject({ host: '::1', port: '5433', local: true });
  });
  it.each([
    'postgresql://u@localhost:5432/tubu?schema=%zz',
    'postgresql://u@localhost:5432/tubu?schema=a+b',
    'postgresql://u@localhost:5432/tubu?schema=a%20b',
    'postgresql://u@localhost:5432/tu%62u',
    'postgresql://u@localhost:5432/tu+bu',
    'postgresql://u@localhost/tubu?host=/tmp+x',
  ])('nhãn phải khớp byte với Prisma: từ chối "%" và "+" trong DB/schema/host: %s', (u) => bad(u));
  it.each([
    'postgresql://u%40localhost@prod.example/tubu',
    'postgresql://u%3Ax@localhost/tubu',
    'postgresql://u%2Fx@localhost/tubu',
    'postgresql://u%3Fx@localhost/tubu',
    'postgresql://u%23x@localhost/tubu',
    'postgresql://u%25x@localhost/tubu',
    'postgresql://u%20x@localhost/tubu',
    'postgresql://u%09x@localhost/tubu',
  ])('user giải mã có @ : / ? # %% hoặc khoảng trắng bị từ chối (nhãn không được gây hiểu lầm): %s', (u) => bad(u));
  it('user mã hoá % được giải mã trong nhãn', () => {
    expect(parseDbTarget('postgresql://tu%2Bbu:p@localhost/d').user).toBe('tu+bu');
  });
});

describe('parseDbTarget: từ chối URL hỏng, thiếu, mơ hồ', () => {
  it.each([undefined, '', 'rác', 'http://localhost/d', 'mysql://u:p@localhost/d', 'postgresql://u:p@localhost:5432', 'postgresql://u:p@localhost:5432/', 'postgresql://u:p@/d', 'postgresql://u:p@localhost:abc/d'])('%j', (u) => bad(u));
  it('đường dẫn nhiều đoạn', () => {
    bad('postgresql://u:p@localhost/tubu/extra');
    bad('postgresql://u:p@localhost/tubu/');
    bad('postgresql://u:p@localhost//tubu');
  });
  it('khoảng trắng, xuống dòng, tab, ký tự điều khiển (new URL bỏ chúng, Prisma thì không)', () => {
    for (const s of [' ', '\n', '\t', '\r', '\u0000', '\u007f']) {
      bad(`postgresql://u:p@localhost/d${s}?host=prod`);
      bad(`${s}postgresql://u:p@localhost/d`);
    }
  });
  it('có "#" hoặc ";" trong truy vấn', () => {
    bad(`${LOCAL}#x`);
    bad(`${LOCAL}?schema=a;host=prod`);
  });
  it('khoá truy vấn lạ', () => {
    bad(`${LOCAL}?options=-c%20search_path%3Dx`);
    bad(`${LOCAL}?foo=1`);
  });
});

describe('parseDbTarget: khoá lặp (Prisma đọc giá trị cuối, ta từng đọc giá trị đầu)', () => {
  it.each([
    'postgresql://u:p@localhost:5432/tubu?host=/tmp&host=prod-db.internal',
    'postgresql://u:p@localhost:5432/tubu?host=prod-db.internal&host=/tmp',
    'postgresql://u:p@localhost:5432/tubu?host=/a&host=/b',
    'postgresql://u:p@localhost/tubu?schema=a&schema=b',
    'postgresql://u:p@localhost/tubu?sslmode=disable&sslmode=require',
    'postgresql://u:p@localhost/tubu?host=/tmp&ho%73t=prod',
    'postgresql://u:p@localhost/tubu?HOST=/tmp&host=prod',
    'postgresql://u:p@localhost/tubu?schema=a&SCHEMA=b',
  ])('%s', (u) => bad(u));
});

describe('parseDbTarget: hostaddr và host=', () => {
  it.each([
    'postgresql://u:p@localhost/d?hostaddr=10.1.2.3',
    'postgresql://u:p@localhost/d?HOSTADDR=10.1.2.3',
    'postgresql://u:p@localhost/d?hostadd%72=10.1.2.3',
    'postgresql://u:p@localhost/d?host=prod-db.internal',
    'postgresql://u:p@localhost/d?host=localhost',
    'postgresql://u:p@localhost/d?host=',
    'postgresql://u:p@localhost/d?host=tmp',
    'postgresql://u:p@localhost/d?host=%2Fvar%2Frun%2Fpostgresql',
    'postgresql://u:p@localhost/d?host=/tmp,prod-db.internal',
    'postgresql://u:p@db.example.com/d?host=/tmp',
    'postgresql://u:p@localhost/d?host=/tmp&hostaddr=10.0.0.1',
  ])('từ chối %s', (u) => bad(u));
  it('đúng một socket, host URL là máy này: được, nhãn lộ đường socket, local', () => {
    const t = parseDbTarget('postgresql://u:p@localhost/d?host=/var/run/postgresql');
    expect(t).toMatchObject({ socket: true, local: true, host: '/var/run/postgresql', label: 'u@/var/run/postgresql:5432/d' });
  });
});

describe('guardDbTarget: máy từ xa, host giả, dạng số', () => {
  const gate = (u: string, o: { apply?: boolean; allowRemote?: boolean; confirmDb?: string } = {}) => guardDbTarget(u, { apply: false, ...o });
  it.each([
    'postgresql://u:p@db.example.com:5432/d',
    'postgresql://u:p@10.0.0.5/d',
    'postgresql://u:p@localhost.evil.com/d',
    'postgresql://u:p@evil.com/localhost',
    'postgresql://u:p@localhost./d',
    'postgresql://u:p@127.1/d',
    'postgresql://u:p@127.0.0.2/d',
    'postgresql://u:p@%6cocalhost/d',
    'postgresql://u:p@[::ffff:127.0.0.1]/d',
    'postgresql://u:p@[::2]/d',
    'postgresql://u:p@0.0.0.0/d',
    'postgresql://u:p@2130706433/d',
    'postgresql://u:p@LOCALHOST.EXAMPLE.COM/d',
  ])('từ xa, cần --allow-remote: %s', (u) => {
    expect(() => gate(u)).toThrow(/không phải máy này/);
    expect(() => gate(u, { allowRemote: true })).not.toThrow();
  });
  it('user@localhost:5432@prod: host thật là prod, và user có @ nên bị từ chối ngay (không hiện nhãn gây hiểu lầm)', () => {
    bad('postgresql://u@localhost:5432@prod-db.internal/d');
    expect(parseDbTarget('postgresql://u:p@prod-db.internal/d').local).toBe(false);
  });
  it.each(['postgresql://u:p@localhost/d', 'postgres://LOCALHOST/d', 'postgresql://u:p@127.0.0.1:5433/d', 'postgresql://u:p@[::1]/d'])('local: %s', (u) => {
    expect(() => gate(u)).not.toThrow();
  });
  it('MỌI --apply cần --confirm-db đúng nhãn, kể cả local; dry-run local không cần', () => {
    expect(() => gate(LOCAL, { apply: false })).not.toThrow();
    expect(() => gate(LOCAL, { apply: true })).toThrow(/--confirm-db=tubu@localhost:5432\/tubudb/);
    expect(() => gate(LOCAL, { apply: true, confirmDb: 'localhost:5432/tubudb' })).toThrow(DbTargetError);
    expect(gate(LOCAL, { apply: true, confirmDb: 'tubu@localhost:5432/tubudb' }).label).toBe('tubu@localhost:5432/tubudb');
  });
  it('confirm-db phải gồm cả ?schema= khi URL có schema', () => {
    const u = `${LOCAL}?schema=other`;
    expect(() => gate(u, { apply: true, confirmDb: 'tubu@localhost:5432/tubudb' })).toThrow(DbTargetError);
    expect(() => gate(u, { apply: true, confirmDb: 'tubu@localhost:5432/tubudb?schema=other' })).not.toThrow();
  });
  it('DB từ xa: apply cần cả --allow-remote lẫn --confirm-db', () => {
    const r = 'postgresql://tubu:pw@db.example.com:5432/prod';
    expect(() => gate(r, { apply: true, confirmDb: 'tubu@db.example.com:5432/prod' })).toThrow(/không phải máy này/);
    expect(() => gate(r, { apply: true, allowRemote: true })).toThrow(/--confirm-db/);
    expect(() => gate(r, { apply: true, allowRemote: true, confirmDb: 'tubu@db.example.com:5432/prod' })).not.toThrow();
  });
  it('thiếu/hỏng URL: từ chối kể cả có --allow-remote và --confirm-db chữ cũ', () => {
    for (const url of [undefined, '', 'rác']) expect(() => gate(url as string, { apply: true, allowRemote: true, confirmDb: '(không đọc được DATABASE_URL)' })).toThrow(DbTargetError);
  });
});

describe('guardDbTarget: opts.apply là bắt buộc', () => {
  it.each([
    ['không có tuỳ chọn', undefined],
    ['null', null],
    ['object rỗng', {}],
    ['chỉ allowRemote', { allowRemote: true }],
    ['apply là chuỗi', { apply: 'true' }],
    ['apply là số', { apply: 1 }],
    ['apply undefined', { apply: undefined }],
  ])('%s: DbTargetError, không đoán là chỉ đọc', (_n, o) => {
    expect(() => guardDbTarget(LOCAL, o as never)).toThrow(DbTargetError);
    expect(() => guardDbTarget(LOCAL, o as never)).toThrow(/apply/);
  });
  it('apply: false và apply: true đều là câu trả lời rõ ràng', () => {
    expect(() => guardDbTarget(LOCAL, { apply: false })).not.toThrow();
    expect(() => guardDbTarget(LOCAL, { apply: true })).toThrow(/--confirm-db/);
  });
});

describe('guardedPrismaOptions / exitCodeFor', () => {
  it('đưa nguyên URL đã kiểm cho datasource "db"', () => {
    expect(guardedPrismaOptions(guardDbTarget(LOCAL, { apply: false }))).toEqual({ datasources: { db: { url: LOCAL } } });
  });
  it('chỉ nhận đích do guardDbTarget tạo: parseDbTarget một mình, object giả, bản sao đều bị từ chối', () => {
    const forged = { url: 'postgresql://u:p@prod-host:5432/tubu' };
    expect(() => guardedPrismaOptions(parseDbTarget(LOCAL) as never)).toThrow(DbTargetError);
    expect(() => guardedPrismaOptions(forged as never)).toThrow(DbTargetError);
    expect(() => guardedPrismaOptions({ ...guardDbTarget(LOCAL, { apply: false }) } as never)).toThrow(DbTargetError);
    expect(() => guardedPrismaOptions(undefined as never)).toThrow(DbTargetError);
    expect(() => guardedPrismaOptions(null as never)).toThrow(DbTargetError);
    expect(() => guardedPrismaOptions(Object.create(guardDbTarget(LOCAL, { apply: false })) as never)).toThrow(DbTargetError);
  });
  it('đích từ xa đã qua guardDbTarget với allowRemote vẫn dùng được (chỉ nhãn hiệu của cổng được kiểm)', () => {
    const t = guardDbTarget('postgresql://u:p@db.example:5432/tubu', { apply: false, allowRemote: true });
    expect(guardedPrismaOptions(t).datasources.db.url).toBe('postgresql://u:p@db.example:5432/tubu');
  });
  it('lỗi cổng thoát mã 2, lỗi khác mã 1', () => {
    expect(exitCodeFor(new DbTargetError('x'))).toBe(2);
    expect(exitCodeFor(new Error('x'))).toBe(1);
    expect(exitCodeFor('x')).toBe(1);
  });
});

describe('dbFingerprint', () => {
  const WRITE_WORDS = new RegExp(['INSERT', 'UPDATE', 'DELE' + 'TE', 'DR' + 'OP', 'ALTER', 'TRUNC' + 'ATE'].join('|'), 'i');
  it('truy vấn chỉ đọc, trả tên DB thật, địa chỉ máy chủ, số dòng', async () => {
    const calls: string[] = [];
    const db = {
      $queryRawUnsafe: async <T,>(q: string): Promise<T> => {
        calls.push(q);
        return [{ db: 'tubudb', addr: '127.0.0.1', port: 5432, n: 9 }] as unknown as T;
      },
    };
    const fp = await dbFingerprint(db, 'articles');
    expect(fp).toEqual({ database: 'tubudb', serverAddr: '127.0.0.1', serverPort: 5432, rows: 9 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^SELECT /);
    expect(calls[0]).not.toMatch(WRITE_WORDS);
    expect(calls[0]).toContain('FROM "articles"');
    expect(formatFingerprint(fp, 'articles')).toContain('DB "tubudb"');
    expect(formatFingerprint({ ...fp, serverAddr: null, serverPort: null }, 'articles')).toContain('socket:-');
  });
  it('tên bảng lạ bị từ chối trước khi gọi DB', async () => {
    const db = {
      $queryRawUnsafe: async () => {
        throw new Error('không được gọi');
      },
    };
    for (const t of ['a"; x;--', 'Articles', 'a b', '', '1a']) await expect(dbFingerprint(db as never, t)).rejects.toThrow(DbTargetError);
  });
  it('máy chủ không trả dòng: lỗi thường (đã chạm DB), mã thoát 1 chứ không phải 2', async () => {
    const err = await dbFingerprint({ $queryRawUnsafe: async <T,>() => [] as unknown as T }, 'articles').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(DbTargetError);
    expect(exitCodeFor(err)).toBe(1);
  });
});
