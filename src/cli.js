#!/usr/bin/env node
// Công cụ quản trị dòng lệnh.
//   node src/cli.js create-admin <email> <mật-khẩu> [tên]
//   node src/cli.js reset-password <email> <mật-khẩu-mới>
//   node src/cli.js unlock <email>
//   node src/cli.js list-admins
// Trong Docker:  docker compose exec app node src/cli.js <lệnh> ...
import { initDb, closeDb, one, query } from './db.js';
import { createUser, setPassword, deleteUserSessions } from './auth.js';

const [cmd, ...args] = process.argv.slice(2);

const usage = `Cách dùng:
  node src/cli.js create-admin <email> <mật-khẩu> [tên]
  node src/cli.js reset-password <email> <mật-khẩu-mới>
  node src/cli.js unlock <email>
  node src/cli.js list-admins`;

async function findByEmail(email) {
  const u = await one('SELECT * FROM users WHERE email = ?', [String(email || '').trim().toLowerCase()]);
  if (!u) throw new Error(`Không có tài khoản ${email}`);
  return u;
}

async function main() {
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(usage);
    return;
  }
  await initDb({ retries: 5 });
  switch (cmd) {
    case 'create-admin': {
      const [email, password, ...name] = args;
      if (!email || !password) throw new Error(usage);
      const existing = await one('SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()]);
      if (existing) {
        await setPassword(existing.id, password);
        await query("UPDATE users SET role = 'admin', status = 'active' WHERE id = ?", [existing.id]);
        console.log(`Đã nâng ${existing.email} lên quản trị viên và đặt mật khẩu mới.`);
      } else {
        const u = await createUser({ email, password, name: name.join(' ') || 'Quản trị viên', role: 'admin' });
        console.log(`Đã tạo quản trị viên ${u.email}.`);
      }
      break;
    }
    case 'reset-password': {
      const [email, password] = args;
      if (!email || !password) throw new Error(usage);
      const u = await findByEmail(email);
      await setPassword(u.id, password);
      await deleteUserSessions(u.id);
      console.log(`Đã đặt lại mật khẩu cho ${u.email}.`);
      break;
    }
    case 'unlock': {
      const u = await findByEmail(args[0]);
      await query("UPDATE users SET status = 'active' WHERE id = ?", [u.id]);
      console.log(`Đã mở khóa ${u.email}.`);
      break;
    }
    case 'list-admins': {
      const rows = await query("SELECT id, email, name, status FROM users WHERE role = 'admin' ORDER BY id");
      for (const r of rows) console.log(`${r.id}\t${r.email}\t${r.name}\t${r.status}`);
      if (!rows.length) console.log('(chưa có quản trị viên)');
      break;
    }
    default:
      throw new Error(`Lệnh không hợp lệ: ${cmd}\n${usage}`);
  }
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
