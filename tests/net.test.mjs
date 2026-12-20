import test from 'node:test';
import assert from 'node:assert/strict';
import { Net } from '../src/net.js';

test('local relay delivers state, chat and immediate departure once', async t => {
  const a = new Net(), b = new Net();
  t.after(() => { a.disconnect(); b.disconnect(); });
  const room = 'test-' + process.pid;
  await a.connect(room, '阿岑');
  await b.connect(room, '小禾');
  assert.equal(a.mode, 'local');
  const events = [];
  b.on('event', e => events.push(e.k));
  const gone = new Promise(resolve => b.on('leave', resolve));
  a.sendState(true, [5, 18, 9, 0, 12, 0, 1, 0]);
  a.sendEvent('chat', { m: '汇合' });
  a.disconnect();
  const p = await gone;
  assert.deepEqual(p.pos, [5, 18, 9]);
  assert.equal(b.count, 0);
  assert.deepEqual(events, ['chat']);
});

test('late frames, duplicate events and invalid coordinates are ignored', () => {
  const n = new Net();
  const packet = { v: 1, t: 'st', id: 'r1', n: 'A', d: [1, 2, 3, 0, 0, 0, 1, 0], frame: 3 };
  const receive = data => n.onMessage('local', JSON.stringify({ ...packet, ...data }));
  receive({});
  receive({ frame: 2, d: [9, 8, 7, 0, 0, 0, 1, 0] });
  receive({ frame: 4, d: [null, 0, 0, 0, 0, 0, 0, 0] });
  assert.deepEqual(n.players.get('r1').pos, [1, 2, 3]);
  let chats = 0;
  n.on('event', () => chats++);
  for (let i = 0; i < 2; i++) receive({ t: 'ev', k: 'chat', d: { m: 'hi' }, seq: 4 });
  assert.equal(chats, 1);
});
