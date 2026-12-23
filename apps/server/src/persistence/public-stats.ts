import type { PrismaClient } from '@prisma/client';
import { historicalStats } from './historical-stats.js';

// One row per player and completed game. Monetary fields are integer tenths.
// SQL keeps the settlement JSON, private cards and account identifiers in Postgres.
export type GameRow = {
  person: string | number;
  game: string | number;
  played: Date;
  gameHands: number;
  name: string;
  dealt: number;
  wins: number;
  folds: number;
  showdowns: number;
  showdownWins: number;
  paid: number;
  biggest: number;
  initial: number;
  extra: number;
  cashout: number;
  rebuys: number;
  fees: number;
  prize: number;
};

function summarizePlayer(rows: GameRow[]) {
  const sum = (read: (row: GameRow) => number) => rows.reduce((total, row) => total + read(row), 0);
  const net = (row: GameRow) => row.cashout - row.initial - row.extra;
  const pokerNet = (row: GameRow) => net(row) + row.fees - row.prize;
  let streak = 0;
  let bestStreak = 0;
  let best = -Infinity;
  let worst = Infinity;
  let biggest = 0;
  const trend = [];
  for (const row of rows) {
    const result = net(row);
    streak = result > 0 ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
    best = Math.max(best, result);
    worst = Math.min(worst, result);
    biggest = Math.max(biggest, row.biggest);
    trend.push(result / 10);
  }
  return {
    name: rows[0].name,
    games: rows.length,
    hands: sum(row => row.dealt),
    wins: sum(row => row.wins),
    folds: sum(row => row.folds),
    showdowns: sum(row => row.showdowns),
    showdownWins: sum(row => row.showdownWins),
    profitable: sum(row => Number(net(row) > 0)),
    bestStreak, best: best / 10, worst: worst / 10, trend,
    buyIn: sum(row => row.initial + row.extra) / 10,
    extra: sum(row => row.extra) / 10,
    rebuys: sum(row => row.rebuys),
    profit: sum(net) / 10,
    grossWins: sum(row => Math.max(0, net(row))) / 10,
    losses: sum(row => Math.max(0, -net(row))) / 10,
    toOthers: sum(row => Math.max(0, -pokerNet(row))) / 10,
    pots: sum(row => row.paid) / 10,
    biggest: biggest / 10,
    fees: sum(row => row.fees) / 10,
    prize: sum(row => row.prize) / 10,
  };
}

export function buildPublicStats(rows: GameRow[]) {
  const players = new Map<string | number, GameRow[]>();
  const games = new Map<string | number, number>();
  let totalPaid = 0;
  for (const row of rows) {
    const history = players.get(row.person) ?? [];
    history.push(row);
    players.set(row.person, history);
    games.set(row.game, row.gameHands);
    totalPaid += row.paid;
  }
  return {
    games: games.size,
    hands: [...games.values()].reduce((total, count) => total + count, 0),
    pots: totalPaid / 10,
    firstGame: rows[0]?.played ?? null,
    lastGame: rows.at(-1)?.played ?? null,
    players: [...players.values()].map(summarizePlayer).sort((a, b) => b.profit - a.profit || b.hands - a.hands),
  };
}

