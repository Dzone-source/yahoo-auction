// Tạo nội dung mã VietQR (chuẩn EMVCo QR của NAPAS) để chuyển khoản ngân hàng, kèm số tiền và nội dung.
// Ứng dụng ngân hàng tại Việt Nam quét được mã này và tự điền người nhận, số tiền, nội dung.
import QRCode from 'qrcode';

const tlv = (id, value) => {
  const v = String(value);
  return `${id}${String(v.length).padStart(2, '0')}${v}`;
};

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) — mã kiểm tra bắt buộc ở cuối chuỗi EMVCo. */
export function crc16(str) {
  let crc = 0xffff;
  for (const byte of Buffer.from(str, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// Nội dung chuyển khoản: chỉ giữ chữ không dấu, số và khoảng trắng (nhiều ngân hàng bỏ ký tự đặc biệt).
export function cleanContent(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}

/**
 * @param {object} p
 * @param {string} p.bin      Mã BIN ngân hàng (Vietcombank: 970436)
 * @param {string} p.account  Số tài khoản người nhận
 * @param {number} [p.amount] Số tiền (VND)
 * @param {string} [p.content] Nội dung chuyển khoản
 */
export function vietQrPayload({ bin, account, amount, content }) {
  const beneficiary = tlv('00', bin) + tlv('01', account);
  const merchant = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
  let payload =
    tlv('00', '01') +
    tlv('01', amount ? '12' : '11') +
    tlv('38', merchant) +
    tlv('53', '704') +
    (amount ? tlv('54', String(Math.round(amount))) : '') +
    tlv('58', 'VN');
  const info = cleanContent(content);
  if (info) payload += tlv('62', tlv('08', info));
  payload += '6304';
  return payload + crc16(payload);
}

export async function vietQrSvg(opts) {
  const payload = vietQrPayload(opts);
  const svg = await QRCode.toString(payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
  return { payload, svg };
}

/**
 * Ảnh QR chính thức từ dịch vụ VietQR (img.vietqr.io): có logo VietQR, NAPAS, ngân hàng, tên và số tiền.
 * template: compact2 (đủ thông tin), compact, qr_only, print.
 */
export function vietQrImageUrl({ bin, account, amount, content, accountName, template = 'compact2' }) {
  const params = new URLSearchParams();
  if (amount) params.set('amount', String(Math.round(amount)));
  const info = cleanContent(content);
  if (info) params.set('addInfo', info);
  if (accountName) params.set('accountName', accountName);
  return `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(account)}-${template}.png?${params}`;
}
