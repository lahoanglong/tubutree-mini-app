import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const config = readFileSync(resolve(__dirname, '../vite.config.mts'), 'utf8');

describe('vite dev proxy /api', () => {
  it('mặc định trỏ API local, không bao giờ rơi về API thật khi thiếu VITE_API_TARGET', () => {
    const fallback = /process\.env\.VITE_API_TARGET\s*\|\|\s*'([^']+)'/.exec(config)?.[1];
    expect(fallback).toBeDefined();
    expect(new URL(fallback!).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
  });

  it('không còn tên miền API thật trong cấu hình dev', () => {
    expect(config).not.toContain('api.tubutree.com');
  });
});
