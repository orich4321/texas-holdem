import http from 'node:http'; import { readFileSync } from 'node:fs';
let fx = 'turn-flop', online = 'turn', posts = [];
const pic = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#46708a"/><circle cx="4.5" cy="4" r="2" fill="#f1d9b5"/></svg>').toString('base64');
const c = (rank, suit) => ({ rank, suit });
const act = (sequence, id, name, action, extra = {}) => ({ sequence, actorPlayerId: id, actorPlayerName: name, action, ...extra });
const seat = (seatNumber, playerId, playerName, stack, currentBet, isFolded = false) => ({ seatNumber, playerId, playerName, stack, currentBet, isFolded, isSittingOut: false });
function game() {
  const base = { sequence: 20, hostPlayerId: 'a', playerId: 'b', street: 'flop', dealerSeat: 1, smallBlindSeat: 2, bigBlindSeat: 3, bigBlind: 10, currentActorSeat: 2, gameStartedAt: '2026-12-24T08:00:00Z', turnDeadlineAt: '2026-12-24T09:00:40Z', timeCardsRemaining: 2,
    communityCards: [c('K', 'diamonds'), c('7', 'diamonds'), c('9', 'clubs')], pot: 370, toCall: 0, raise: { minRaiseTo: 10, maxRaiseTo: 1120, minimumIncrement: 10 }, allInRaiseTo: 1120, holeCards: [c('A', 'spades'), c('K', 'hearts')],
    seats: [seat(1, 'a', 'אורי', 880, 0), seat(2, 'b', 'דביר', 1120, 0), seat(3, 'c', 'איתם', 180, 0), seat(4, 'd', 'שי שמואל', 990, 0, true)], exposedHands: [] };
  if (online === 'call') return { ...base, sequence: 21, pot: 570, toCall: 100, seats: [seat(1, 'a', 'אורי', 780, 100), seat(2, 'b', 'דביר', 1120, 0), seat(3, 'c', 'איתם', 80, 100), base.seats[3]], raise: { minRaiseTo: 200, maxRaiseTo: 1120, minimumIncrement: 100 } };
  if (online === 'wait') return { ...base, sequence: 22, currentActorSeat: 1, raise: undefined, allInRaiseTo: undefined, waitingToCall: 180, pot: 650, seats: [seat(1, 'a', 'אורי', 880, 0), seat(2, 'b', 'דביר', 1020, 100), seat(3, 'c', 'איתם', 0, 180), base.seats[3]] };
  return base;
}
http.createServer(async (q, r) => {
  let b = ''; for await (const x of q) b += x;
  const h = { 'access-control-allow-origin': q.headers.origin ?? '*', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,if-none-match', 'access-control-allow-methods': 'GET,POST,PUT', 'content-type': 'application/json' };
  const send = (s, v) => { r.writeHead(s, h); r.end(JSON.stringify(v)); };
  const u = new URL(q.url, 'http://x');
  if (q.method === 'OPTIONS') return send(204);
  if (u.pathname === '/_set') { fx = u.searchParams.get('fx') ?? fx; online = u.searchParams.get('online') ?? online; if (!u.searchParams.has('keep')) posts = []; return send(200, {}); }
  if (u.pathname === '/_posts') return send(200, posts);
  if (q.method !== 'GET' && !u.pathname.startsWith('/socket.io')) posts.push({ path: u.pathname, body: JSON.parse(b || '{}') });
  if (u.pathname.endsWith('/actions') && u.pathname.startsWith('/smart-table')) return send(202, { status: 'pending' });
  if (u.pathname.startsWith('/smart-table') && u.pathname.endsWith('/avatars')) return send(200, { avatars: [{ seat: 1, avatarDataUrl: pic }, { seat: 2, avatarDataUrl: pic }] });
  if (u.pathname.startsWith('/smart-table/tables/')) { const v = JSON.parse(readFileSync(new URL(`./fx/${fx}.json`, import.meta.url))); return send(200, { ...v, live: true, request: u.searchParams.get('request') ? 'accepted' : null }); }
  if (u.pathname.endsWith('/avatars')) return send(200, { avatars: [{ id: 'a', avatarDataUrl: pic }, { id: 'b', avatarDataUrl: pic }] });
  if (u.pathname.endsWith('/pre-action')) return send(200, { preAction: JSON.parse(b).type ? JSON.parse(b) : null });
  if (/\/rooms\/[^/]+\/game/.test(u.pathname)) return send(200, game());
  if (/\/rooms\/[^/]+$/.test(u.pathname)) return send(200, { joinId: u.pathname.split('/').at(-1), status: 'IN_PROGRESS', isHost: false, isParticipant: true, canStart: false, settings: { initialStack: 1000, smallBlind: 5, bigBlind: 10, maxPlayers: 8 }, host: { displayName: 'אורי' }, players: [] });
  if (u.pathname === '/jackpot') return send(200, { balance: 54.2 });
  return send(404, {});
}).listen(3001);
