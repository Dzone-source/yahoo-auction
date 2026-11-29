import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../src/server.js');
let server;
let base;

before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('trang HTML không bị lưu đệm và gắn mã phiên bản cho JS/CSS', async () => {
  for (const [p, files] of [['/', ['app.js', 'style.css']], ['/login', ['app.js']], ['/admin', ['admin.js', 'admin.css', 'style.css']]]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('cache-control'), 'no-cache', p);
    const html = await r.text();
    for (const f of files) assert.match(html, new RegExp(`/${f.replace('.', '\\.')}\\?v=[0-9a-f]{10}"`), `${p} ${f}`);
  }
});

test('file có ?v= được lưu đệm lâu dài, không có ?v= thì phải hỏi lại máy chủ', async () => {
  const html = await (await fetch(`${base}/`)).text();
  const src = html.match(/src="(\/app\.js\?v=[0-9a-f]+)"/)[1];
  const versioned = await fetch(base + src);
  assert.equal(versioned.status, 200);
  assert.match(versioned.headers.get('cache-control'), /immutable/);
  const plain = await fetch(`${base}/app.js`);
  assert.equal(plain.headers.get('cache-control'), 'no-cache');
  assert.ok(plain.headers.get('etag'));
});
