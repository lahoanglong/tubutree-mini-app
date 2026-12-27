// Next gọi register() một lần khi server khởi động.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SENTRY_DSN) {
    const { startServerSentry } = await import('./lib/sentry-server');
    startServerSentry();
  }
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NODE_ENV === 'production') {
    const { startGuideWarmer } = await import('./lib/guide-warmer');
    startGuideWarmer(`http://127.0.0.1:${process.env.PORT || 3000}`);
    const { answerApiRestartWith503 } = await import('./lib/api-restart-server');
    answerApiRestartWith503();
  }
}
