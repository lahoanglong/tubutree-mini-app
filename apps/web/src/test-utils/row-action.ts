import { click } from './dom';

/** Mục `job` trong menu "⋯" của nút `trigger`; menu đang đóng thì mở trước. Trả null khi không có nút hoặc menu không có mục đó. */
export function menuItem(trigger: Element | null | undefined, job: string): HTMLButtonElement | null {
  if (!trigger) return null;
  if (trigger.getAttribute('aria-expanded') !== 'true') click(trigger);
  const menu = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  return [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].find((b) => b.textContent === job) ?? null;
}

/** Nút của một người theo nhãn "Việc · Tên": nút chính nằm ngay trên thẻ, việc còn lại nằm trong menu "⋯" của người đó. */
export function rowAction(root: ParentNode, label: string): HTMLButtonElement | null {
  const onCard = root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  if (onCard) return onCard;
  const [job, name] = label.split(' · ');
  return menuItem(root.querySelector(`[aria-label="Việc khác · ${name}"]`), job ?? '');
}
