'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { SERVER_URL } from '../account-api';

export type Player = {
  name: string;
  games: number;
  hands: number;
  wins: number;
  folds: number;
  showdowns: number;
  showdownWins: number;
  profitable: number;
  bestStreak: number;
  best: number;
  worst: number;
  buyIn: number;
  rebuys: number;
  extra: number;
  profit: number;
  grossWins: number;
  losses: number;
  toOthers: number;
  pots: number;
  biggest: number;
  fees: number;
  prize: number;
  trend: number[];
};

type Source = 'all' | 'online' | 'table';
type Stats = {
  source?: Source;
  tableEnabled?: boolean;
  tableUnavailable?: boolean;
  games: number;
  hands: number;
  pots: number;
  firstGame: string | null;
  lastGame: string | null;
  players: Player[];
};

const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jerusalem' });
const number = (value: number) => decimal.format(value);
const signed = (value: number) => (value > 0 ? '+' : '') + number(value);
const tone = (value: number) => value > 0 ? 'gain' : value < 0 ? 'loss' : '';
const percent = (value: number, total: number) => total ? number(100 * value / total) + '%' : '—';
const metrics = {
  profit: { title: 'רווח נטו', read: (p: Player) => p.profit },
  average: { title: 'רווח למשחק', read: (p: Player) => p.profit / p.games },
  perHand: { title: 'רווח ליד', read: (p: Player) => p.profit / p.hands },
  buyIn: { title: 'סך כניסות', read: (p: Player) => p.buyIn },
  toOthers: { title: 'לשחקנים אחרים', read: (p: Player) => p.toOthers },
  wins: { title: 'ידיים שניצח', read: (p: Player) => p.wins },
  winRate: { title: 'אחוז זכייה ביד', read: (p: Player) => 100 * p.wins / p.hands },
  games: { title: 'משחקים', read: (p: Player) => p.games },
  hands: { title: 'ידיים', read: (p: Player) => p.hands },
} as const;
type Metric = keyof typeof metrics;

function MetricValue({ player, metric }: { player: Player; metric: Metric }) {
  const value = metrics[metric].read(player);
  const isProfit = metric === 'profit' || metric === 'average' || metric === 'perHand';
  return <bdi dir="ltr" className={isProfit ? tone(value) : ''}>
    {isProfit ? signed(value) : number(value)}{metric === 'winRate' ? '%' : ''}
  </bdi>;
}

function Emblem({ player }: { player: Player }) {
  const letters = player.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('');
  return <span className="league-chip" aria-hidden="true" data-color={player.name.codePointAt(0)! % 5}>{letters}</span>;
}

function Trend({ player }: { player: Player }) {
  let running = 0;
  const totals = [0, ...player.trend.map(result => running += result)];
  const min = Math.min(...totals);
  const range = Math.max(...totals) - min || 1;
  const points = totals.map((n, i) => (2 + 100 * i / player.games) + ',' + (29 - 26 * (n - min) / range)).join(' ');
  return <svg className={'league-trend ' + tone(player.profit)} viewBox="0 0 104 32" aria-hidden="true">
    <polyline pathLength="1" points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}

function Breakdown({ title, items }: { title: string; items: [string, string][] }) {
  return <section className="league-breakdown"><h3>{title}</h3><dl>
    {items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd dir="ltr">{value}</dd></div>)}
  </dl></section>;
}

