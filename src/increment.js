// Bước giá (入札単位) của Yahoo! Auctions theo giá hiện tại.
//   1 – 999 ¥: 10 ¥ · 1.000 – 4.999 ¥: 100 ¥ · 5.000 – 9.999 ¥: 250 ¥ · 10.000 – 49.999 ¥: 500 ¥ · từ 50.000 ¥: 1.000 ¥
export function bidIncrement(price) {
  const p = Number(price) || 0;
  if (p < 1000) return 10;
  if (p < 5000) return 100;
  if (p < 10000) return 250;
  if (p < 50000) return 500;
  return 1000;
}

/** Giá thấp nhất được đặt: chưa có lượt nào -> giá khởi điểm (giá hiện tại); đã có -> giá hiện tại + 1 bước. */
export function minNextBid(item) {
  const price = Number(item.price) || 0;
  return item.bids > 0 ? price + bidIncrement(price) : price;
}

/** Giá tối đa mới khi nâng giá phải cao hơn giá cũ ít nhất 1 bước. */
export function minRaise(oldMax) {
  return Number(oldMax) + bidIncrement(oldMax);
}
