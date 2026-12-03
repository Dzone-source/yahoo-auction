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

const withTax = (jpy, pct) => (Number(pct) > 0 ? Math.floor((Number(jpy) * (100 + Number(pct))) / 100) : Number(jpy));

/** Giá hiện tại trên Yahoo đã gồm thuế (người bán cá nhân: bằng giá hiện tại). */
export function currentPriceTaxIn(item) {
  const price = Number(item.price) || 0;
  return Number(item.priceTaxIn) > price ? Number(item.priceTaxIn) : withTax(price, item.taxPercent);
}

/**
 * Giá tối đa thấp nhất khách được đặt (tính theo giá đặt trên Yahoo, chưa thuế):
 * hợp lệ trên Yahoo (>= minNextBid) VÀ khi cộng thuế phải LỚN HƠN giá hiện tại đã gồm thuế.
 */
export function minCustomerBid(item) {
  const tax = Number(item.taxPercent) || 0;
  const cur = currentPriceTaxIn(item);
  let p = minNextBid(item);
  while (withTax(p, tax) <= cur) p++;
  return p;
}

/** Giá tối đa mới khi nâng giá phải cao hơn giá cũ ít nhất 1 bước. */
export function minRaise(oldMax) {
  return Number(oldMax) + bidIncrement(oldMax);
}
