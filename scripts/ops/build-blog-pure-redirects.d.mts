export const OUT_HTACCESS: string;
export const OUT_NGINX: string;
export const APEX: string;
export interface BlogRule { pattern: string; to: string | null; same?: boolean; note: string }
export function buildRules(table: unknown): BlogRule[];
export function matchRules(rules: BlogRule[], pathname: string, search?: string): string | null;
export function renderHtaccess(rules: BlogRule[]): string;
export function renderNginx(rules: BlogRule[]): string;
export const ADD_TO_CART: { path: string; cond: string; to: string };
