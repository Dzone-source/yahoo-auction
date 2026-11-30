import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bidIncrement, minNextBid, minRaise } from '../src/increment.js';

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
