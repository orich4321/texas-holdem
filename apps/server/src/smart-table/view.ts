/** Allow-list projection of the smart table's state. Unknown fields never pass through to a browser. */
type Json = Record<string, unknown>;
export type SmartTableAction = Readonly<{ action: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in'; amount?: number }>;
export type SmartTableSeat = Readonly<{
  seat: number; name: string; stack: number; buyIns: number; remote: boolean; sittingOut: boolean;
  inHand: boolean; folded: boolean; bet: number; scanned: number; won: number; cards: readonly string[];
}>;
export type SmartTableView = Readonly<{
  id: string; name: string; status: 'open' | 'ended'; smallBlind: number; bigBlind: number;
  yourSeat: number; yourCards: readonly string[];
  legal: Readonly<{ check: boolean; call: number; raise: boolean; minRaiseTo: number; maxRaiseTo: number; allIn: boolean }> | null;
  players: readonly SmartTableSeat[];
  hand: Readonly<{
    number: number; street: string; board: readonly string[]; pot: number; currentBet: number; awaitingBoard: number;
    actor: number | null; button: number; smallBlindSeat: number; bigBlindSeat: number;
    lastAction: Readonly<{ seat: number; action: string; amount: number; to: number; street: string }> | null;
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
  const actions = list(hand?.actions);
  const last = actions.length ? record(actions.at(-1)) : null;
  const running = hand && hand.street !== 'cancelled';
  return {
    ...result,
    view: {
      id, name: text(state.name), status: state.status === 'ended' ? 'ended' : 'open',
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
          cards: showdown && !folded.has(seat) ? cards(record(hand?.holes)[seat]).slice(0, 2) : [],
        };
      }).sort((a, b) => a.seat - b.seat),
      hand: hand ? {
        number: chips(hand.number), street: text(hand.street), board: cards(hand.board).slice(0, 5),
        pot: chips(hand.pot), currentBet: chips(hand.current_bet), awaitingBoard: chips(hand.awaiting_board),
        actor: typeof hand.actor === 'string' ? Number(hand.actor) : null, button: Number(hand.button),
        smallBlindSeat: Number(hand.sb), bigBlindSeat: Number(hand.bb),
        lastAction: last ? { seat: Number(last.seat), action: text(last.action), amount: chips(last.amount), to: chips(last.to), street: text(last.street) } : null,
      } : null,
    },
  };
}
