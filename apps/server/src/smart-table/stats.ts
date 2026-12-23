/** Online and physical games in one set of statistics. A person is their account, never their name. */
import { buildPlayerStats, buildPublicStats, type GameRow } from '../persistence/public-stats.js';
import type { RoomRepository } from '../persistence/room-repository.js';
import type { SmartTableClient, SmartTableGame } from './client.js';

export type StatsSource = 'all' | 'online' | 'table';
export const isStatsSource = (value: unknown): value is StatsSource => value === 'all' || value === 'online' || value === 'table';
const LEAGUE_MINIMUM_PLAYERS = 4;

/** Monetary fields become integer tenths, as in the online rows. */
export function tableRows(games: readonly SmartTableGame[]): GameRow[] {
  return games.flatMap((game) => game.players.map((player) => ({
    person: player.accountId, game: `table:${game.id}`, played: new Date(game.played), gameHands: game.hands, name: player.name,
    dealt: player.dealt, wins: player.wins, folds: player.folds, showdowns: player.showdowns, showdownWins: player.showdownWins,
    paid: player.paid * 10, biggest: player.biggest * 10, initial: (player.buyIns - player.extra) * 10,
    extra: player.extra * 10, cashout: player.cashout * 10, rebuys: player.rebuys, fees: 0, prize: 0,
  })));
}

const byDate = (rows: GameRow[]) => rows.sort((a, b) => a.played.getTime() - b.played.getTime());

/** An unreachable table never takes the online statistics down with it. */
async function finishedGames(smartTable: SmartTableClient | undefined): Promise<{ games: SmartTableGame[]; tableUnavailable: boolean }> {
  if (!smartTable) return { games: [], tableUnavailable: false };
  try { return { games: await smartTable.games(), tableUnavailable: false }; }
  catch { console.error('Smart table statistics are unavailable'); return { games: [], tableUnavailable: true }; }
}

export async function publicStats(rooms: RoomRepository, smartTable: SmartTableClient | undefined, source: StatsSource) {
  const [online, table] = await Promise.all([
    source === 'table' ? [] : rooms.getPublicStatRows(),
    source === 'online' ? { games: [], tableUnavailable: false } : finishedGames(smartTable),
  ]);
  const rows = byDate([...online, ...tableRows(table.games.filter((game) => game.maxDealt >= LEAGUE_MINIMUM_PLAYERS))]);
  return { ...buildPublicStats(rows), source, tableEnabled: Boolean(smartTable), tableUnavailable: table.tableUnavailable };
}

export async function personalStats(rooms: RoomRepository, smartTable: SmartTableClient | undefined, accountId: string) {
  const [online, finished] = await Promise.all([rooms.getStatRowsForAccount(accountId), finishedGames(smartTable)]);
  const table = byDate(tableRows(finished.games).filter((row) => row.person === accountId));
  return {
    all: buildPlayerStats(byDate([...online, ...table])), online: buildPlayerStats(online), table: buildPlayerStats(table),
    tableEnabled: Boolean(smartTable), tableUnavailable: finished.tableUnavailable,
  };
}

export async function tableHistory(smartTable: SmartTableClient | undefined, accountId: string) {
  const { games, tableUnavailable } = await finishedGames(smartTable);
  return {
    tableUnavailable,
    tableGames: games.flatMap((game) => {
      const own = game.players.find((player) => player.accountId === accountId);
      return own ? [{ id: game.id, name: game.name, createdAt: new Date(game.played).toISOString(), handCount: own.dealt, yourNet: own.cashout - own.buyIns }] : [];
    }),
  };
}
