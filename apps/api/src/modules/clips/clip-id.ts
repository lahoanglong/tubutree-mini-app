import { randomBytes } from 'crypto';

/** Mã ngẫu nhiên cho khoá tệp R2 (chữ thường và số, an toàn trong tên tệp và URL). */
export const newClipId = (): string => randomBytes(12).toString('hex');
