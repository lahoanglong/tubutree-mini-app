export async function choBanSua(_branch: string, check: () => void | Promise<void>): Promise<void> {
  await check();
}
