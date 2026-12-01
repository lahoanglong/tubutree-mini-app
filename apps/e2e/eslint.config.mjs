import config from '@tubutree/eslint-config';

const NODE_GLOBALS = { process: 'readonly', console: 'readonly', URL: 'readonly', URLSearchParams: 'readonly', Buffer: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly' };

export default [
  ...config,
  {
    files: ['tests/**/*.ts', 'global-setup.ts', 'playwright*.ts'],
    rules: {
      // Playwright đọc tham số đầu của hàm test để biết cần fixture nào, nên `async ({}, testInfo) =>` là cách viết bắt buộc khi không dùng fixture.
      'no-empty-pattern': 'off',
      // Helper DB nạp Prisma bằng require() lười (spec không cần DB không phải nạp) và gõ kiểu bằng `typeof import(...)`.
      '@typescript-eslint/consistent-type-imports': ['warn', { disallowTypeAnnotations: false }],
    },
  },
  {
    // Helper của spec cùng vai với spec: mock, stub và require() lười như luật nới cho *.spec.ts ở cấu hình chung.
    files: ['tests/support/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: NODE_GLOBALS },
  },
  {
    ignores: ['test-results/**', 'playwright-report/**', 'server-logs/**', 'node_modules/**'],
  },
];
