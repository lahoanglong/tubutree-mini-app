import { MSS_ADMIN_COMMAND_ACTORS_KEY, MSS_ADMIN_COMMAND_ACTORS_MAX, MSS_JSON_RULES } from './mss-flag-keys';

describe('luật ghi mss.admin_command_actors', () => {
  const rule = MSS_JSON_RULES[MSS_ADMIN_COMMAND_ACTORS_KEY]!;
  it.each([[[]], [['a']], [['a', 'b']]])('nhận %j', (v) => expect(rule(v)).toBeNull());
  it.each([['"a"'], [null], [[1]], [['']], [[' ']], [['a'.repeat(65)]], [Array.from({ length: MSS_ADMIN_COMMAND_ACTORS_MAX + 1 }, (_, i) => `u${i}`)]])('từ chối %j', (v) =>
    expect(rule(typeof v === 'string' ? JSON.parse(v) : v)).not.toBeNull());
});