/** The league counts games of four or more. A player's own page counts every game they were dealt into. */
export async function readStatRows(db: PrismaClient, accountId: string | null = null): Promise<GameRow[]> {
  const minimumPlayers = accountId ? 2 : 4;
  // Qualify rooms by actual simultaneous deals, including short games. Lobby
  // visitors don't count. Combine split and side pot payouts before counting wins.
  const rows = await db.$queryRaw<GameRow[]>`
    WITH completed AS (
      SELECT id, "createdAt" AS played
      FROM "Room"
      WHERE status = 'COMPLETED' AND "finalSummaryVisible"
        AND (${accountId}::uuid IS NULL OR EXISTS (SELECT 1 FROM "Player" own
          WHERE own."roomId" = "Room".id AND own."accountId" = ${accountId}::uuid))
    ), deals AS (
      SELECT s."roomId" AS room, s.id AS hand, p.id AS player,
        COALESCE(p."accountId", p.id) AS person,
        COALESCE(a."displayName", p."displayName") AS name,
        (a."directoryVisibleToAccountId" IS NOT NULL
          OR lower(trim(a."displayName")) IN ('טסט','בדיקה','test','testing')
          OR lower(trim(p."displayName")) IN ('טסט','בדיקה','test','testing')) IS TRUE AS test,
        (entry->>'seatNumber')::int AS seat,
        COALESCE((entry->>'folded')::boolean, false) AS folded
      FROM completed c JOIN "Settlement" s ON s."roomId" = c.id
      CROSS JOIN LATERAL jsonb_array_elements(s.result->'players') entry
      JOIN "Player" p ON p."roomId" = c.id AND p.id = (entry->>'playerId')::uuid
      LEFT JOIN "Account" a ON a.id = p."accountId"
      WHERE jsonb_array_length(entry->'holeCards') = 2
    ), hands AS (
      SELECT room, hand, count(DISTINCT person) AS seated,
        count(*) FILTER (WHERE NOT folded) AS contenders, bool_or(test) AS test
      FROM deals GROUP BY room, hand
    ), games AS (
      SELECT room, count(*)::int AS hand_count
      FROM hands GROUP BY room HAVING max(seated) >= ${minimumPlayers}::int AND NOT bool_or(test)
    ), shares AS (
      SELECT s.id AS hand, (pay->>'seatNumber')::int AS seat,
        round(sum((pay->>'amount')::numeric)*10)::bigint AS units
      FROM games g JOIN "Settlement" s ON s."roomId" = g.room
      CROSS JOIN LATERAL jsonb_array_elements(s.result->'pots') pot
      CROSS JOIN LATERAL jsonb_array_elements(pot->'payouts') pay
      GROUP BY s.id, (pay->>'seatNumber')::int
    ), results AS (
      SELECT d.room, d.player, d.person, d.name,
        count(*)::int AS dealt,
        count(*) FILTER (WHERE d.folded)::int AS folds,
        count(*) FILTER (WHERE h.contenders >= 2 AND NOT d.folded)::int AS showdowns,
        count(*) FILTER (WHERE h.contenders >= 2 AND s.units > 0)::int AS showdown_wins,
        count(*) FILTER (WHERE s.units > 0)::int AS wins,
        COALESCE(sum(s.units), 0)::float8 AS paid,
        COALESCE(max(s.units), 0)::float8 AS biggest
      FROM deals d JOIN games g ON g.room = d.room
      JOIN hands h ON h.hand = d.hand
      LEFT JOIN shares s ON s.hand = d.hand AND s.seat = d.seat
      GROUP BY d.room, d.player, d.person, d.name
    ), reloads AS (
      SELECT "playerId" AS player, sum(amount)*10 AS units, count(*)::int AS times
      FROM "ChipAdjustment" JOIN games ON room = "roomId"
      WHERE status='APPLIED' GROUP BY "playerId"
    ), jackpot AS (
      SELECT (payment->>'playerId')::uuid AS player,
        sum((payment->>'amountUnits')::int) FILTER (WHERE kind='in') AS fees,
        sum((payment->>'amountUnits')::int) FILTER (WHERE kind='out') AS prize
      FROM "JackpotHand" j JOIN games ON room = j."roomId"
      CROSS JOIN LATERAL (VALUES ('in',j.contributions), ('out',j.payouts)) AS ledger(kind,entries)
      CROSS JOIN LATERAL jsonb_array_elements(entries) payment
      GROUP BY (payment->>'playerId')::uuid
    )
    SELECT r.person::text AS person, c.id::text AS game,
      c.played AS played, g.hand_count AS "gameHands", r.name, r.dealt, r.wins, r.folds,
      r.showdowns, r.showdown_wins AS "showdownWins", r.paid, r.biggest,
      (p."initialStack" * 10)::float8 AS initial, round(p."currentStack" * 10)::float8 AS cashout,
      COALESCE(b.units,0)::float8 AS extra, COALESCE(b.times,0) AS rebuys,
      COALESCE(j.fees,0)::float8 AS fees, COALESCE(j.prize,0)::float8 AS prize
    FROM results r JOIN games g ON g.room = r.room JOIN completed c ON c.id = g.room
    JOIN "Player" p ON p.id = r.player
    LEFT JOIN reloads b ON b.player = p.id LEFT JOIN jackpot j ON j.player = p.id
    ORDER BY c.played, c.id, r.person
  `;
  const complete = withHistoricalStats(rows);
  return accountId ? complete.filter(row => row.person === accountId) : complete;
}

/** Everything about one player, across whichever games are passed in. */
export function buildPlayerStats(rows: GameRow[]) {
  return rows.length ? summarizePlayer(rows) : null;
}

export function withHistoricalStats(rows: GameRow[]): GameRow[] {
  const existingGames = new Set(rows.map(row => String(row.game)));
  // Confirmed player matches across the anonymous and Google-account eras.
  // Match immutable account IDs so later display-name edits keep the history.
  const identities: Record<string, { id: string; label: string }> = {
    'אורי': { id: 'ebe07a43-11a8-47f7-8fb4-18e56ea071f1', label: 'אורי' },
    'איתם': { id: '3be41d90-bb46-4193-91c7-662f368df4ce', label: 'איתם' },
    'אושרי': { id: '02294286-a42b-4a08-bbce-d63a0f133713', label: 'אושרי' },
    'זיו': { id: '02294286-a42b-4a08-bbce-d63a0f133713', label: 'אושרי' },
    'אביתר': { id: 'd9aed080-ca67-4bf6-8e59-80eaf0bde734', label: 'ברטולי ויצו' },
    'דביר': { id: '28a62081-a235-4e66-b08c-7aef7aca4fce', label: 'דביר' },
    'דביר הצדיק שהשם מצדיק': { id: '28a62081-a235-4e66-b08c-7aef7aca4fce', label: 'דביר' },
  };
  const archived = historicalStats
    .filter(row => !existingGames.has(row.game))
    .map(row => {
      const match = identities[row.name];
      return {
        ...row,
        name: match ? rows.find(current => current.person === match.id)?.name ?? match.label : row.name,
        person: match?.id ?? 'archive:' + row.name,
        played: new Date(row.played),
        fees: 0,
        prize: 0,
      };
    });
  return [...archived, ...rows].sort((a, b) => a.played.getTime() - b.played.getTime());
}