export function PlayerNumbers({ player: p }: { player: Player }) {
  const [selected, setSelected] = useState(p.games - 1);
  const max = Math.max(1, ...p.trend.map(Math.abs));
  return <div className="league-details-body">
        <div className="league-net"><span>רווח נטו בצ׳יפים</span><strong><MetricValue player={p} metric="profit" /></strong></div>
        <div className="league-averages">
          <span>משחקים <b>{p.games}</b></span><span>ידיים <b>{number(p.hands)}</b></span>
          <span>למשחק <MetricValue player={p} metric="average" /></span>
          <span>ליד <MetricValue player={p} metric="perHand" /></span>
        </div>
        <section className="league-bars">
          <h3>תוצאה בכל משחק</h3>
          <div dir="ltr">{p.trend.map((n,i) => <button key={i} type="button"
            aria-label={'משחק ' + (i + 1) + ', ' + signed(n)} aria-pressed={selected === i}
            onClick={() => setSelected(i)} onFocus={() => setSelected(i)} onPointerEnter={() => setSelected(i)}>
            <i className={tone(n)} style={{ height: Math.max(2, Math.abs(n) / max * 46) + '%' }} />
          </button>)}</div>
          <p aria-live="polite">משחק {selected + 1} מתוך {p.games} <bdi className={tone(p.trend[selected])} dir="ltr">{signed(p.trend[selected])}</bdi> צ׳יפים</p>
        </section>
        <Breakdown title="מאזן הצ׳יפים" items={[
          ['סך הכניסות כולל תוספות', number(p.buyIn)], ['תוספות צ׳יפים (' + p.rebuys + ')', number(p.extra)],
          ['רווח במשחקים חיוביים', signed(p.grossWins)], ['הפסד במשחקים שליליים', signed(-p.losses || 0)],
          ['לשחקנים אחרים, לפני ג׳קפוט', number(p.toOthers)],
          ['הפקדות לג׳קפוט', number(p.fees)], ['זכיות בג׳קפוט', number(p.prize)],
          ['תשואה על הכניסות', percent(p.profit, p.buyIn)],
        ]} />
        <Breakdown title="ביצועים במשחקים" items={[
          ['משחקים ברווח', p.profitable + ' / ' + p.games], ['אחוז משחקים ברווח', percent(p.profitable,p.games)],
          ['רצף משחקים ברווח', number(p.bestStreak)], ['המשחק הטוב ביותר', signed(p.best)], ['המשחק החלש ביותר', signed(p.worst)],
        ]} />
        <Breakdown title="ידיים וקופות" items={[
          ['ידיים עם זכייה', number(p.wins)], ['אחוז זכייה ביד', percent(p.wins,p.hands)],
          ['סך הזכיות בקופות', number(p.pots)], ['הזכייה הגדולה ביד אחת', number(p.biggest)],
          ['אחוז פרישה', percent(p.folds,p.hands)], ['הגעה לשואודאון', number(p.showdowns)],
          ['זכיות בשואודאון', number(p.showdownWins)], ['אחוז זכייה בשואודאון', percent(p.showdownWins,p.showdowns)],
        ]} />
  </div>;
}

