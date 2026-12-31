import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../apps/server/src/http-app.ts';
import { safeAuthDestination } from '../apps/server/src/google-oauth.ts';
import { SmartTableClient } from '../apps/server/src/smart-table/client.ts';
import { parseSmartTableAction, projectSmartTable } from '../apps/server/src/smart-table/view.ts';

const sid = '31000000-0000-4000-8000-000000000001';
const requestId = '41000000-0000-4000-8000-000000000001';
const accounts = { O: '0a000000-0000-4000-8000-000000000001', D: '0a000000-0000-4000-8000-000000000002' };
const token = 'b'.repeat(48);

function raw(overrides = {}, hand = {}) {
  return {
    seat: '1', remote: true, revision: 7, live: true, request: null, requestError: null, cards: ['As', 'Ah'],
    legal: { fold: true, check: false, call: 5, raise: true, min_raise_to: 20, max_raise_to: 100, all_in: true },
    state: {
      name: 'Thursday', status: 'open', small_blind: 5, big_blind: 10, secret: 'internal', hand_number: 3,
      players: { 1: { id: accounts.O, account_id: accounts.O, name: 'Ori', stack: 95, buy_ins: 100, remote: true },
        2: { id: 'x', name: 'Local', stack: 90, buy_ins: 100, remote: false } },
      hand: { number: 3, street: 'preflop', board: [], pot: 15, current_bet: 10, awaiting_board: 0, actor: '1', button: '1', sb: '1', bb: '2',
        seats: ['1', '2'], folded: [], bets: { 1: 5, 2: 10 }, hole_counts: { 1: 2, 2: 2 }, holes: { 2: ['Ks', 'Kh'] }, actions: [], ...hand },
    },
    ...overrides,
  };
}

test('a remote player sees their own cards and nobody else\'s until a real showdown', () => {
  const live = projectSmartTable(sid, raw());
  assert.deepEqual(live.view.yourCards, ['As', 'Ah']);
  assert.doesNotMatch(JSON.stringify(live), /Ks|Kh|internal|account_id|0a000000/);
  const uncontested = projectSmartTable(sid, raw({}, { street: 'complete', folded: ['1'] }));
  assert.doesNotMatch(JSON.stringify(uncontested), /Ks|Kh/);
  const showdown = projectSmartTable(sid, raw({}, { street: 'complete', holes: { 1: ['As', 'Ah'], 2: ['Ks', 'Kh'] } }));
  assert.deepEqual(showdown.view.players[1].cards, ['Ks', 'Kh']);
});

test('a player sitting at the table gets no cards and no actions on the site', () => {
  const view = projectSmartTable(sid, raw({ remote: false })).view;
  assert.deepEqual(view.yourCards, []);
  assert.equal(view.legal, null);
});

test('the remote screen gets the same table facts as an online room', () => {
  const act = (seat, action, amount, to, street, is_raise = false) => ({ seat, action, amount, to, street, is_raise, at: 'internal' });
  const live = projectSmartTable(sid, raw({}, { street: 'flop', actions: [act('1', 'raise', 25, 30, 'preflop', true), act('2', 'call', 20, 30, 'preflop'), act('2', 'raise', 10, 10, 'flop', true), act('1', 'raise', 30, 30, 'flop', true)] })).view.hand;
  assert.deepEqual(live.actions.map((entry) => [entry.index, entry.street, entry.opening]), [[0, 'preflop', false], [1, 'preflop', false], [2, 'flop', true], [3, 'flop', false]]);
  assert.deepEqual([live.pots, live.returned], [[], []]);

  // A short all-in: a main pot over two betting levels, a side pot, and chips nobody matched.
  const pot = (amount, contributors, eligible, winners) => ({ amount, contributors, eligible, winners });
  const view = projectSmartTable(sid, raw({}, { street: 'complete', seats: ['1', '2', '3'], board: ['2c', '7d', '9c', 'Jd', '3s'], holes: { 1: ['As', 'Ah'], 2: ['Ks', 'Kh'] }, folded: ['3'],
    pots: [pot(15, ['1', '2', '3'], ['1', '2'], ['1']), pot(41, ['1', '2'], ['1', '2'], ['1', '2']), pot(9, ['2'], ['2'], ['2'])] })).view;
  assert.deepEqual(view.hand.pots, [{ amount: 56, eligible: [1, 2], payouts: [{ seat: 1, amount: 36 }, { seat: 2, amount: 20 }], winningCards: ['As', 'Ah', '7d', '9c', 'Jd'] }]);
  assert.deepEqual(view.hand.returned, [{ seat: 2, amount: 9 }]);
  const uncontested = projectSmartTable(sid, raw({}, { street: 'complete', folded: ['1'], pots: [pot(10, ['1', '2'], ['2'], ['2'])] })).view.hand;
  assert.deepEqual(uncontested.pots[0].winningCards, []);
});

