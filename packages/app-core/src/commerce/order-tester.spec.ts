import { describe, expect, it } from 'vitest';
import { isOrderTester } from './ordering-pause';

describe('isOrderTester', () => {
  it.each([
    [{ role: 'ADMIN' }, true],
    [{ role: 'STAFF' }, true],
    [{ role: 'CUSTOMER', canTestOrder: true }, true],
    [{ role: 'CUSTOMER' }, false],
    [{ role: 'DEALER' }, false],
    [null, false],
  ])('%j → %s', (user, expected) => {
    expect(isOrderTester(user)).toBe(expected);
  });
});
