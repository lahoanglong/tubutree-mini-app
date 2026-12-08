'use client';

import { createContext } from 'react';
import type { AuthState } from './auth-context';

/**
 * Ngữ cảnh đăng nhập đặt riêng một tệp để các thành phần chỉ cần biết "đã đăng nhập chưa" (vd. `useShowStrikePrice`) không phải nhập
 * `auth-context` đầy đủ: spec của hàng trăm trang giả `@/lib/auth-context` bằng bản chỉ có `useAuth` nên không bị vỡ khi thành phần đọc thêm.
 */
export const AuthContext = createContext<AuthState | null>(null);
