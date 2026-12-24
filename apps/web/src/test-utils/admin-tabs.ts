/** Tab của /admin tải lười (tệp riêng trong `app/admin/_tabs`): lần nạp đầu phải biên dịch, mất cả giây. Nạp sẵn trong `beforeAll` để mỗi ca test chỉ chờ vài lượt flush. */
export const preloadAdminTabs = () =>
  Promise.all([
    import('@/app/admin/_tabs/academy-tab'),
    import('@/app/admin/_tabs/brands-tab'),
    import('@/app/admin/_tabs/config-tab'),
    import('@/app/admin/_tabs/content-kit-tab'),
    import('@/app/admin/_tabs/coupons-tab'),
    import('@/app/admin/_tabs/dashboard-tab'),
    import('@/app/admin/_tabs/dealers-tab'),
    import('@/app/admin/_tabs/faq-tab'),
    import('@/app/admin/_tabs/flash-sales-tab'),
    // Trang nhập tab qua bốn khối này, nên nạp sẵn từng tab lẻ là chưa đủ.
    import('@/app/admin/_tabs/group-accounts'),
    import('@/app/admin/_tabs/group-content'),
    import('@/app/admin/_tabs/group-ops'),
    import('@/app/admin/_tabs/group-promo'),
    import('@/app/admin/_tabs/orders-tab'),
    import('@/app/admin/_tabs/quick-reply-tab'),
    import('@/app/admin/_tabs/returns-tab'),
    import('@/app/admin/_tabs/users-tab'),
  ]);
