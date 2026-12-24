import { SERVER_URL } from './account-api';

export type SmartTableSummary = { id: string; name: string; stack: number; handNumber: number; yourTurn: boolean; live: boolean };
export type SmartTableSeat = {
  seat: number; name: string; stack: number; buyIns: number; remote: boolean; sittingOut: boolean;
  inHand: boolean; folded: boolean; bet: number; scanned: number; won: number; cards: string[];
};
export type SmartTablePot = { amount: number; eligible: number[]; payouts: { seat: number; amount: number }[]; winningCards: string[] };
export type SmartTableView = {
  id: string; name: string; status: 'open' | 'ended'; createdAt: string | null; handCount: number; smallBlind: number; bigBlind: number; yourSeat: number; yourCards: string[];
  legal: { check: boolean; call: number; raise: boolean; minRaiseTo: number; maxRaiseTo: number; allIn: boolean } | null;
  players: SmartTableSeat[];
  hand: {
    number: number; street: string; board: string[]; pot: number; currentBet: number; awaitingBoard: number; actor: number | null;
    button: number; smallBlindSeat: number; bigBlindSeat: number;
    actions: { index: number; street: string; seat: number; action: string; amount: number; to: number; opening: boolean }[];
    pots: SmartTablePot[]; returned: { seat: number; amount: number }[];
  } | null;
};
export type SmartTableState = {
  revision: number; live: boolean; remote: boolean; request: 'pending' | 'accepted' | 'rejected' | null;
  requestError: string | null; view?: SmartTableView;
};
export type SmartTableAction = { action: 'fold' | 'check' | 'call' | 'all_in' } | { action: 'bet' | 'raise'; amount: number };

export async function loadSmartTables(signal?: AbortSignal): Promise<SmartTableSummary[]> {
  const response = await globalThis.fetch(`${SERVER_URL}/smart-table/tables`, { credentials: 'include', cache: 'no-store', signal });
  if (response.status === 404) return [];
  const body = await response.json() as { tables?: unknown };
  if (!response.ok || !Array.isArray(body.tables)) throw new Error('Smart tables unavailable');
  return body.tables as SmartTableSummary[];
}

export class SmartTableError extends Error {
  constructor(readonly status: number) { super(`Smart table ${status}`); }
}

export async function loadSmartTable(id: string, revision: number | undefined, request: string | undefined, signal?: AbortSignal): Promise<SmartTableState> {
  const query = new URLSearchParams();
  if (revision !== undefined) query.set('revision', String(revision));
  if (request) query.set('request', request);
  const response = await globalThis.fetch(`${SERVER_URL}/smart-table/tables/${encodeURIComponent(id)}?${query}`, { credentials: 'include', cache: 'no-store', signal });
  if (!response.ok) throw new SmartTableError(response.status);
  return await response.json() as SmartTableState;
}

/** 'stale' means the table moved on, or is offline, so nothing was played. */
export async function sendSmartTableAction(id: string, requestId: string, expectedRevision: number, action: SmartTableAction): Promise<'pending' | 'accepted' | 'rejected' | 'stale'> {
  const response = await globalThis.fetch(`${SERVER_URL}/smart-table/tables/${encodeURIComponent(id)}/actions`, {
    method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...action, requestId, expectedRevision }),
  });
  if (response.status !== 202 && response.status !== 409) throw new SmartTableError(response.status);
  return (await response.json() as { status: 'pending' | 'accepted' | 'rejected' | 'stale' }).status;
}

/** Profile pictures by seat. Only seats linked to an account have one. */
export async function loadSmartTableAvatars(id: string, signal?: AbortSignal): Promise<Record<number, string>> {
  const response = await globalThis.fetch(`${SERVER_URL}/smart-table/tables/${encodeURIComponent(id)}/avatars`, { credentials: 'include', signal });
  if (!response.ok) throw new SmartTableError(response.status);
  const { avatars } = await response.json() as { avatars: { seat: number; avatarDataUrl: string }[] };
  return Object.fromEntries(avatars.map(({ seat, avatarDataUrl }) => [seat, avatarDataUrl]));
}
