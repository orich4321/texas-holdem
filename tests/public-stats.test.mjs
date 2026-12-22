import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../apps/server/src/http-app.ts';
import { RoomRepository } from '../apps/server/src/persistence/room-repository.ts';
import { withHistoricalStats, buildPublicStats } from '../apps/server/src/persistence/public-stats.ts';

test('public standings count each game once and separate winnings, reloads and jackpot transfers', async () => {
  const row = {
    name: 'A', person: 1, game: 1, gameHands: 12, dealt: 12, played: new Date(),
    initial: 5000, extra: 1000, rebuys: 1, cashout: 5808, fees: 12, prize: 200,
    wins: 4, showdowns: 2, showdownWins: 1, folds: 5, paid: 4500, biggest: 2000,
    accountId: 'private', holeCards: ['private'],
  };
  let reads = 0;
  const roomRepository = new RoomRepository({ $queryRaw: async () => {
    reads++;
    if (reads === 1) throw new Error('private');
    return [row, { ...row, name: 'B', person: 2, cashout: 5200 },
      { ...row, game: 2, gameHands: 8, dealt: 6, cashout: 6300, fees: 6, prize: 0 }];
  } });
  const server = createApp({ roomRepository }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/stats';
    const unavailable = await globalThis.fetch(url);
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await unavailable.text(), /private/);
    const [one, two] = await Promise.all([globalThis.fetch(url), globalThis.fetch(url)]);
    assert.equal(reads, 2);
    assert.match(one.headers.get('cache-control'), /public/);
    const stats = await one.json();
    assert.deepEqual(await two.json(), stats);
    assert.doesNotMatch(JSON.stringify(stats), /private|accountId|holeCards|person/);
    assert.equal(stats.games, 4);
    assert.equal(stats.hands, 130);
    const a = stats.players.find(player => player.name === 'A');
    assert.equal(a.name, 'A');
    assert.equal(a.hands, 18);
    assert.equal(a.profit, 10.8);
    assert.equal(a.buyIn, 1200);
    assert.equal(a.toOthers, 38);
    assert.deepEqual(a.trend, [-19.2, 30]);
    assert.equal(a.biggest, 200);
    assert.equal(a.bestStreak, 1);
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('historical totals are balanced and exclude any games already present in the current database', () => {
  const archive = withHistoricalStats([]);
  const result = buildPublicStats(archive);
  assert.equal(result.games, 2);
  assert.equal(result.hands, 110);
  assert.equal(result.players.reduce((sum, player) => sum + player.profit, 0), 0);
  assert.equal(withHistoricalStats([archive[0]]).filter(row => row.game === archive[0].game).length, 1);
  const oshri = result.players.find(player => player.name === 'אושרי');
  assert.equal(oshri.games, 2);
  assert.equal(oshri.profit, 507);
  const dvir = result.players.find(player => player.name === 'דביר');
  assert.equal(dvir.games, 2);
  assert.equal(dvir.profit, 1092);
});
