export const DEFAULT_WEB: string;
export const DEFAULT_API: string;
export const DEFAULT_WIDTHS: number[];
export const SEASONAL_THEMES: string[];
export const EXPECT_KEYS: string[];
export const MIN_SITEMAP_LOCS: number;

export interface SmokeOptions {
  web: string;
  api: string;
  widths: number[];
  expect: Record<string, string | boolean>;
}
export interface FetchResult {
  status: number;
  bytes: number;
  /** Header `content-type`. */
  type?: string;
  text: string;
}
export interface PageAudit {
  url: string;
  status: number;
  console: string[];
  pageErrors: string[];
  failed: string[];
  bad: string[];
  /** Chunk `/_next/static/` bị huỷ (ERR_ABORTED), chờ `recheckAborted` tải lại. */
  abortedStatic?: string[];
  /** Ảnh bị huỷ (ERR_ABORTED), chờ `recheckAborted` tải lại. */
  abortedImages?: string[];
  scrollWidth: number;
  clientWidth: number;
  emailForm: boolean;
  /** Lối đăng nhập nào khách không chạm được; '' là đạt. Chỉ đo ở /dang-nhap. */
  loginProblem?: string;
  finalPath: string;
  textLength: number;
  controls: number;
}
export interface CheckResult {
  name?: string;
  ok: boolean | null;
  detail: string;
  [extra: string]: unknown;
}
export interface SmokeFacts {
  pages: { total: number; ok: number; paths: number; console: number; failed: number; sideways: number; blocked: number };
  config: string;
  sitemap: string;
  zmp: string;
}
export interface SmokeOutcome {
  results: Array<CheckResult & { name: string }>;
  facts: SmokeFacts;
}
export interface SmokeBrowser {
  audit(width: number, url: string, extra?: { waitEmailForm?: boolean }): Promise<PageAudit>;
  blockedCount(): number;
  blockedList(): string[];
  close(): Promise<void>;
}
export interface SmokeDeps {
  fetchGet?: (url: string, accept: string, redirect?: 'manual' | 'follow') => Promise<FetchResult>;
  openBrowser?: (widths: number[]) => Promise<SmokeBrowser>;
  probeZmp?: () => string;
}

export function parseArgs(argv: string[]): SmokeOptions;
export function parseSitemapLocs(xml: string): string[];
export function pickPdpPath(locs: string[]): string | null;
export function judgeSitemap(res: { status: number; text: string }, webOrigin: string): CheckResult & { count?: number; pdp?: string | null };
export function judgeConfig(res: { status: number; text: string }, expect?: Record<string, string | boolean>): CheckResult & { cfg?: Record<string, unknown> };
export const MIN_PAGE_TEXT: number;
export function pathOf(url: string): string;
export function judgePage(audit: PageAudit, opts?: { needEmailForm?: boolean }): { ok: boolean; problems: string[] };
export function summaryLines(opts: SmokeOptions, outcome: SmokeOutcome, when: string): string[];
export function isCancelledPrefetch(url: string, errorText: string): boolean;
export function isNextStatic(url: string): boolean;
export function recheckAborted(
  audit: PageAudit,
  fetchGet: (url: string, accept: string, redirect?: 'manual' | 'follow') => Promise<FetchResult>,
  seen?: Map<string, Promise<string | null>>,
): Promise<number>;
export function get(url: string, accept: string, redirect?: 'manual' | 'follow'): Promise<FetchResult>;
export function probeZmp(run?: (cmd: string, args: string[], opts: object) => { error?: unknown; status: number | null; stdout?: string | Buffer }): string;
/** Chặn ghi trong trang (fetch/XHR/sendBeacon); `win` là window hoặc đối tượng giống window. */
export function installWriteBlock(win: any, report: (method: string, url: string) => void): void;
export function openBrowser(widths: number[]): Promise<SmokeBrowser>;
export function runSmoke(opts: SmokeOptions, deps?: SmokeDeps): Promise<SmokeOutcome>;
