'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { googleLoginPath, SERVER_URL } from '../../account-api';
import { PlayerNumbers, SourceTabs, type Player } from '../league';

type Source = 'all' | 'online' | 'table';
type MyNumbers = Record<Source, Player | null> & { tableEnabled: boolean; tableUnavailable: boolean };

export function MyStats() {
  const [numbers, setNumbers] = useState<MyNumbers>();
  const [source, setSource] = useState<Source>('all');
  const [problem, setProblem] = useState<'auth' | 'failed'>();
  useEffect(() => {
    const controller = new AbortController();
    void fetch(SERVER_URL + '/auth/stats', { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (response.status === 401) { setProblem('auth'); return; }
        if (!response.ok) throw new Error();
        setNumbers(await response.json() as MyNumbers);
      }).catch(() => { if (!controller.signal.aborted) setProblem('failed'); });
    return () => controller.abort();
  }, []);

  let content: ReactNode = <p role="status">טוענים את המשחקים שלכם…</p>;
  const player = numbers?.[source];
  if (problem === 'auth') content = <a className="league-login" href={googleLoginPath('/stats/me')}>התחברות עם Google</a>;
  else if (problem) content = <p role="alert">טעינת הנתונים נכשלה. נסו לרענן את הדף.</p>;
  else if (numbers) content = <>
    {numbers.tableEnabled && <SourceTabs source={source} choose={setSource} />}
    {numbers.tableUnavailable && <p role="status">נתוני השולחן הפיזי לא זמינים כרגע.</p>}
    {player ? <PlayerNumbers key={source} player={player} /> : <p>{source === 'table' ? 'עדיין אין משחקים שהסתיימו בשולחן הפיזי עם החשבון שלכם.' : 'עדיין אין משחקים שהסתיימו.'}</p>}
  </>;

  return <main className="league" dir="rtl">
    <header className="league-head league-wrap">
      <Link className="league-mark" href="/" dir="ltr"><span aria-hidden="true">♠</span> HOLD’EM</Link>
      <nav><Link href="/stats">דירוג השחקנים</Link><Link href="/history">היסטוריה</Link></nav>
      <Link className="league-home" href="/">חזרה לבית <span aria-hidden="true">←</span></Link>
    </header>
    <section className="league-wrap league-me"><h1>הסטטיסטיקות שלי</h1>{content}</section>
  </main>;
}