function PlayerDetails({ player: p, close }: { player: Player; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="league-dialog" aria-labelledby="league-player-name" onCancel={close}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div>
      <header><Emblem player={p} /><h2 id="league-player-name"><bdi>{p.name}</bdi></h2>
        <button type="button" onClick={close} aria-label="סגירה" autoFocus>×</button>
      </header>
      <PlayerNumbers player={p} />
    </div>
  </dialog>;
}

function Overview({ stats }: { stats: Stats }) {
  return <div className="league-totals">
    {[[stats.games,'משחקים'],[stats.players.length,'שחקנים'],[stats.hands,'ידיים'],[stats.pots,'צ׳יפים בקופות']].map(([value,label]) =>
      <div key={label}><strong dir="ltr">{number(Number(value))}</strong><span>{label}</span></div>)}
  </div>;
}

function Records({ players, open }: { players: Player[]; open: (p: Player) => void }) {
  const records = [
    { title: 'הרווח הכי גבוה במשחק', key: 'best', unit: 'צ׳יפים', suit: '♠' },
    { title: 'הזכייה הגדולה ביד אחת', key: 'biggest', unit: 'צ׳יפים', suit: '♦' },
    { title: 'רצף המשחקים הכי ארוך ברווח', key: 'bestStreak', unit: 'משחקים', suit: '♣' },
  ] as const;
  return <section id="records" className="league-records">
    <h2>שיאי הליגה</h2>
    <div>{records.map(({ key, title, unit, suit }) => {
      const best = Math.max(...players.map(p => p[key]));
      return <article key={key}>
        <i aria-hidden="true">{suit}</i>
        <h3>{title}</h3>
        <strong dir="ltr">{number(best)}</strong> {unit}
        <div>{players.filter(p => p[key] === best).map((p,i) =>
          <button type="button" key={i} onClick={() => open(p)}><bdi>{p.name}</bdi> ←</button>)}</div>
      </article>;
    })}</div>
  </section>;
}

function Ranking({ stats }: { stats: Stats }) {
  const [metric, setMetric] = useState<Metric>('profit');
  const [regulars, setRegulars] = useState(false);
  const [player, setPlayer] = useState<Player>();
  const sorted = stats.players.filter(p => !regulars || p.games >= 4)
    .sort((a, b) => metrics[metric].read(b) - metrics[metric].read(a));
  const secondary = (['games','hands','buyIn','average','perHand','profit'] as Metric[]).filter(m => m !== metric).slice(0,5);
  return <>
    <section id="ranking" className="league-ranking">
      <div className="league-controls">
        <h2>דירוג השחקנים</h2>
        <div className="league-filter">
          <button type="button" aria-pressed={!regulars} onClick={() => setRegulars(false)}>כולם</button>
          <button type="button" aria-pressed={regulars} onClick={() => setRegulars(true)}>4 משחקים ומעלה</button>
        </div>
        <label>מיון לפי
          <select value={metric} onChange={e => setMetric(e.target.value as Metric)}>
            {Object.entries(metrics).map(([key, value]) => <option key={key} value={key}>{value.title}</option>)}
          </select>
        </label>
      </div>
      <div className="league-columns league-labels" aria-hidden="true">
        <span>#</span><span>שחקן</span>{secondary.map(key => <span key={key}>{metrics[key].title}</span>)}
        <span>מגמה</span><span>{metrics[metric].title} ↓</span><span />
      </div>
      <ol>{sorted.map((p, i) =>
        <li key={stats.players.indexOf(p)}>
          <button type="button" className="league-columns league-row" onClick={() => setPlayer(p)} aria-haspopup="dialog">
            <span className="league-rank">{i+1}</span>
            <span className="league-name"><Emblem player={p} /><span><bdi>{p.name}</bdi><small>{p.games === 1 ? 'משחק אחד' : p.games + ' משחקים'} · {p.hands === 1 ? 'יד אחת' : number(p.hands) + ' ידיים'}</small></span></span>
            {secondary.map(key => <span key={key}><span className="league-sr">{metrics[key].title} </span><MetricValue player={p} metric={key} /></span>)}
            <Trend player={p} />
            <strong><span className="league-sr">{metrics[metric].title} </span><MetricValue player={p} metric={metric} /></strong>
            <span className="league-arrow" aria-hidden="true">‹</span>
          </button>
        </li>)}</ol>
      {!sorted.length && <p>עדיין אין שחקנים עם ארבעה משחקים. אפשר לבחור ״כולם״.</p>}
    </section>
    <Records players={stats.players} open={setPlayer} />
    {player && <PlayerDetails player={player} close={() => setPlayer(undefined)} />}
  </>;
}

export function SourceTabs({ source, choose }: { source: Source; choose: (source: Source) => void }) {
  return <div className="league-filter" role="group" aria-label="סוג המשחקים">
    {([['all','כל המשחקים'],['online','אונליין'],['table','שולחן פיזי']] as const).map(([value, label]) =>
      <button key={value} type="button" aria-pressed={source === value} onClick={() => choose(value)}>{label}</button>)}
  </div>;
}

function Rules() {
  return <details className="league-rules" id="rules">
    <summary>איך מחשבים את הנתונים?</summary>
    <p>משחק נכנס לדירוג אחרי פרסום הסיכום, אם לפחות ארבעה שחקנים קיבלו קלפים יחד ביד אחת. כל הידיים שהסתיימו באותו משחק נספרות. משחקים שבהם חשבון בדיקה קיבל קלפים מסוננים החוצה.</p>
    <p>משחקים מלפני יצירת החשבונות נכללים בדירוג, לפי התאמות שחקנים שאושרו עבור המשחקים הישנים.</p>
    <p>משחקי האונליין והשולחן הפיזי נספרים יחד, ואפשר לסנן ביניהם. משחק בשולחן נכנס אחרי שהדילר סיים אותו, רק לשחקנים שהדילר קישר לחשבון שלהם באתר, ולא אם סומן כמשחק בדיקה.</p>
    <p>הסכומים בצ׳יפים. רווח נטו הוא ערימת הסיום פחות הכניסה וכל התוספות, כולל השפעת הג׳קפוט. הממוצעים מחושבים לפי מספר המשחקים או הידיים שבהם השחקן קיבל קלפים.</p>
    <p>״לשחקנים אחרים״ מחבר את ההפסדים במשחקים שבהם השחקן הפסיד מול שאר השולחן, אחרי שמוציאים מהחישוב הפקדות וזכיות בג׳קפוט. סכום הכניסות כולל את ערימת הפתיחה ואת כל התוספות שניתנו בפועל.</p>
    <p>זכייה בחלק מקופה או בקופה צדדית נספרת כיד אחת עם זכייה. סכומי הקופות כוללים את חלקו של הזוכה בהימור, ללא החזרי הימורים שלא נענו. המגמה מראה רווח מצטבר לפי סדר המשחקים. שיאי הליגה מתייחסים לכל השחקנים.</p>
  </details>;
}

export function League() {
  const [stats, setStats] = useState<Stats>();
  const [source, setSource] = useState<Source>('all');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); setFailed(true); }, 15000);
    fetch(SERVER_URL + '/stats?source=' + source, { credentials: 'omit', signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error();
        const next = await res.json() as Stats;
        if (!Array.isArray(next.players)) throw new Error();
        if (!controller.signal.aborted) setStats(next);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [attempt, source]);

  let content: ReactNode = <p role="status">טוענים את תוצאות המשחקים…</p>;
  if (failed) content = <p role="alert">טעינת הנתונים נכשלה. <button onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>נסו שוב</button></p>;
  else if (stats) content = stats.players.length ? <Ranking stats={stats} /> : <p>עדיין אין משחקים כאלה שהסתיימו עם ארבעה שחקנים ומעלה.</p>;
  const choose = (next: Source) => { if (next !== source) { setFailed(false); setSource(next); } };

  return <main className="league" dir="rtl">
    <a href="#standings" className="league-skip">דילוג לדירוג השחקנים</a>
    <header className="league-head league-wrap">
      <Link className="league-mark" href="/" dir="ltr"><span aria-hidden="true">♠</span> HOLD’EM</Link>
      <nav><a href="#ranking">דירוג השחקנים</a><a href="#records">שיאי הליגה</a></nav>
      <Link className="league-home" href="/">חזרה לבית <span aria-hidden="true">←</span></Link>
    </header>
    <div className="league-hero">
      <div className="league-art" aria-hidden="true" />
      <div className="league-wrap">
        <div className="league-intro">
          <div className="league-kicker">סטטיסטיקות הליגה</div>
          <h1>היכל <em>התהילה</em></h1>
          {stats?.lastGame && <p>עד {date.format(new Date(stats.lastGame))} <span>הסכומים בצ׳יפים</span></p>}
          {stats && <Overview stats={stats} />}
        </div>
      </div>
    </div>
    <div id="standings" tabIndex={-1} className="league-wrap league-body">
      <div className="league-sources">
        {stats?.tableEnabled && <SourceTabs source={source} choose={choose} />}
        <Link href="/stats/me">הסטטיסטיקות שלי, מכל המשחקים ←</Link>
      </div>
      {stats?.tableUnavailable && <p role="status">נתוני השולחן הפיזי לא זמינים כרגע, ולכן מוצגים רק משחקי האונליין.</p>}
      {content}<Rules /></div>
  </main>;
}
