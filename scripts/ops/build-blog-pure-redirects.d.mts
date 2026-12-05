export const OUT_HTACCESS: string;
export const OUT_NGINX: string;
export const OUT_NGINX_HTTP: string;
export const APEX: string;
export const SHELF: string;
export const DEFAULT_STATUS: 301 | 302;
export const CACHE_CONTROL: string;
export interface BlogRule { pattern: string; to: string; query: 'QSA' | 'QSD'; note: string }
export function buildRules(table: unknown): BlogRule[];
export function normalizePath(pathname: string): string;
export function matchRules(rules: BlogRule[], pathname: string, search?: string): string | null;
export function renderHtaccess(rules: BlogRule[], status?: 301 | 302): string;
export function renderNginx(rules: BlogRule[], status?: 301 | 302): string;
export function renderNginxHttp(): string;
export function parseStatus(argv: string[]): 301 | 302;
export const ADD_TO_CART: { path: string; cond: string; to: string };
