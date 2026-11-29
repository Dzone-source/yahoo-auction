// Mã hóa dữ liệu nhạy cảm (cookie đăng nhập Yahoo) bằng AES-256-GCM.
// Khóa lấy từ biến môi trường SECRET_KEY (deploy/install.sh tự sinh). Mất SECRET_KEY = không giải mã được.
import crypto from 'node:crypto';

function key() {
  const secret = process.env.SECRET_KEY;
  if (!secret || secret.length < 16) {
    throw Object.assign(new Error('Chưa đặt SECRET_KEY (ít nhất 16 ký tự) trong file .env.'), { status: 500 });
  }
  return crypto.createHash('sha256').update(`yahoo-auction:${secret}`).digest();
}

export function hasSecretKey() {
  return !!process.env.SECRET_KEY && process.env.SECRET_KEY.length >= 16;
}

export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decrypt(payload) {
  const [v, iv, tag, data] = String(payload).split(':');
  if (v !== 'v1') throw new Error('Dữ liệu mã hóa không hợp lệ.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
