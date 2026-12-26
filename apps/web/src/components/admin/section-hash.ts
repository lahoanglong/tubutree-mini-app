'use client';

import { useEffect, useState } from 'react';

/** replaceState không phát hashchange, nên tự báo để màn đang mở sẵn cũng đổi tab con. */
export const announceHash = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

/** Ghi tab con vào phần sau dấu # của URL đang mở; null = tab con đầu tiên, URL không có dấu #. Dùng replaceState: nút Quay lại không phải đi qua từng tab con. */
export function writeSection(section: string | null) {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${section ? `#${section}` : ''}`);
  announceHash();
}

/** Tab con đang mở theo dấu #. Không có dấu # hoặc giá trị lạ thì là tab con đầu tiên. */
export function useSection<T extends string>(ids: readonly [T, ...T[]]): [T, (id: T) => void] {
  const read = (): T => {
    const hash = typeof window === 'undefined' ? '' : window.location.hash.slice(1);
    return ids.find((id) => id === hash) ?? ids[0];
  };
  const [section, setSection] = useState<T>(read);
  useEffect(() => {
    const onHash = () => setSection(read());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ids` là hằng số ở nơi gọi
  }, []);
  return [section, (id) => writeSection(id === ids[0] ? null : id)];
}
