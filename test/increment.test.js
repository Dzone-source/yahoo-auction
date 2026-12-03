import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bidIncrement, minNextBid, minRaise, minCustomerBid, currentPriceTaxIn } from '../src/increment.js';

test('bước giá Yahoo theo mức giá', () => {
  assert.deepEqual([1, 999, 1000, 4999, 5000, 9999, 10000, 49999, 50000, 300000].map(bidIncrement),
    [10, 10, 100, 100, 250, 250, 500, 500, 1000, 1000]);
});
test('giá tối thiểu: chưa có lượt = giá khởi điểm; có lượt = giá hiện tại + 1 bước', () => {
  assert.equal(minNextBid({ price: 16000, bids: 0 }), 16000);
  assert.equal(minNextBid({ price: 16000, bids: 7 }), 16500);
  assert.equal(minNextBid({ price: 49800, bids: 2 }), 50300);
  assert.equal(minNextBid({ price: 50000, bids: 2 }), 51000);
  assert.equal(minNextBid({ price: 3200, bids: 1 }), 3300);
});
test('nâng giá: ít nhất 1 bước trên giá tối đa cũ', () => {
  assert.equal(minRaise(20000), 20500);
  assert.equal(minRaise(80000), 81000);
});

test('giá khách đặt (đã gồm thuế) phải lớn hơn giá hiện tại đã gồm thuế trên Yahoo', () => {
  // Người bán cá nhân, chưa có lượt: Yahoo cho đặt bằng giá khởi điểm, nhưng khách phải đặt cao hơn
  assert.equal(minCustomerBid({ price: 16000, bids: 0 }), 16001);
  // Đã có lượt: giá + 1 bước (đã lớn hơn giá hiện tại)
  assert.equal(minCustomerBid({ price: 16000, bids: 7 }), 16500);
  // Hàng shop thuế 10%: giá hiện tại 16.000 (gồm thuế 17.600), chưa có lượt -> 16.001 (gồm thuế 17.601)
  const shop = { price: 16000, priceTaxIn: 17600, taxPercent: 10, bids: 0 };
  assert.equal(currentPriceTaxIn(shop), 17600);
  assert.equal(minCustomerBid(shop), 16001);
  assert.ok(Math.floor(16001 * 1.1) > 17600);
  // Thuế 8%: 1.990 ¥ (gồm thuế 2.149), có lượt -> 1.990 + 100 = 2.090 (gồm thuế 2.257)
  assert.equal(minCustomerBid({ price: 1990, priceTaxIn: 2149, taxPercent: 8, bids: 1 }), 2090);
});
