'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { googleLoginPath } from '../../account-api';
import { playActionSound, unlockActionAudio } from '../../action-sounds';
import { formatChipsInBigBlinds } from '../../chips-in-blinds';
import { ProfileImage } from '../../profile-image';
import { actionPresentation, ChipAmount, ChipTrayPanel, PlayingCard, seatPosition, showdownPotLabel, useTableGestures, type Card, type PlayerActionNotification } from '../../table-parts';
import { TurnBanner } from '../../turn-banner';
import { loadSmartTable, loadSmartTableAvatars, sendSmartTableAction, SmartTableError, type SmartTableAction, type SmartTableSeat, type SmartTableView } from '../../smart-table-api';

const streets: Record<string, string> = { preflop: 'לפני הפלופ', flop: 'פלופ', turn: 'טרן', river: 'ריבר', complete: 'חשיפה', cancelled: 'היד בוטלה' };
const suitNames: Record<string, string> = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
const number = (value: number) => value.toLocaleString('he-IL');
const card = (code: string): Card => ({ rank: code[0] === 'T' ? '10' : code[0], suit: suitNames[code[1]] });

/** The table's own action record, in the shape the online seats already know how to show. */
function presentAction(entry: NonNullable<SmartTableView['hand']>['actions'][number], name: string) {
  const type = entry.action === 'all_in' ? 'all-in' : entry.action === 'bet' ? 'raise' : entry.action;
  const notice = { sequence: entry.index, actorPlayerId: String(entry.seat), actorPlayerName: name,
    action: type === 'raise' ? { type, raiseTo: entry.to } : { type }, raiseKind: entry.opening ? 'bet' : 'raise',
    amount: type === 'call' ? entry.amount : entry.to } as PlayerActionNotification;
  return actionPresentation(notice);
}