test('actions are validated before they leave the server', () => {
  const base = { requestId, expectedRevision: 7 };
  assert.deepEqual(parseSmartTableAction({ ...base, action: 'raise', amount: 20, seat: '2' }), { action: 'raise', amount: 20, requestId, expectedRevision: 7 });
  assert.deepEqual(parseSmartTableAction({ ...base, action: 'call', amount: 9 }), { action: 'call', requestId, expectedRevision: 7 });
  for (const bad of [{}, null, { ...base, action: 'rebuy' }, { ...base, action: 'raise' }, { ...base, action: 'raise', amount: -1 },
    { ...base, action: 'raise', amount: 1.5 }, { ...base, action: 'fold', requestId: 'x' }, { ...base, action: 'fold', expectedRevision: '7' }]) {
    assert.equal(parseSmartTableAction(bad), undefined);
  }
});

test('sign-in returns only to known pages', () => {
  assert.equal(safeAuthDestination(`/table/${sid}`), `/table/${sid}`);
  assert.equal(safeAuthDestination('/stats/me'), '/stats/me');
  for (const bad of ['/table/x', `/table/${sid}/../..`, `//evil/table/${sid}`]) assert.equal(safeAuthDestination(bad), '/');
});

function player(accountId, name, cashout, extra = {}) {
  return { accountId, name, dealt: 10, folds: 4, showdowns: 3, showdownWins: 2, wins: 4, paid: 300, biggest: 120, buyIns: 1000, extra: 0, rebuys: 0, cashout, ...extra };
}
const row = (person, name, game, cashout) => ({ person, name, game, played: new Date('2026-11-01'), gameHands: 5, dealt: 5, wins: 2, folds: 1, showdowns: 1, showdownWins: 1,
  paid: 1000, biggest: 500, initial: 5000, extra: 0, cashout, rebuys: 0, fees: 0, prize: 0 });

