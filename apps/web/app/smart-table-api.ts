import { SERVER_URL } from './account-api';

export type SmartTableSummary = { id: string; name: string; stack: number; handNumber: number; yourTurn: boolean; live: boolean };
export type SmartTableSeat = {
  seat: number; name: string; stack: number; buyIns: number; remote: boolean; sittingOut: boolean;
  inHand: boolean; folded: boolean; bet: number; scanned: number; won: number; cards: string[];
};
export type SmartTableView = {
  id: string; name: string; status: 'open' | 'ended'; smallBlind: number; bigBlind: number; yourSeat: number; yourCards: string[];
  legal: { check: boolean; call: number; raise: boolean; minRaiseTo: number; maxRaiseTo: number; allIn: boolean } | null;
  players: SmartTableSeat[];
  hand: {
    number: number; street: string; board: string[]; pot: number; currentBet: number; awaitingBoard: number; actor: number | null;
    button: number; smallBlindSeat: number; bigBlindSeat: number;
    lastAction: { seat: number; action: string; amount: number; to: number; street: string } | null;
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

/** Raise targets are totals for the street. Half, full and double pot count the chips needed to call first. */
export function potRaiseTo(view: SmartTableView, multiplier: number): number {
  const { legal, hand } = view;
  if (!legal || !hand) return 0;
  return Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, hand.currentBet + Math.round((hand.pot + legal.call) * multiplier)));
}
