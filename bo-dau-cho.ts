export async function choBanSua(_branch: string, _known: RegExp, check: () => void | Promise<void>): Promise<boolean> {
  await check();
  return true;
}
