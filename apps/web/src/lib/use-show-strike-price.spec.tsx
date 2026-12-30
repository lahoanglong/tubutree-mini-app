// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthContext } from './auth-context-ref';
import { useShowStrikePrice } from './use-show-strike-price';

function Probe() {
  return <>{String(useShowStrikePrice())}</>;
}
const probe = (value: unknown) =>
  value === undefined ? renderToStaticMarkup(<Probe />) : renderToStaticMarkup(<AuthContext.Provider value={value as never}><Probe /></AuthContext.Provider>);

describe('useShowStrikePrice', () => {
  it('không có AuthProvider: giữ nguyên (hiện)', () => {
    expect(probe(undefined)).toBe('true');
  });
  it('có AuthProvider, chưa đăng nhập: hiện', () => {
    expect(probe({ user: null, status: 'idle' })).toBe('true');
  });
  it('đã đăng nhập: hiện', () => {
    expect(probe({ user: { id: 'u1' }, status: 'authenticated' })).toBe('true');
  });
});
