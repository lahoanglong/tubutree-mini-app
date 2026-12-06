import 'reflect-metadata';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { STAFF_PERMISSIONS_KEY } from '../staff-permissions';

export type RouteAccess = 'PUBLIC' | 'ROLES' | 'AUTH_ONLY';

export interface RouteRow {
  file: string;
  controller: string;
  handler: string;
  httpMethod: string;
  path: string;
  access: RouteAccess;
  roles: string[];
  allowStaff: string[];
  guards: string[];
  /** Trần @Throttle khai riêng trên route/class: tên bộ đếm → {limit, ttl}. Rỗng = chỉ chịu trần chung 300/phút. */
  throttle: Record<string, { limit: number | null; ttl: number | null }>;
  /** Tên bộ đếm bị @SkipThrottle (route/class). */
  skipThrottle: string[];
  /** Cờ riêng của repo: @AuthThrottle, @LookupThrottle, @StaffLookupThrottle. */
  customThrottle: string[];
}

const SRC = join(__dirname, '..', '..');

export function controllerFiles(dir = SRC): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...controllerFiles(p));
    else if (name.endsWith('.controller.ts')) out.push(p);
  }
  return out.sort();
}

const joinPath = (...parts: unknown[]): string =>
  '/' + parts.flatMap((p) => (Array.isArray(p) ? p : [p])).filter((p): p is string => typeof p === 'string' && p !== '').map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

const THROTTLER_NAMES = ['default', 'authIp', 'lookupPhone', 'staffLookup', 'ssr'];
const CUSTOM_THROTTLE_KEYS: Record<string, string> = {
  'tubu:auth-ip-throttle': 'AuthThrottle',
  'tubu:lookup-phone-throttle': 'LookupThrottle',
  'tubu:staff-lookup-throttle': 'StaffLookupThrottle',
};

const guardNames = (target: object): string[] => ((Reflect.getMetadata(GUARDS_METADATA, target) as { name?: string }[] | undefined) ?? []).map((g) => g.name ?? '?');

/** Đọc metadata thật của mọi controller (không dựng app): Public, Roles, AllowStaff, guard riêng. */
export async function collectRoutes(): Promise<{ rows: RouteRow[]; failed: { file: string; error: string }[] }> {
  const rows: RouteRow[] = [];
  const failed: { file: string; error: string }[] = [];
  for (const abs of controllerFiles()) {
    const file = relative(SRC, abs);
    let mod: Record<string, unknown>;
    try {
      mod = (await import(abs)) as Record<string, unknown>;
    } catch (e) {
      failed.push({ file, error: e instanceof Error ? e.message.split('\n')[0]! : String(e) });
      continue;
    }
    for (const exported of Object.values(mod)) {
      if (typeof exported !== 'function' || Reflect.getMetadata(PATH_METADATA, exported) === undefined) continue;
      const cls = exported as new (...a: never[]) => object;
      for (const handler of Object.getOwnPropertyNames(cls.prototype)) {
        if (handler === 'constructor') continue;
        const fn = (cls.prototype as Record<string, unknown>)[handler];
        if (typeof fn !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, fn) as number | undefined;
        if (method === undefined) continue;
        const pick = <T>(key: string): T | undefined => (Reflect.getMetadata(key, fn) as T | undefined) ?? (Reflect.getMetadata(key, cls) as T | undefined);
        const isPublic = pick<boolean>(IS_PUBLIC_KEY) === true;
        const roles = pick<string[]>(ROLES_KEY) ?? [];
        const allowStaff = pick<string[]>(STAFF_PERMISSIONS_KEY) ?? [];
        const throttle: RouteRow['throttle'] = {};
        const skipThrottle: string[] = [];
        for (const name of THROTTLER_NAMES) {
          const limit = pick<number>(`THROTTLER:LIMIT${name}`);
          const ttl = pick<number>(`THROTTLER:TTL${name}`);
          if (limit !== undefined || ttl !== undefined) throttle[name] = { limit: limit ?? null, ttl: ttl ?? null };
          if (pick<boolean>(`THROTTLER:SKIP${name}`) === true) skipThrottle.push(name);
        }
        const customThrottle = Object.entries(CUSTOM_THROTTLE_KEYS).filter(([k]) => pick<unknown>(k) !== undefined).map(([, v]) => v);
        rows.push({
          file,
          controller: cls.name,
          handler,
          httpMethod: RequestMethod[method] ?? String(method),
          path: joinPath(Reflect.getMetadata(PATH_METADATA, cls), Reflect.getMetadata(PATH_METADATA, fn)),
          access: isPublic ? 'PUBLIC' : roles.length > 0 ? 'ROLES' : 'AUTH_ONLY',
          roles,
          allowStaff,
          guards: [...guardNames(cls), ...guardNames(fn)],
          throttle,
          skipThrottle,
          customThrottle,
        });
      }
    }
  }
  return { rows, failed };
}