function headline(view: SmartTableView, live: boolean, own?: SmartTableSeat): string {
  const hand = view.hand;
  if (!live) return 'השולחן לא מחובר כרגע. הפעולות יחזרו כשהחיבור יחזור.';
  if (!hand || hand.street === 'cancelled') return 'ממתינים שהדילר יחלק יד';
  if (hand.street === 'complete') return 'היד הסתיימה. ממתינים ליד הבאה.';
  if (own && !own.inHand) return 'תצטרפו ביד הבאה';
  if (view.legal) return view.legal.check ? 'התור שלכם · אפשר לעשות צ׳ק' : `התור שלכם · צריך להשוות ${number(view.legal.call)}`;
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
  const [avatars, setAvatars] = useState<Readonly<Record<number, string>>>({});
  const [preAction, setPreAction] = useState<{ type: 'check-fold' | 'call'; key: string; currentBet: number }>();
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [activePotIndex, setActivePotIndex] = useState(0);
  const heard = useRef<{ hand: number; count: number } | undefined>(undefined);
  const revision = useRef<number | undefined>(undefined);
  const pending = useRef<{ id: string; sentAt: number } | undefined>(undefined);
  const busy = useRef(false);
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
      pending.current = undefined; busy.current = false;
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
    // The same switch as in the online rooms.
    try { setSoundEnabled(globalThis.localStorage.getItem('holdem-action-sound-enabled') !== 'false'); } catch { /* Storage is optional. */ }
    const unlock = () => { void unlockActionAudio(); };
    document.addEventListener('click', unlock, { once: true });
    return () => document.removeEventListener('click', unlock);
  }, []);

  const isTurn = Boolean(live && view?.legal);
  const turnKey = view?.legal ? `${view.hand?.number}:${view.hand?.street}:${view.hand?.currentBet}` : '';
  useEffect(() => {
    if (!turnKey) return;
    if (soundEnabled) playActionSound('turn');
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(80);
  }, [turnKey]); // Switching the sound on is not a new turn.

  useEffect(() => {
    const hand = view?.hand;
    if (!hand) return;
    const before = heard.current;
    heard.current = { hand: hand.number, count: hand.actions.length };
    if (!before || !soundEnabled || document.visibilityState !== 'visible') return;
    // After a long pause only the newest actions are worth hearing.
    const fresh = hand.actions.slice(before.hand === hand.number ? before.count : 0).slice(-3);
    const timers = fresh.map((entry, index) => setTimeout(() => {
      playActionSound(entry.action === 'fold' ? 'fold' : entry.action === 'check' ? 'check' : 'chips', entry.seat === view.yourSeat);
    }, index * 170));
    return () => timers.forEach(clearTimeout);
  }, [view, soundEnabled]);

  const createdAt = view?.createdAt;
  useEffect(() => {
    if (!createdAt) return;
    const update = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - Date.parse(createdAt)) / 1_000)));
    update();
    const timer = setInterval(update, 1_000);
    return () => clearInterval(timer);
  }, [createdAt]);

  const roster = view?.players.map((player) => `${player.seat}:${player.name}`).join('|') ?? '';
  useEffect(() => {
    if (!roster) return;
    const controller = new AbortController();
    // Without pictures the seats show an initial, so a failure needs no message.
    loadSmartTableAvatars(sessionId, controller.signal).then(setAvatars).catch(() => undefined);
    return () => controller.abort();
  }, [roster, sessionId]);

  const potCount = view?.hand?.pots.length ?? 0;
  const potKey = `${view?.hand?.number}:${potCount}`;
  useEffect(() => { setActivePotIndex(0); }, [potKey]);
  useEffect(() => {
    if (activePotIndex >= potCount - 1) return;
    const timer = setTimeout(() => setActivePotIndex((current) => current + 1), 4_500);
    return () => clearTimeout(timer);
  }, [potKey, potCount, activePotIndex]);

  const own = view?.players.find((player) => player.seat === view.yourSeat);
  const seats = useMemo(() => {
    if (!view) return [];
    const start = Math.max(0, view.players.findIndex((player) => player.seat === view.yourSeat));
    return [...view.players.slice(start), ...view.players.slice(0, start)];
  }, [view]);

  async function act(action: SmartTableAction) {
    if (!isTurn || !view || pending.current) return;
    // The revision the player was looking at, not the newest one: a late tap must not hit a new situation.
    const seen = view.revision;
    const request = { id: globalThis.crypto.randomUUID(), sentAt: Date.now() };
    pending.current = request;
    busy.current = true;
    setPendingId(request.id);
    setNotice('');
    setPreAction(undefined);
    const finish = (message: string) => { pending.current = undefined; busy.current = false; setPendingId(undefined); setNotice(message); };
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

  // A choice made before the turn holds for this betting round, and a call only for the price that was shown.
  const streetKey = `${view?.hand?.number}:${view?.hand?.street}`;
  useEffect(() => {
    if (!preAction || !view?.hand) return;
    if (preAction.key !== streetKey || (preAction.type === 'call' && preAction.currentBet !== view.hand.currentBet)) { setPreAction(undefined); return; }
    if (!isTurn || !view.legal || pending.current) return;
    void act({ action: preAction.type === 'call' ? 'call' : view.legal.check ? 'check' : 'fold' });
  });

  const canCheck = Boolean(view?.legal?.check);
  const { feltRef, cardDrag, handleTablePointerUp, holeCardHandlers } = useTableGestures({
    isTurn, canCheck, canFold: !pendingId && view?.yourCards.length === 2, busy,
    onCheck: () => void act({ action: 'check' }), onFold: () => void act({ action: 'fold' }),
  });

  function toggleSound() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try { globalThis.localStorage.setItem('holdem-action-sound-enabled', String(next)); } catch { /* Storage is optional. */ }
    if (next) void unlockActionAudio().then((ready) => { if (ready) playActionSound('check'); });
  }

  if (problem === 'auth') return <main className="table-shell smart-table-message"><h1>השולחן הפיזי</h1><p>כדי לשבת בשולחן צריך להתחבר עם החשבון שהדילר בחר.</p><a className="entry-primary" href={googleLoginPath(`/table/${sessionId}`)}>התחברות עם Google</a></main>;
  if (problem === 'missing') return <main className="table-shell smart-table-message"><h1>אין לכם מקום בשולחן הזה</h1><p>בקשו מהדילר להושיב את החשבון שלכם כשחקן מרוחק.</p><Link className="entry-primary" href="/">לדף הבית</Link></main>;
  if (!view) return <main className="table-shell"><p className="table-connection" role="status">{problem === 'offline' ? 'לא מצליחים להגיע לשולחן. מנסים שוב…' : 'מתחברים לשולחן…'}</p></main>;

  if (view.status === 'ended') return <main className="table-shell" dir="rtl"><div className="modal-backdrop final-summary-backdrop"><section className="final-summary" aria-label="סיכום המשחק">
    <header className="final-summary-header"><span aria-hidden="true">♠</span><div><p>המשחק הסתיים</p><h2>{view.name}</h2><small>{number(view.handCount)} ידיים שוחקו</small></div><span aria-hidden="true">♥</span></header>
    <ul>{[...view.players].sort((a, b) => (b.stack - b.buyIns) - (a.stack - a.buyIns)).map((player, index) => {
      const net = player.stack - player.buyIns;
      return <li key={player.seat} className={`${net > 0 ? 'is-profit' : net < 0 ? 'is-loss' : 'is-even'}${index === 0 ? ' is-leader' : ''}`}>
        <strong className="final-summary-rank" aria-label={`מקום ${index + 1}`}>{index + 1}</strong>
        <ProfileImage className="final-summary-avatar" dataUrl={avatars[player.seat]} fallback={player.name.slice(0, 1)} />
        <div className="final-summary-player"><strong>{player.name}</strong><small>נשארו {number(player.stack)} · כניסות {number(player.buyIns)}</small></div>
        <div className="final-summary-result"><small>{net > 0 ? 'רווח' : net < 0 ? 'הפסד' : 'ללא שינוי'}</small><strong dir="ltr">{net > 0 ? '+' : ''}{number(net)}</strong><span>צ׳יפים</span></div>
      </li>;
    })}</ul>
    <small className="final-summary-note">הדירוג מסודר לפי הרווח הנקי.</small>
    <div className="final-summary-actions"><Link href="/">חזרה למסך הראשי</Link><Link href="/stats/me">הסטטיסטיקות שלי</Link></div>
  </section></div></main>;

  const hand = view.hand;
  const complete = hand?.street === 'complete';
  const running = Boolean(hand && !complete && hand.street !== 'cancelled');
  const nameOf = (seat: number) => view.players.find((player) => player.seat === seat)?.name ?? `מושב ${seat}`;
  const potIndex = Math.min(activePotIndex, Math.max(0, potCount - 1));
  const activePot = hand?.pots[potIndex];
  const winners = new Set(activePot?.payouts.map((payout) => payout.seat));
  const winningCards = new Set(activePot?.winningCards);
  const pot = complete ? hand!.pots.reduce((total, entry) => total + entry.amount, 0) : hand?.pot ?? 0;
  const legal = view.legal;
  const callAmount = legal?.call ?? 0;
  const raise = legal?.raise && legal.minRaiseTo <= legal.maxRaiseTo ? { minRaiseTo: legal.minRaiseTo, maxRaiseTo: legal.maxRaiseTo } : undefined;
  const waitingToCall = running && own ? Math.min(Math.max(0, hand!.currentBet - own.bet), own.stack) : 0;
  const canPreAct = running && live && !isTurn && !pendingId && hand!.actor !== view.yourSeat && !hand!.awaitingBoard && own?.inHand && !own.folded && own.stack > 0 && view.yourCards.length === 2;
  const choosePreAction = (type: 'check-fold' | 'call') => setPreAction((current) => current?.type === type ? undefined : { type, key: streetKey, currentBet: hand!.currentBet });
  const gameTime = [Math.floor(elapsedSeconds / 3_600), Math.floor(elapsedSeconds % 3_600 / 60), elapsedSeconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
  const lastActions = new Map(running ? hand!.actions.filter((entry) => entry.street === hand!.street).map((entry) => [entry.seat, entry] as const) : []);

  return <main className="table-shell smart-table" dir="rtl" onPointerUpCapture={handleTablePointerUp}>
    <header className="table-header smart-table-header">
      <p className="smart-table-name"><Link href="/" aria-label="לדף הבית">→</Link><strong>{view.name}</strong><span>השולחן הפיזי · בליינדים <bdi dir="ltr">{number(view.smallBlind)}/{number(view.bigBlind)}</bdi></span></p>
      <div className="table-header-tools"><button type="button" className="table-sound-toggle" aria-label={soundEnabled ? 'השתקת צלילי המשחק' : 'הפעלת צלילי המשחק'} aria-pressed={soundEnabled} onClick={toggleSound}><span aria-hidden="true">{soundEnabled ? '♪' : '♪̸'}</span></button></div>
      <div className="table-timer"><span>זמן משחק</span><strong dir="ltr">{gameTime}</strong></div>
      <div><span>יד</span><strong>{number(hand?.number ?? 0)}</strong></div>
      <div className="table-round"><span>שלב במשחק</span><strong>{hand ? streets[hand.street] ?? hand.street : 'בין ידיים'}</strong></div>
      <div className="table-header-pot"><span>{complete ? 'קופה שחולקה' : 'קופה נוכחית'}</span><strong><i aria-hidden="true" />{number(pot)}</strong></div>
    </header>
    {activePot && live ? <section className="pot-award-card" key={potIndex} aria-live="polite" aria-label={`${showdownPotLabel(potIndex)} חולקה`}>
      <header><span>{showdownPotLabel(potIndex)} · {potIndex + 1} מתוך {potCount}</span><strong><i aria-hidden="true" />{number(activePot.amount)}</strong></header>
      <p>{activePot.payouts.map((payout) => <span key={payout.seat}><b>{nameOf(payout.seat)}</b> זוכה ב־{number(payout.amount)} צ׳יפים</span>)}</p>
      <small>זכאים לקופה: {activePot.eligible.map(nameOf).join(' · ')}</small>
      {potCount > 1 ? <nav aria-label="מעבר בין קופות">{hand!.pots.map((entry, index) => <button type="button" key={index} className={index === potIndex ? 'is-active' : ''} aria-label={`הצגת ${showdownPotLabel(index)}, ${number(entry.amount)} צ׳יפים`} aria-pressed={index === potIndex} onClick={() => setActivePotIndex(index)}>{index + 1}</button>)}</nav> : null}
    </section> : <TurnBanner isTurn={isTurn && !pendingId} message={pendingId ? 'שולחים לשולחן…' : problem === 'offline' ? 'החיבור נותק. מתחברים מחדש…' : headline(view, live, own)} />}
    <section className="poker-table" aria-label="השולחן הפיזי">
      <div className="table-felt" ref={feltRef}>
        <div className="table-pot"><span><i aria-hidden="true" /> {complete ? 'סך הקופות' : 'קופה'}</span><strong>{number(pot)}</strong></div>
        {cardDrag ? <div className="fold-drop-zone" aria-hidden="true">שחררו כאן לפרישה</div> : null}
        <div className="community-cards" aria-label="קלפי קהילה">{Array.from({ length: 5 }, (_, index) => {
          const code = hand?.board[index];
          return <PlayingCard key={index} card={code ? card(code) : undefined} placeholder={!code} highlighted={Boolean(code && winningCards.has(code))} />;
        })}</div>
        {running ? <div className="table-wagers" aria-label="צ׳יפים שהונחו בשולחן">{seats.map((seat, index) => seat.bet > 0 ? <div className="seat-wager" key={seat.seat} style={seatPosition(index, seats.length)} aria-label={`${seat.name} שם ${number(seat.bet)} צ׳יפים`}><ChipAmount amount={seat.bet} /></div> : null)}</div> : null}
        <div className="table-seats">{seats.map((seat, index) => {
          const isYou = seat.seat === view.yourSeat;
          const out = seat.sittingOut || Boolean(hand && !seat.inHand);
          const last = lastActions.get(seat.seat);
          const action = last ? presentAction(last, seat.name) : undefined;
          const returned = complete ? hand!.returned.find((entry) => entry.seat === seat.seat) : undefined;
          return <article key={seat.seat} style={seatPosition(index, seats.length)} className={`table-seat${isYou ? ' table-seat-self' : ''}${running && hand!.actor === seat.seat ? ' table-seat-active' : ''}${activePot?.eligible.includes(seat.seat) ? ' table-seat-pot-eligible' : ''}${winners.has(seat.seat) ? ' table-seat-winner' : ''}${seat.folded ? ' table-seat-folded' : ''}${out ? ' table-seat-sitting-out' : ''}`}>
            <span className="seat-roles">{out ? <i className="seat-role seat-role-out">OUT</i> : hand ? <>
              {hand.button === seat.seat ? <i className="seat-role dealer-button">D</i> : null}
              {hand.smallBlindSeat === seat.seat ? <i className="seat-role blind-button">SB</i> : null}
              {hand.bigBlindSeat === seat.seat ? <i className="seat-role blind-button">BB</i> : null}
            </> : null}</span>
            <ProfileImage className="table-seat-avatar" dataUrl={avatars[seat.seat]} fallback={seat.name.slice(0, 1)} />
            <div className="table-seat-info">
              <strong>{seat.name}{isYou ? ' · אתם' : ''}</strong>
              <small><span className="seat-stack-chips"><i aria-hidden="true" />{number(seat.stack)} צ׳יפים</span><span className="seat-stack-blinds" aria-label={`${formatChipsInBigBlinds(seat.stack, view.bigBlind)} ביג בליינדים`}>{formatChipsInBigBlinds(seat.stack, view.bigBlind)}</span></small>
              {seat.folded ? <em>פרש/ה מהיד</em> : null}
              {running && !seat.folded && seat.bet > 0 ? <em>הימור {number(seat.bet)}</em> : null}
              {returned ? <em>הוחזרו {number(returned.amount)} צ׳יפים שלא הושוו</em> : null}
            </div>
            {action && !out ? <span className={`seat-action seat-action-${action.tone}`} aria-label={`${seat.name}: ${action.label}`}><i aria-hidden="true">{action.icon}</i><b>{action.label}</b></span> : null}
            {seat.cards.length ? <div className="seat-revealed-cards" aria-label={`הקלפים שנחשפו של ${seat.name}`}>{seat.cards.map((code) => <PlayingCard key={code} card={card(code)} highlighted={winningCards.has(code)} />)}</div> : null}
          </article>;
        })}</div>
      </div>
    </section>
    <section className="player-panel" aria-label="היד שלכם">
      <div className="your-hand"><p><span aria-hidden="true">◆</span> הקלפים שלכם</p><div className={`hole-cards${isTurn ? ' hole-cards-draggable' : ''}${cardDrag ? ' is-dragging' : ''}`} title={isTurn ? 'גררו את הקלפים למרכז השולחן כדי לפרוש' : undefined} style={cardDrag ? { transform: `translate(${cardDrag.x}px, ${cardDrag.y}px)` } : undefined} {...holeCardHandlers}>{[0, 1].map((index) => {
        const code = view.yourCards[index];
        return <PlayingCard key={index} card={code ? card(code) : undefined} placeholder={!code && (!running || !own?.inHand)} />;
      })}</div></div>
      <div className="your-stack"><span>הערימה שלכם</span><strong><i aria-hidden="true" />{number(own?.stack ?? 0)}</strong><small>צ׳יפים · {formatChipsInBigBlinds(own?.stack ?? 0, view.bigBlind)}</small></div>
      {notice ? <p className="table-status" role="alert">{notice}</p> : null}
      {!remote ? <p className="smart-table-note">הדילר סימן שאתם יושבים בשולחן, ולכן משחקים שם ולא מכאן.</p> : <>
        {isTurn && callAmount > 0 ? <div className="action-bar" aria-label="פעולות בתור שלכם">
          <button type="button" className="action-primary" disabled={Boolean(pendingId)} onClick={() => void act({ action: 'call' })}><b>שולם · {number(callAmount)}{own && callAmount >= own.stack ? ' (אול אין)' : ''}</b><ChipAmount amount={callAmount} className="chip-amount-call" /></button>
        </div> : isTurn ? <p className="turn-gesture-hint">צ׳ק: הקשה כפולה · פרישה: גרירת הקלפים</p> : null}
        {own && !own.sittingOut ? <ChipTrayPanel view={{ street: streetKey, raise, allInRaiseTo: legal?.raise ? legal.maxRaiseTo : undefined }} ownSeat={{ stack: own.stack, currentBet: running ? own.bet : 0 }}
          isTurn={isTurn} pending={Boolean(pendingId)} wholeChips onAllIn={() => void act({ action: 'all_in' })}
          onRaise={(amount) => void act({ action: hand?.currentBet ? 'raise' : 'bet', amount })} /> : null}
        {canPreAct ? <div className="pre-action-bar" aria-label="בחירת פעולה לפני התור">
          <span>לפני התור</span>
          <button type="button" aria-pressed={preAction?.type === 'check-fold'} className={`pre-action-check-fold${preAction?.type === 'check-fold' ? ' is-selected' : ''}`} onClick={() => choosePreAction('check-fold')}>צ׳ק / פרישה</button>
          {waitingToCall > 0 ? <button type="button" aria-pressed={preAction?.type === 'call'} className={`pre-action-call${preAction?.type === 'call' ? ' is-selected' : ''}`} onClick={() => choosePreAction('call')}>שולם · {number(waitingToCall)}<ChipAmount amount={waitingToCall} className="chip-amount-call" /></button> : null}
          {preAction ? <small>לחיצה נוספת מבטלת</small> : null}
        </div> : null}
      </>}
    </section>
  </main>;
}
