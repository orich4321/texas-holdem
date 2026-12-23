'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { googleLoginPath } from '../../account-api';
import { playActionSound, unlockActionAudio } from '../../action-sounds';
import { loadSmartTable, potRaiseTo, sendSmartTableAction, SmartTableError, type SmartTableAction, type SmartTableSeat, type SmartTableView } from '../../smart-table-api';

const suits: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };
const suitNames: Record<string, string> = { s: 'עלה', h: 'לב', d: 'יהלום', c: 'תלתן' };
const streets: Record<string, string> = { preflop: 'לפני הפלופ', flop: 'פלופ', turn: 'טרן', river: 'ריבר', complete: 'היד הסתיימה', cancelled: 'היד בוטלה' };
const number = (value: number) => value.toLocaleString('he-IL');

function Card({ code, empty = false }: { code?: string; empty?: boolean }) {
  if (empty) return <span className="playing-card playing-card-slot" aria-hidden="true" />;
  if (!code) return <span className="playing-card playing-card-back" aria-label="קלף סגור">♠</span>;
  const rank = code[0] === 'T' ? '10' : code[0];
  return <span className={`playing-card${code[1] === 'h' || code[1] === 'd' ? ' playing-card-red' : ''}`} aria-label={`${rank} ${suitNames[code[1]]}`}><b>{rank}</b><i>{suits[code[1]]}</i></span>;
}

function seatPosition(index: number, count: number): CSSProperties {
  const angle = (90 + index * 360 / Math.max(1, count)) * Math.PI / 180;
  return {
    '--seat-x': `${50 + Math.cos(angle) * 43}%`, '--seat-y': `${50 + Math.sin(angle) * 42}%`,
    '--seat-mobile-x': `${50 + Math.cos(angle) * 40}%`, '--seat-mobile-y': `${50 + Math.sin(angle) * 42}%`,
  } as CSSProperties;
}

function lastActionText(view: SmartTableView, seat: SmartTableSeat): string | null {
  const last = view.hand?.lastAction;
  if (!last || last.seat !== seat.seat || last.street !== view.hand?.street) return null;
  if (last.action === 'fold') return null;
  if (last.action === 'check') return 'צ׳ק';
  if (last.action === 'call') return `השווה ${number(last.amount)}`;
  return last.action === 'all_in' ? 'אול אין' : `עד ${number(last.to)}`;
}

function headline(view: SmartTableView, live: boolean, own?: SmartTableSeat): string {
  const hand = view.hand;
  if (!live) return 'השולחן לא מחובר כרגע. הפעולות יחזרו כשהחיבור יחזור.';
  if (!hand || hand.street === 'cancelled') return 'ממתינים שהדילר יחלק יד';
  if (hand.street === 'complete') return 'היד הסתיימה. ממתינים ליד הבאה.';
  if (own && !own.inHand) return 'תצטרפו ביד הבאה';
  if (view.legal) return view.legal.check ? 'התור שלכם. אפשר לעשות צ׳ק.' : `התור שלכם. להשוואה: ${number(view.legal.call)}`;
  if (hand.actor === view.yourSeat) return `התור שלכם. הדילר סורק את הקלפים שלכם (${own?.scanned ?? 0} מתוך 2).`;
  if (hand.awaitingBoard) return 'ממתינים לקלפים מהשולחן';
  const actor = view.players.find((player) => player.seat === hand.actor);
  return actor ? `התור של ${actor.name}` : 'ממתינים לשולחן';
}

