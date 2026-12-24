import { bestFiveCards } from '../game-lifecycle.js';

/** Allow-list projection of the smart table's state. Unknown fields never pass through to a browser. */
type Json = Record<string, unknown>;
export type SmartTableAction = Readonly<{ action: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in'; amount?: number }>;
export type SmartTableSeat = Readonly<{
  seat: number; name: string; stack: number; buyIns: number; remote: boolean; sittingOut: boolean;
  inHand: boolean; folded: boolean; bet: number; scanned: number; won: number; cards: readonly string[];
}>;
export type SmartTablePot = Readonly<{
  amount: number; eligible: readonly number[]; payouts: readonly Readonly<{ seat: number; amount: number }>[]; winningCards: readonly string[];
}>;
export type SmartTableView = Readonly<{
  id: string; name: string; status: 'open' | 'ended'; createdAt: string | null; handCount: number; smallBlind: number; bigBlind: number;
  yourSeat: number; yourCards: readonly string[];
  legal: Readonly<{ check: boolean; call: number; raise: boolean; minRaiseTo: number; maxRaiseTo: number; allIn: boolean }> | null;
  players: readonly SmartTableSeat[];
  hand: Readonly<{
    number: number; street: string; board: readonly string[]; pot: number; currentBet: number; awaitingBoard: number;
    actor: number | null; button: number; smallBlindSeat: number; bigBlindSeat: number;
    actions: readonly Readonly<{ index: number; street: string; seat: number; action: string; amount: number; to: number; opening: boolean }>[];
    pots: readonly SmartTablePot[]; returned: readonly Readonly<{ seat: number; amount: number }>[];
  }> | null;
}>;
export type SmartTableState = Readonly<{
  revision: number; live: boolean; remote: boolean;
  request: 'pending' | 'accepted' | 'rejected' | null; requestError: string | null; view?: SmartTableView;
}>;

const CARD = /^[2-9TJQKA][cdhs]$/;
const record = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const chips = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
const cards = (value: unknown): string[] => Array.isArray(value) ? value.filter((card): card is string => typeof card === 'string' && CARD.test(card)) : [];
const text = (value: unknown): string => typeof value === 'string' ? value.slice(0, 100) : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

export function parseSmartTableAction(body: unknown): (SmartTableAction & { requestId: string; expectedRevision: number }) | undefined {
  const { action, amount, requestId, expectedRevision } = record(body);
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId)) return undefined;
  if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return undefined;
  if (action === 'bet' || action === 'raise') {
    return typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0 && amount <= 1_000_000_000
      ? { action, amount, requestId, expectedRevision } : undefined;
  }
  if (action !== 'fold' && action !== 'check' && action !== 'call' && action !== 'all_in') return undefined;
  return { action, requestId, expectedRevision };
}

const SUITS = { c: 'clubs', d: 'diamonds', h: 'hearts', s: 'spades' } as const;
type CoreCard = Parameters<typeof bestFiveCards>[0][number];
const coreCard = (code: string): CoreCard => ({ rank: code[0] === 'T' ? '10' : code[0], suit: SUITS[code[1] as keyof typeof SUITS] }) as CoreCard;

function winningHand(hole: readonly string[], board: readonly string[]): string[] {
  const all = [...hole, ...board];
  if (hole.length !== 2 || new Set(all).size !== 7) return [];
  const best = new Set(bestFiveCards(all.map(coreCard)).map((card) => `${card.rank}${card.suit}`));
  return all.filter((code) => { const card = coreCard(code); return best.has(`${card.rank}${card.suit}`); });
}

/** The table keeps one pot per betting level. Levels with the same contenders are one pot to a player. */
function settledPots(hand: Json, shown: ReadonlyMap<number, readonly string[]>, board: readonly string[]): { pots: SmartTablePot[]; returned: { seat: number; amount: number }[] } {
  const pots: { amount: number; eligible: number[]; winners: number[]; payouts: Map<number, number> }[] = [];
  const returned: { seat: number; amount: number }[] = [];
  for (const value of list(hand.pots)) {
    const pot = record(value);
    const amount = chips(pot.amount);
    const winners = list(pot.winners).map(Number);
    if (!amount || !winners.length) continue;
    if (list(pot.contributors).length === 1) { returned.push({ seat: winners[0], amount }); continue; }
    const eligible = list(pot.eligible).map(Number);
    let target = pots.at(-1);
    if (!target || target.eligible.join() !== eligible.join()) pots.push(target = { amount: 0, eligible, winners, payouts: new Map() });
    target.amount += amount;
    // The odd chip goes to the first winners, in the order the table recorded them.
    winners.forEach((seat, index) => target.payouts.set(seat, (target.payouts.get(seat) ?? 0) + Math.floor(amount / winners.length) + (index < amount % winners.length ? 1 : 0)));
  }
  return {
    returned,
    pots: pots.map(({ amount, eligible, winners, payouts }) => ({
      amount, eligible, payouts: [...payouts].map(([seat, won]) => ({ seat, amount: won })),
      winningCards: [...new Set(winners.flatMap((seat) => winningHand(shown.get(seat) ?? [], board)))],
    })),
  };
}

