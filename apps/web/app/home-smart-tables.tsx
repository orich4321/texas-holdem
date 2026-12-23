'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { loadSmartTables, type SmartTableSummary } from './smart-table-api';

/** Seats a dealer has opened for this account at the physical table. Renders nothing when there are none. */
export function HomeSmartTables({ accountId, networkActive }: { accountId: string; networkActive: boolean }) {
  const [tables, setTables] = useState<SmartTableSummary[]>([]);
  useEffect(() => {
    if (!networkActive) return;
    const controller = new AbortController();
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      void loadSmartTables(controller.signal).then(setTables).catch(() => { /* Online games stay usable without the table. */ });
    };
    load();
    const timer = globalThis.setInterval(load, 15_000);
    document.addEventListener('visibilitychange', load);
    return () => { controller.abort(); globalThis.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [accountId, networkActive]);

  if (!tables.length) return null;
  return <section className="home-active-games" aria-labelledby="home-smart-tables-title">
    <div className="home-active-games-heading"><strong id="home-smart-tables-title">המקום שלכם בשולחן הפיזי</strong><small>משחקים מרחוק</small></div>
    <div className="home-active-games-list">{tables.map((table) => <div className="home-active-game" key={table.id}>
      <Link className="home-active-game-link" href={`/table/${encodeURIComponent(table.id)}`}>
        <span><strong>{table.name}</strong><small>{table.live ? table.yourTurn ? 'התור שלכם עכשיו' : `יד ${table.handNumber}` : 'השולחן לא מחובר כרגע'} · {table.stack.toLocaleString('he-IL')} צ׳יפים</small></span>
        <b className="home-active-game-enter">לשולחן ←</b>
      </Link>
    </div>)}</div>
  </section>;
}