export default function SmartTable({ sessionId }: { sessionId: string }) {
  const [view, setView] = useState<SmartTableView & { revision: number }>();
  const [live, setLive] = useState(false);
  const [remote, setRemote] = useState(true);
  const [problem, setProblem] = useState<'auth' | 'missing' | 'offline'>();
  const [pendingId, setPendingId] = useState<string>();
  const [notice, setNotice] = useState('');
  const [raiseText, setRaiseText] = useState<string>();
  const revision = useRef<number | undefined>(undefined);
  const pending = useRef<{ id: string; sentAt: number } | undefined>(undefined);
  const wake = useRef<() => void>(() => undefined);
  const pace = useRef(1_200);
  const playing = useRef(true);

  const refresh = useCallback(async (signal: AbortSignal) => {
    const asked = pending.current;
    const next = await loadSmartTable(sessionId, revision.current, asked?.id, signal);
    if (signal.aborted) return;
    if (next.view) { setView({ ...next.view, revision: next.revision }); revision.current = next.revision; }
    if (next.view) playing.current = Boolean(next.view.hand && !['complete', 'cancelled'].includes(next.view.hand.street));
    pace.current = !next.live ? 6_000 : playing.current ? 1_200 : 2_500;
    setLive(next.live);
    setRemote(next.remote);
    setProblem(undefined);
    if (asked && pending.current === asked && (next.request === 'accepted' || next.request === 'rejected' || Date.now() - asked.sentAt > 35_000)) {
      pending.current = undefined;
      setPendingId(undefined);
      setNotice(next.request === 'accepted' ? '' : 'השולחן לא קיבל את הפעולה, כי המצב השתנה או שהחיבור נותק. בדקו את השולחן ונסו שוב.');
    }
  }, [sessionId]);

  useEffect(() => {
    // Unlike an online room this never pauses for idleness: a physical hand can take many minutes.
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    // The next read starts only after the previous one ends, so a slow phone never builds a queue.
    const poll = async () => {
      if (running) return;
      running = true;
      clearTimeout(timer);
      try { if (document.visibilityState === 'visible') await refresh(controller.signal); }
      catch (error) {
        if (controller.signal.aborted) return;
        const status = error instanceof SmartTableError ? error.status : 0;
        setProblem(status === 401 ? 'auth' : status === 404 || status === 403 ? 'missing' : 'offline');
        if (status === 401) return;
      } finally { running = false; }
      if (!controller.signal.aborted) timer = setTimeout(() => { void poll(); }, pending.current ? 500 : pace.current);
    };
    wake.current = () => { void poll(); };
    void poll();
    const resume = () => { void poll(); };
    document.addEventListener('visibilitychange', resume);
    globalThis.addEventListener('online', resume);
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', resume); globalThis.removeEventListener('online', resume); };
  }, [refresh]);

  useEffect(() => {
    const unlock = () => { void unlockActionAudio(); };
    document.addEventListener('click', unlock, { once: true });
    return () => document.removeEventListener('click', unlock);
  }, []);

  const legal = live && !pendingId ? view?.legal ?? null : null;
  const turnKey = view?.legal ? `${view.hand?.number}:${view.hand?.street}:${view.hand?.currentBet}` : '';
  useEffect(() => {
    setRaiseText(undefined);
    if (!turnKey) return;
    playActionSound('turn');
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(80);
  }, [turnKey]);

  const own = view?.players.find((player) => player.seat === view.yourSeat);
  const seats = useMemo(() => {
    if (!view) return [];
    const start = Math.max(0, view.players.findIndex((player) => player.seat === view.yourSeat));
    return [...view.players.slice(start), ...view.players.slice(0, start)];
  }, [view]);

  async function act(action: SmartTableAction) {
    if (!legal || !view || pending.current) return;
    // The revision the player was looking at, not the newest one: a late tap must not hit a new situation.
    const seen = view.revision;
    const request = { id: globalThis.crypto.randomUUID(), sentAt: Date.now() };
    pending.current = request;
    setPendingId(request.id);
    setNotice('');
    setRaiseText(undefined);
    const finish = (message: string) => { pending.current = undefined; setPendingId(undefined); setNotice(message); };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        // The same id is reused on a retry, so a lost reply can never play the action twice.
        const status = await sendSmartTableAction(sessionId, request.id, seen, action);
        if (status === 'stale') finish('המצב בשולחן השתנה, ולכן הפעולה לא נשלחה. בחרו שוב.');
        wake.current();
        return;
      } catch (error) {
        if (error instanceof SmartTableError && error.status < 500) { finish('הפעולה לא זמינה כרגע.'); wake.current(); return; }
      }
    }
    setNotice('לא ברור אם הפעולה הגיעה לשולחן. בודקים…');
    wake.current();
  }

  if (problem === 'auth') return <main className="table-shell smart-table-message"><h1>השולחן הפיזי</h1><p>כדי לשבת בשולחן צריך להתחבר עם החשבון שהדילר בחר.</p><a className="entry-primary" href={googleLoginPath(`/table/${sessionId}`)}>התחברות עם Google</a></main>;
  if (problem === 'missing') return <main className="table-shell smart-table-message"><h1>אין לכם מקום בשולחן הזה</h1><p>בקשו מהדילר להושיב את החשבון שלכם כשחקן מרוחק.</p><Link className="entry-primary" href="/">לדף הבית</Link></main>;
  if (!view) return <main className="table-shell"><p className="table-connection" role="status">{problem === 'offline' ? 'לא מצליחים להגיע לשולחן. מנסים שוב…' : 'מתחברים לשולחן…'}</p></main>;

  if (view.status === 'ended') return <main className="table-shell smart-table-message">
    <h1>{view.name}</h1><p>המשחק הסתיים.</p>
    <ol className="smart-table-results">{[...view.players].sort((a, b) => (b.stack - b.buyIns) - (a.stack - a.buyIns)).map((player) => {
      const net = player.stack - player.buyIns;
      return <li key={player.seat}><span><b>{player.name}</b><small>נכנס עם {number(player.buyIns)} · סיים עם {number(player.stack)}</small></span><strong dir="ltr" className={net >= 0 ? 'history-positive' : 'history-negative'}>{net > 0 ? '+' : ''}{number(net)}</strong></li>;
    })}</ol>
    <Link className="entry-primary" href="/stats/me">הסטטיסטיקות שלי</Link><Link className="entry-secondary-link" href="/">לדף הבית</Link>
  </main>;

  const hand = view.hand;
  const complete = hand?.street === 'complete';
  const minAdd = legal ? legal.minRaiseTo : 0;
  const canRaise = Boolean(legal?.raise && legal.minRaiseTo <= legal.maxRaiseTo);
  const raiseTo = raiseText && /^\d{1,10}$/.test(raiseText) ? Number(raiseText) : 0;
  const validRaise = Boolean(legal && canRaise && raiseTo >= legal.minRaiseTo && raiseTo <= legal.maxRaiseTo);
  const callsAllIn = Boolean(legal && own && legal.call >= own.stack);

  return <main className="table-shell smart-table" dir="rtl">
    <header className="table-header smart-table-header">
      <Link href="/" aria-label="לדף הבית">→</Link>
      <strong>{view.name}</strong>
      <div><span>בליינדים</span><strong dir="ltr">{number(view.smallBlind)}/{number(view.bigBlind)}</strong></div>
      <div><span>{hand ? streets[hand.street] ?? hand.street : 'בין ידיים'}</span><strong>יד {number(hand?.number ?? 0)}</strong></div>
    </header>
    <p className={`smart-table-banner${legal ? ' is-turn' : ''}`} role="status" aria-live="polite">{pendingId ? 'שולחים לשולחן…' : problem === 'offline' ? 'החיבור נותק. מתחברים מחדש…' : headline(view, live, own)}</p>
    <section className="poker-table" aria-label="השולחן הפיזי">
      <div className="table-felt">
        <div className="table-pot"><span><i aria-hidden="true" /> קופה</span><strong>{number(hand?.pot ?? 0)}</strong></div>
        <div className="community-cards" aria-label="קלפי קהילה">{Array.from({ length: 5 }, (_, index) => <Card key={index} code={hand?.board[index]} empty={!hand?.board[index]} />)}</div>
        <div className="table-seats">{seats.map((seat, index) => {
          const actor = hand?.actor === seat.seat;
          const out = seat.sittingOut || Boolean(hand && !seat.inHand);
          const action = lastActionText(view, seat);
          return <article key={seat.seat} style={seatPosition(index, seats.length)} className={`table-seat${seat.seat === view.yourSeat ? ' table-seat-self' : ''}${actor ? ' table-seat-active' : ''}${complete && seat.won ? ' table-seat-winner' : ''}${seat.folded ? ' table-seat-folded' : ''}${out ? ' table-seat-sitting-out' : ''}`}>
            {hand && !out ? <span className="seat-roles">{hand.button === seat.seat ? <i className="seat-role dealer-button">D</i> : null}{hand.smallBlindSeat === seat.seat ? <i className="seat-role blind-button">SB</i> : null}{hand.bigBlindSeat === seat.seat ? <i className="seat-role blind-button">BB</i> : null}</span> : null}
            <span className="table-seat-avatar" aria-hidden="true">{Array.from(seat.name)[0]}</span>
            <div className="table-seat-info">
              <strong>{seat.name}{seat.seat === view.yourSeat ? ' · אתם' : ''}</strong>
              <small>{number(seat.stack)} צ׳יפים</small>
              <em>{complete && seat.won ? `קיבל ${number(seat.won)}` : out ? 'לא ביד' : seat.folded ? 'קיפל' : seat.bet ? `הימור ${number(seat.bet)}` : action ?? (seat.remote ? 'מרחוק' : 'בשולחן')}</em>
            </div>
            {seat.cards.length && seat.seat !== view.yourSeat ? <div className="seat-revealed-cards" aria-label={`הקלפים של ${seat.name}`}>{seat.cards.map((card) => <Card key={card} code={card} />)}</div> : null}
          </article>;
        })}</div>
      </div>
    </section>
    <section className="player-panel smart-table-panel" aria-label="היד שלכם">
      <div className="your-hand"><p>הקלפים שלכם</p><div className="hole-cards">{[0, 1].map((index) => <Card key={index} code={view.yourCards[index]} empty={!hand || !own?.inHand || complete && !view.yourCards[index]} />)}</div></div>
      <div className="your-stack"><span>הערימה שלכם</span><strong><i aria-hidden="true" />{number(own?.stack ?? 0)}</strong></div>
      {notice ? <p className="table-status" role="alert">{notice}</p> : null}
      {!remote ? <p className="smart-table-note">הדילר סימן שאתם יושבים בשולחן, ולכן משחקים שם ולא מכאן.</p> : legal ? raiseText === undefined ? <div className="smart-table-actions" aria-label="פעולות בתור שלכם">
        <button type="button" className="is-fold" onClick={() => void act({ action: 'fold' })}>קיפול</button>
        <button type="button" className="is-main" onClick={() => void act({ action: legal.check ? 'check' : 'call' })}>{legal.check ? 'צ׳ק' : `השוואה ${number(legal.call)}${callsAllIn ? ' (אול אין)' : ''}`}</button>
        {canRaise ? <button type="button" onClick={() => setRaiseText(String(minAdd))}>{hand?.currentBet ? 'העלאה' : 'הימור'}</button> : null}
        {legal.allIn && !callsAllIn ? <button type="button" className="is-allin" onClick={() => { if (globalThis.confirm(`להיכנס אול אין עם ${number(own?.stack ?? 0)} צ׳יפים?`)) void act({ action: 'all_in' }); }}>אול אין</button> : null}
      </div> : <form className="smart-table-raise" onSubmit={(event) => { event.preventDefault(); if (validRaise) void act({ action: hand?.currentBet ? 'raise' : 'bet', amount: raiseTo }); }}>
        <label>סך ההימור בסבב הזה<input inputMode="numeric" pattern="[0-9]*" value={raiseText} onChange={(event) => setRaiseText(event.target.value.replace(/\D/g, '').slice(0, 10))} autoFocus /></label>
        <input type="range" aria-label="גובה ההימור" min={legal.minRaiseTo} max={legal.maxRaiseTo} value={Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, raiseTo))} onChange={(event) => setRaiseText(event.target.value)} />
        <div className="smart-table-presets"><button type="button" onClick={() => setRaiseText(String(legal.minRaiseTo))}>מינימום</button>{[[0.5, 'חצי קופה'], [1, 'קופה']].map(([multiplier, label]) => <button type="button" key={label} onClick={() => setRaiseText(String(potRaiseTo(view, Number(multiplier))))}>{label}</button>)}</div>
        <p>בין {number(legal.minRaiseTo)} ל־{number(legal.maxRaiseTo)}</p>
        <div className="smart-table-actions"><button type="button" onClick={() => setRaiseText(undefined)}>חזרה</button><button type="submit" className="is-main" disabled={!validRaise}>{raiseTo === legal.maxRaiseTo ? 'אול אין' : 'אישור'} · {number(raiseTo)}</button></div>
      </form> : null}
    </section>
  </main>;
}
