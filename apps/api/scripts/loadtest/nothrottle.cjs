// Tải thử: tắt ThrottlerGuard (chạy từ apps/api: node -r ./scripts/loadtest/nothrottle.cjs dist/main.js). KHÔNG dùng ngoài máy cục bộ.
const { createRequire } = require('node:module');
const r = createRequire(process.cwd() + '/package.json');
const { ThrottlerGuard } = r('@nestjs/throttler');
ThrottlerGuard.prototype.canActivate = async () => true;
