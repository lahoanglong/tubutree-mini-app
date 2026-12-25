/** Next gọi hàm này ở đầu MỌI lượt chuyển trang (Link, `router.push`, `router.replace`): nơi duy nhất biết khách vừa bấm đi đâu mà không phải sửa từng nút. */
export function onRouterTransitionStart(url: string, type: 'push' | 'replace' | 'traverse'): void {
  // Lùi/tiến: trình duyệt đã đổi địa chỉ và trang cũ có sẵn trong bộ nhớ, không có gì để chờ.
  if (type !== 'traverse') window.dispatchEvent(Object.assign(new CustomEvent('tubu:nav-start', { detail: url }), { replace: type === 'replace' }));
}