/** Which play account sits in each seat. Used on this server only, to find profile pictures. */
export function smartTableSeatAccounts(raw: unknown): { seat: number; accountId: string }[] {
  return Object.entries(record(record(record(raw).state).players)).flatMap(([seat, value]) => {
    const accountId = record(value).account_id;
    return typeof accountId === 'string' ? [{ seat: Number(seat), accountId }] : [];
  });
}

export function projectSmartTable(id: string, raw: unknown): SmartTableState | null {
  if (raw === null || raw === undefined) return null;
  const source = record(raw);
  const live = source.live === true;
  const remote = source.remote === true;
  const status = source.request;
  const result: SmartTableState = {
    revision: chips(source.revision), live, remote,
    request: status === 'pending' || status === 'accepted' || status === 'rejected' ? status : null,
    requestError: typeof source.requestError === 'string' ? source.requestError.slice(0, 200) : null,
  };
  if (!('state' in source)) return result;

  const state = record(source.state);
  const yourSeat = String(source.seat);
  const hand = Object.keys(record(state.hand)).length ? record(state.hand) : null;
  const folded = new Set(list(hand?.folded).map(String));
  const dealt = new Set(list(hand?.seats).map(String));
  // Other players' cards exist here only after a real showdown, whatever the stored state holds.
  const showdown = hand?.street === 'complete' && [...dealt].filter((seat) => !folded.has(seat)).length > 1;
  const legal = record(source.legal);
  const board = cards(hand?.board).slice(0, 5);
  const shown = new Map(showdown ? [...dealt].filter((seat) => !folded.has(seat)).map((seat) => [Number(seat), cards(record(hand?.holes)[seat]).slice(0, 2)] as const) : []);
  const settled = hand?.street === 'complete' ? settledPots(hand, shown, board) : { pots: [], returned: [] };
  const raisedStreets = new Set(['preflop']); // The blinds are the first bet before the flop.
  const actions = list(hand?.actions).map((value, index) => {
    const action = record(value);
    const street = text(action.street);
    const opening = action.is_raise === true && !raisedStreets.has(street);
    if (action.is_raise === true) raisedStreets.add(street);
    return { index, street, seat: Number(action.seat), action: text(action.action), amount: chips(action.amount), to: chips(action.to), opening };
  });
  const createdAt = typeof state.created_at === 'string' && Number.isFinite(Date.parse(state.created_at)) ? new Date(state.created_at).toISOString() : null;
  const running = hand && hand.street !== 'cancelled';
  return {
    ...result,
    view: {
      id, name: text(state.name), status: state.status === 'ended' ? 'ended' : 'open',
      createdAt, handCount: chips(state.hand_number),
      smallBlind: chips(state.small_blind), bigBlind: chips(state.big_blind),
      yourSeat: Number(yourSeat), yourCards: remote && running ? cards(source.cards).slice(0, 2) : [],
      legal: remote && legal.fold === true ? {
        check: legal.check === true, call: chips(legal.call), raise: legal.raise === true,
        minRaiseTo: chips(legal.min_raise_to), maxRaiseTo: chips(legal.max_raise_to), allIn: legal.all_in === true,
      } : null,
      players: Object.entries(record(state.players)).map(([seat, value]) => {
        const player = record(value);
        return {
          seat: Number(seat), name: text(player.name), stack: chips(player.stack), buyIns: chips(player.buy_ins),
          remote: player.remote === true, sittingOut: player.sit_out === true,
          inHand: dealt.has(seat), folded: folded.has(seat), bet: chips(record(hand?.bets)[seat]),
          scanned: Math.min(2, chips(record(hand?.hole_counts)[seat])), won: chips(record(hand?.awards)[seat]),
          cards: shown.get(Number(seat)) ?? [],
        };
      }).sort((a, b) => a.seat - b.seat),
      hand: hand ? {
        number: chips(hand.number), street: text(hand.street), board,
        pot: chips(hand.pot), currentBet: chips(hand.current_bet), awaitingBoard: chips(hand.awaiting_board),
        actor: typeof hand.actor === 'string' ? Number(hand.actor) : null, button: Number(hand.button),
        smallBlindSeat: Number(hand.sb), bigBlindSeat: Number(hand.bb),
        actions, ...settled,
      } : null,
    },
  };
}