async function site(run, { fail = false, smart = true } = {}) {
  const calls = [];
  const games = [
    { id: sid, name: 'Four', played: '2026-12-01T20:00:00Z', hands: 12, maxDealt: 4, players: [player(accounts.O, 'אורי', 1250), player(accounts.D, 'דביר', 700, { extra: 200, rebuys: 1 })] },
    { id: '31000000-0000-4000-8000-000000000002', name: 'Two', played: '2026-12-02T20:00:00Z', hands: 3, maxDealt: 2, players: [player(accounts.O, 'אורי', 900)] },
  ];
  const cloud = async (url, init) => {
    const name = String(url).split('/').at(-1);
    const body = JSON.parse(init.body);
    calls.push({ name, body });
    assert.equal(body.token, token);
    if (fail) return new globalThis.Response('{}', { status: 500 });
    if (name === 'st_play_action' && body.account !== accounts.O) return new globalThis.Response('{"code":"42501"}', { status: 403 });
    return globalThis.Response.json({
      st_play_games: games, st_play_tables: [], st_play_sync_accounts: 1,
      st_play_action: body.expected_revision === 7 ? 'pending' : 'stale',
      st_play_state: body.account === accounts.O ? raw() : null,
    }[name]);
  };
  const online = [row(accounts.O, 'אורי', 'r1', 5500), row(accounts.D, 'דביר', 'r1', 4500)];
  const roomRepository = {
    getPublicStatRows: async () => online,
    getStatRowsForAccount: async (id) => online.filter((entry) => entry.person === id),
    listGamesForAccount: async () => [],
  };
  const accountRepository = { findAvatars: async (ids) => ids.map((id) => ({ id, avatarDataUrl: `data:image/png;base64,${id.slice(0, 2)}` })), findBySession: async (session) => accounts[session?.[0]] ? { id: accounts[session[0]], displayName: 'x' } : null };
  const smartTable = smart ? new SmartTableClient('https://table.supabase.co', 'public', token, async () => [{ id: accounts.O, displayName: 'אורי', username: null }], cloud) : undefined;
  const server = createApp({ roomRepository, accountRepository, smartTable, isOriginAllowed: () => true }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const request = (path, as, body, extra = {}) => globalThis.fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: body ? 'POST' : 'GET', headers: { ...(as ? { cookie: `poker_account_token=${as.repeat(43)}` } : {}), 'content-type': 'application/json', ...extra }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try { await run(request, calls); } finally { server.close(); await once(server, 'close'); }
}

test('the table API takes the player from the session and never from the request', async () => {
  await site(async (request, calls) => {
    assert.equal((await request(`/smart-table/tables/${sid}`)).status, 401);
    assert.equal((await request(`/smart-table/tables/${sid}`, 'D')).status, 404);
    const own = await request(`/smart-table/tables/${sid}?account=${accounts.D}`, 'O');
    assert.equal(own.status, 200);
    assert.equal(own.headers.get('cache-control'), 'private, no-store');
    const text = await own.text();
    assert.match(text, /As/);
    assert.doesNotMatch(text, /Ks|bbbbbb/);
    const pictures = await request(`/smart-table/tables/${sid}/avatars`, 'O');
    assert.deepEqual(await pictures.json(), { avatars: [{ seat: 1, avatarDataUrl: 'data:image/png;base64,0a' }] });
    assert.equal((await request(`/smart-table/tables/${sid}/avatars`, 'D')).status, 404);
    assert.equal((await request(`/smart-table/tables/${sid}/avatars`)).status, 401);
    const action = { requestId, expectedRevision: 7, action: 'fold', account: accounts.D };
    assert.equal((await request(`/smart-table/tables/${sid}/actions`, 'O', action)).status, 202);
    assert.equal(calls.at(-1).body.account, accounts.O);
    assert.equal((await request(`/smart-table/tables/${sid}/actions`, 'D', action)).status, 403);
    assert.equal((await request(`/smart-table/tables/${sid}/actions`, 'O', { ...action, expectedRevision: 6 })).status, 409);
    assert.equal((await request(`/smart-table/tables/${sid}/actions`, 'O', { ...action, action: 'rebuy' })).status, 400);
    assert.equal((await request('/smart-table/tables/nope', 'O')).status, 404);
  });
});

test('statistics join online and physical games by account, and can be split', async () => {
  await site(async (request) => {
    const read = async (path, as) => (await request(path, as)).json();
    const ori = (stats) => stats.players.find((entry) => entry.name === 'אורי');
    assert.equal(ori(await read('/stats')).profit, 300); // 50 online and 250 at the table; the two-player evening stays out of the league
    assert.equal(ori(await read('/stats?source=online')).profit, 50);
    const table = await read('/stats?source=table');
    assert.equal(ori(table).profit, 250);
    assert.equal(table.hands, 12);
    const dvir = table.players.find((entry) => entry.name === 'דביר');
    assert.deepEqual([dvir.profit, dvir.buyIn, dvir.extra, dvir.rebuys], [-300, 1000, 200, 1]);
    assert.equal((await request('/stats?source=x')).status, 400);
    assert.equal((await request('/auth/stats')).status, 401);
    const mine = await read('/auth/stats', 'O');
    assert.deepEqual([mine.all.profit, mine.online.profit, mine.table.profit, mine.table.games], [200, 50, 150, 2]);
    const history = await read('/auth/history', 'O');
    assert.deepEqual(history.tableGames.map((game) => game.yourNet), [250, -100]);
  });
});

test('online statistics and history survive a table that is unreachable or not configured', async () => {
  for (const options of [{ fail: true }, { smart: false }]) {
    await site(async (request) => {
      const stats = await (await request('/stats')).json();
      assert.equal(stats.players.length, 2);
      assert.equal(stats.tableUnavailable, Boolean(options.fail));
      assert.equal((await request('/auth/history', 'O')).status, 200);
      assert.equal((await request('/smart-table/tables', 'O')).status, options.fail ? 503 : 404);
    }, options);
  }
});

test('the scheduled read reaches the table database only with the scheduler secret, and changes nothing', async () => {
  const previous = globalThis.process.env.CRON_SECRET;
  const path = '/internal/smart-table/keep-active';
  const scheduled = (server, secret) => server(path, undefined, undefined, secret ? { authorization: `Bearer ${secret}` } : {});
  try {
    globalThis.process.env.CRON_SECRET = 'scheduler-secret';
    await site(async (request, calls) => {
      assert.equal((await scheduled(request)).status, 401);
      assert.equal((await scheduled(request, 'wrong')).status, 401);
      assert.equal((await request(path, 'O')).status, 401);
      assert.equal(calls.length, 0);
      const accepted = await scheduled(request, 'scheduler-secret');
      assert.equal(accepted.status, 200);
      assert.equal(accepted.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await accepted.json(), { ok: true });
      assert.deepEqual(calls.map((call) => [call.name, call.body.account]), [['st_play_tables', '00000000-0000-0000-0000-000000000000']]);
      delete globalThis.process.env.CRON_SECRET;
      assert.equal((await scheduled(request, 'undefined')).status, 401);
      globalThis.process.env.CRON_SECRET = 'scheduler-secret';
    });
    for (const options of [{ fail: true }, { smart: false }]) {
      const logged = [];
      const original = globalThis.console.error;
      globalThis.console.error = (...args) => { logged.push(args.join(' ')); };
      try {
        await site(async (request) => { assert.equal((await scheduled(request, 'scheduler-secret')).status, 503); }, options);
      } finally { globalThis.console.error = original; }
      assert.equal(logged.length, 1);
      assert.match(logged[0], /keep-active/);
      assert.doesNotMatch(logged[0], /scheduler-secret|bbbbbb/);
    }
  } finally {
    if (previous === undefined) delete globalThis.process.env.CRON_SECRET; else globalThis.process.env.CRON_SECRET = previous;
  }
});
