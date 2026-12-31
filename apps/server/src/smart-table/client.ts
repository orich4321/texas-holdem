/**
 * Server-side bridge to the physical smart table's cloud copy.
 *
 * The table itself (a Raspberry Pi) stays the only authority over cards and chips. This client proves
 * itself with a revocable bridge token that never reaches a browser, and every call names the account
 * that this server has already authenticated.
 */
import { projectSmartTable, smartTableSeatAccounts, type SmartTableAction, type SmartTableState } from './view.js';

const TIMEOUT_MS = 6_000;
const GAMES_CACHE_MS = 30_000;
const DIRECTORY_CACHE_MS = 10 * 60_000;
const NO_ACCOUNT = '00000000-0000-0000-0000-000000000000';

export type SmartTableSummary = Readonly<{ id: string; name: string; stack: number; handNumber: number; yourTurn: boolean; live: boolean }>;
export type SmartTableGame = Readonly<{
  id: string; name: string; played: string; hands: number; maxDealt: number;
  players: readonly Readonly<{
    accountId: string; name: string; dealt: number; folds: number; showdowns: number; showdownWins: number;
    wins: number; paid: number; biggest: number; buyIns: number; extra: number; rebuys: number; cashout: number;
  }>[];
}>;
export type DirectoryAccount = Readonly<{ id: string; displayName: string; username: string | null }>;

export class SmartTableForbidden extends Error {}

export class SmartTableClient {
  private readonly endpoint: string;
  private gamesCache?: { until: number; request: Promise<SmartTableGame[]> };
  private directorySyncedAt = -Infinity;

  constructor(
    url: string,
    private readonly publishableKey: string,
    private readonly bridgeToken: string,
    private readonly directory: () => Promise<readonly DirectoryAccount[]>,
    private readonly httpFetch: typeof fetch = (...args) => fetch(...args),
  ) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(parsed.hostname)) throw new Error('Smart table URL must use HTTPS');
    if (bridgeToken.length < 32) throw new Error('Smart table bridge token is too short');
    this.endpoint = `${parsed.origin}/rest/v1/rpc/`;
  }

  private async rpc(name: string, body: Record<string, unknown>): Promise<unknown> {
    const response = await this.httpFetch(this.endpoint + name, {
      method: 'POST',
      headers: { apikey: this.publishableKey, 'content-type': 'application/json' },
      body: JSON.stringify({ token: this.bridgeToken, ...body }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const code = (await response.json().catch(() => null) as { code?: unknown } | null)?.code;
      if (code === '42501') throw new SmartTableForbidden('No remote seat for this account');
      throw new Error(`Smart table call failed: ${name} (${response.status})`);
    }
    return response.json();
  }

  async tables(account: string): Promise<SmartTableSummary[]> {
    return await this.rpc('st_play_tables', { account }) as SmartTableSummary[];
  }

  /** One small read that reaches the database: it checks the bridge token and finds no seats for the nil account. */
  async keepActive(): Promise<void> {
    await this.rpc('st_play_tables', { account: NO_ACCOUNT });
  }

  /** Null when the account has no seat at this table. `view` is omitted while the revision is unchanged. */
  async state(account: string, sid: string, knownRevision: number | null, request: string | null): Promise<SmartTableState | null> {
    return projectSmartTable(sid, await this.rpc('st_play_state', { account, sid, known_revision: knownRevision, request }));
  }

  async seatAccounts(account: string, sid: string): Promise<{ seat: number; accountId: string }[] | null> {
    const raw = await this.rpc('st_play_state', { account, sid, known_revision: null, request: null });
    return raw === null ? null : smartTableSeatAccounts(raw);
  }

  async act(account: string, sid: string, request: string, expectedRevision: number, input: SmartTableAction): Promise<'pending' | 'accepted' | 'rejected' | 'stale'> {
    return await this.rpc('st_play_action', {
      account, sid, request, expected_revision: expectedRevision, action: input.action, amount: input.amount ?? null,
    }) as 'pending' | 'accepted' | 'rejected' | 'stale';
  }

  games(): Promise<SmartTableGame[]> {
    if (this.gamesCache && this.gamesCache.until > Date.now()) return this.gamesCache.request;
    const request = this.rpc('st_play_games', {}) as Promise<SmartTableGame[]>;
    const entry = { until: Date.now() + GAMES_CACHE_MS, request };
    this.gamesCache = entry;
    request.catch(() => { if (this.gamesCache === entry) this.gamesCache = undefined; });
    return request;
  }

  /** The dealer picks people from this list. Only names and ids are shared, and never test accounts. */
  async syncDirectory(force = false): Promise<void> {
    if (!force && Date.now() - this.directorySyncedAt < DIRECTORY_CACHE_MS) return;
    const previous = this.directorySyncedAt;
    this.directorySyncedAt = Date.now();
    try {
      const accounts = await this.directory();
      if (accounts.length) await this.rpc('st_play_sync_accounts', { accounts });
    } catch (error) {
      this.directorySyncedAt = previous;
      throw error;
    }
  }
}
