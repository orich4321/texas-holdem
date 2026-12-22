/** Settled game aggregates captured from the old Frankfurt database.
 * Values are in tenths of a chip. No private cards or credentials are retained.
 * Room IDs make the snapshot auditable and prevent double-counting after migration.
 */
export const historicalStats = [
  {game:'ef76ab1d-b583-4cd8-b95d-7a628f14a8a4', played:'2026-09-26T20:15:43.391Z', gameHands:58, name:'אורי', dealt:58, folds:37, wins:17, showdowns:17, showdownWins:13, paid:19400, biggest:3400, initial:3000, cashout:4930, extra:0, rebuys:0},
  {game:'ef76ab1d-b583-4cd8-b95d-7a628f14a8a4', played:'2026-09-26T20:15:43.391Z', gameHands:58, name:'איתם', dealt:46, folds:25, wins:15, showdowns:13, showdownWins:7, paid:26750, biggest:5730, initial:3000, cashout:0, extra:3000, rebuys:1},
  {game:'ef76ab1d-b583-4cd8-b95d-7a628f14a8a4', played:'2026-09-26T20:15:43.391Z', gameHands:58, name:'דביר', dealt:57, folds:32, wins:14, showdowns:17, showdownWins:6, paid:19350, biggest:2700, initial:3000, cashout:0, extra:4000, rebuys:2},
  {game:'ef76ab1d-b583-4cd8-b95d-7a628f14a8a4', played:'2026-09-26T20:15:43.391Z', gameHands:58, name:'זיו', dealt:58, folds:35, wins:16, showdowns:14, showdownWins:7, paid:50590, biggest:11800, initial:3000, cashout:14070, extra:0, rebuys:0},
  {game:'a958a43e-8e3b-4ccf-bd66-38bdb46e5971', played:'2026-09-28T20:05:25.262Z', gameHands:52, name:'אביתר', dealt:52, folds:45, wins:7, showdowns:6, showdownWins:6, paid:13110, biggest:3050, initial:3000, cashout:6400, extra:0, rebuys:0},
  {game:'a958a43e-8e3b-4ccf-bd66-38bdb46e5971', played:'2026-09-28T20:05:25.262Z', gameHands:52, name:'אורי', dealt:52, folds:35, wins:13, showdowns:7, showdownWins:3, paid:16410, biggest:3350, initial:3000, cashout:2520, extra:3000, rebuys:1},
  {game:'a958a43e-8e3b-4ccf-bd66-38bdb46e5971', played:'2026-09-28T20:05:25.262Z', gameHands:52, name:'אושרי', dealt:41, folds:29, wins:8, showdowns:6, showdownWins:2, paid:18410, biggest:6500, initial:3000, cashout:0, extra:3000, rebuys:1},
  {game:'a958a43e-8e3b-4ccf-bd66-38bdb46e5971', played:'2026-09-28T20:05:25.262Z', gameHands:52, name:'איתם', dealt:41, folds:28, wins:8, showdowns:10, showdownWins:5, paid:19110, biggest:5800, initial:3000, cashout:0, extra:3000, rebuys:1},
  {game:'a958a43e-8e3b-4ccf-bd66-38bdb46e5971', played:'2026-09-28T20:05:25.262Z', gameHands:52, name:'דביר הצדיק שהשם מצדיק', dealt:52, folds:35, wins:13, showdowns:12, showdownWins:8, paid:51550, biggest:13070, initial:3000, cashout:20920, extra:0, rebuys:0},
  {game:'a958a43e-8e3b-4ccf-bd66-38bdb46e5971', played:'2026-09-28T20:05:25.262Z', gameHands:52, name:'פריד', dealt:51, folds:38, wins:7, showdowns:6, showdownWins:0, paid:11080, biggest:2600, initial:3000, cashout:4160, extra:7000, rebuys:3},
] as const;
