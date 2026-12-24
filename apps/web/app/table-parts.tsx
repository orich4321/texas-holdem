'use client';

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { CHIP_VALUES, breakChip, chipTotal, clearChipSelection, createChipTray, displayChipCounts, returnChip, selectAllChips, selectChip, type ChipValue } from './betting-chips';

// The parts of the table that an online room and a remote seat at the physical table share.

export type Card = { rank: string; suit: string };
export type PlayerAction =
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'fold' }
  | { type: 'all-in' }
  | { type: 'raise'; raiseTo: number };
export type PlayerActionNotification = {
  sequence: number;
  actorPlayerId: string;
  actorPlayerName: string;
  avatarDataUrl?: string;
  action: PlayerAction;
  raiseKind?: 'bet' | 'raise';
  amount?: number;
};

const suits: Record<string, string> = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' };
const chipNames: Record<ChipValue, string> = { 100: 'שחור', 50: 'כחול', 25: 'ירוק', 5: 'אדום', 1: 'לבן', 0.1: 'עשירית' };


export function actionPresentation(notice: PlayerActionNotification) {
  const amount = notice.amount?.toLocaleString('he-IL');
  if (notice.action.type === 'check') return { icon: '✓', label: 'צ׳ק', tone: 'check' };
  if (notice.action.type === 'fold') return { icon: '✕', label: 'פולד', tone: 'fold' };
  if (notice.action.type === 'call') return { icon: '=', label: amount ? `שולם ${amount}` : 'שולם', tone: 'call' };
  if (notice.action.type === 'all-in') return { icon: '▲', label: amount ? `אול אין ${amount}` : 'אול אין', tone: 'all-in' };
  const raiseAmount = (notice.amount ?? notice.action.raiseTo).toLocaleString('he-IL');
  return notice.raiseKind === 'bet'
    ? { icon: '↑', label: `הימור ${raiseAmount}`, tone: 'bet' }
    : { icon: '⇈', label: `העלאה ${raiseAmount}`, tone: 'raise' };
}

export function cardKey(card: Card) {
  return `${card.rank}-${card.suit}`;
}

export function showdownPotLabel(index: number) {
  return index === 0 ? 'קופה ראשית' : `קופת צד ${index}`;
}

export function seatPosition(index: number, count: number): CSSProperties {
  const angle = (90 + (index * 360) / Math.max(1, count)) * Math.PI / 180;
  return {
    '--seat-x': `${50 + Math.cos(angle) * 43}%`,
    '--seat-y': `${50 + Math.sin(angle) * 42}%`,
    '--seat-mobile-x': `${50 + Math.cos(angle) * 40}%`,
    '--seat-mobile-y': `${50 + Math.sin(angle) * 42}%`,
    '--wager-x': `${50 + Math.cos(angle) * 28}%`,
    '--wager-y': `${50 + Math.sin(angle) * 34}%`,
    '--wager-mobile-x': `${50 + Math.cos(angle) * 25}%`,
    '--wager-mobile-y': `${50 + Math.sin(angle) * 34}%`,
  } as CSSProperties;
}

export function ChipAmount({ amount, className = '' }: { amount: number; className?: string }) {
  const counts = displayChipCounts(amount);
  return <span className={`chip-amount ${className}`} role="img" aria-label={`${amount.toLocaleString('he-IL')} צ׳יפים`}>
    {CHIP_VALUES.filter((value) => counts[value] > 0).map((value) => <span className="chip-amount-piece" key={value} aria-hidden="true"><b>×{counts[value]}</b><i className={`bet-chip bet-chip-${value}`}>{value}</i></span>)}
  </span>;
}

export function PlayingCard({ card, hidden = false, placeholder = false, highlighted = false }: { card?: Card; hidden?: boolean; placeholder?: boolean; highlighted?: boolean }) {
  if (placeholder) return <span className="playing-card playing-card-slot" aria-hidden="true" />;
  if (hidden || !card) return <span className="playing-card playing-card-back" aria-label="קלף סגור">♠</span>;
  const suit = suits[card.suit] ?? '?';
  const red = card.suit === 'hearts' || card.suit === 'diamonds';
  return <span className={`playing-card${red ? ' playing-card-red' : ''}${highlighted ? ' playing-card-winning' : ''}`} aria-label={`${card.rank} ${card.suit}`}><b>{card.rank}</b><i>{suit}</i></span>;
}

/** Double tap the table to check, drag the hole cards onto the felt to fold. */
export function useTableGestures({ isTurn, canCheck, canFold, busy, onCheck, onFold }: {
  isTurn: boolean; canCheck: boolean; canFold: boolean; busy: RefObject<boolean>; onCheck: () => void; onFold: () => void;
}) {
  const [cardDrag, setCardDrag] = useState<{ x: number; y: number }>();
  const feltRef = useRef<HTMLDivElement>(null);
  const cardDragRef = useRef<{ pointerId: number; startX: number; startY: number; moved: boolean } | undefined>(undefined);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | undefined>(undefined);

  useEffect(() => {
    if (isTurn) return;
    cardDragRef.current = undefined;
    setCardDrag(undefined);
  }, [isTurn]);

  function handleTablePointerUp(event: ReactPointerEvent<HTMLElement>) {
    if (!isTurn || !canCheck || busy.current || cardDragRef.current?.moved) {
      lastTapRef.current = undefined;
      return;
    }
    if (event.target instanceof Element && event.target.closest('button, a, input, select, textarea, dialog, [role="button"], [contenteditable="true"]')) {
      lastTapRef.current = undefined;
      return;
    }
    const now = performance.now();
    const previous = lastTapRef.current;
    if (previous && now - previous.time <= 350 && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 40) {
      lastTapRef.current = undefined;
      event.preventDefault();
      onCheck();
    } else {
      lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
    }
  }

  function startCardDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isTurn || !canFold || (event.pointerType === 'mouse' && event.button !== 0)) return;
    cardDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveCardDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = cardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const x = event.clientX - drag.startX;
    const y = event.clientY - drag.startY;
    if (Math.hypot(x, y) < 8 && !drag.moved) return;
    drag.moved = true;
    setCardDrag({ x, y });
  }

  function finishCardDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = cardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    cardDragRef.current = undefined;
    setCardDrag(undefined);
    const felt = feltRef.current?.getBoundingClientRect();
    if (!drag.moved || !felt || !isTurn || busy.current) return;
    const centerX = (felt.left + felt.right) / 2;
    const centerY = (felt.top + felt.bottom) / 2;
    if (Math.abs(event.clientX - centerX) <= Math.min(felt.width * .22, 150)
      && Math.abs(event.clientY - centerY) <= Math.min(felt.height * .19, 120)) {
      onFold();
    }
  }

  const holeCardHandlers = {
    onPointerDown: startCardDrag, onPointerMove: moveCardDrag, onPointerUp: finishCardDrag,
    onPointerCancel: () => { cardDragRef.current = undefined; setCardDrag(undefined); },
  };
  return { feltRef, cardDrag, handleTablePointerUp, holeCardHandlers };
}

type ChipTrayView = { street: string; raise?: { minRaiseTo: number; maxRaiseTo: number }; allInRaiseTo?: number };

/** Bets are built from chips. `wholeChips` is for the physical table, whose bets have no tenths. */
export function ChipTrayPanel({ view, ownSeat, isTurn, pending, wholeChips = false, onRaise, onAllIn }: {
  view: ChipTrayView; ownSeat: { stack: number; currentBet: number }; isTurn: boolean; pending: boolean; wholeChips?: boolean;
  onRaise: (raiseTo: number) => void; onAllIn: () => void;
}) {
  const [chipTray, setChipTray] = useState(() => createChipTray(ownSeat.stack));
  useEffect(() => { setChipTray(createChipTray(ownSeat.stack)); }, [ownSeat.stack, view.street]);
  useEffect(() => { if (!isTurn) setChipTray(createChipTray(ownSeat.stack)); }, [isTurn, ownSeat.stack]);

  const smallestChip = wholeChips ? 1 : 0.1;
  const selectedChipAmount = chipTotal(chipTray.selected);
  const selectedRaiseTo = Math.round((ownSeat.currentBet + selectedChipAmount) * 10) / 10;
  const canBetWithChips = Boolean(view.raise || view.allInRaiseTo !== undefined);
  const chipBetIsLegal = selectedChipAmount > 0
    && (selectedRaiseTo === view.allInRaiseTo || Boolean(view.raise && selectedRaiseTo >= view.raise.minRaiseTo && selectedRaiseTo <= view.raise.maxRaiseTo))
    && selectedChipAmount <= ownSeat.stack;

  function submitChipBet() {
    if (!chipBetIsLegal) return;
    if (selectedRaiseTo === view.allInRaiseTo) onAllIn(); else onRaise(selectedRaiseTo);
  }

  return <section className={`chip-tray${!isTurn || !canBetWithChips ? ' chip-tray-waiting' : ''}`} aria-label="הערימות שלכם בצ׳יפים">
      <div className="chip-tray-header"><span>{isTurn && view.raise ? `בחרו צ׳יפים · מינימום ${view.raise.minRaiseTo.toLocaleString('he-IL')}` : isTurn && view.allInRaiseTo !== undefined ? 'אפשר להיכנס אול אין גם בלי העלאה מלאה' : 'הצ׳יפים שלכם'}</span><strong>{isTurn && canBetWithChips && selectedChipAmount > 0 ? `נבחרו ${selectedChipAmount.toLocaleString('he-IL')} · עד ${selectedRaiseTo.toLocaleString('he-IL')}` : `${ownSeat.stack.toLocaleString('he-IL')} צ׳יפים`}</strong></div>
      <div className={`chip-piles${wholeChips ? ' chip-piles-whole' : ''}`} aria-label="הערימות שלכם">{CHIP_VALUES.filter((value) => !wholeChips || value >= 1).map((value) => <div className="chip-pile" key={value}>
        <strong aria-label={`${chipTray.available[value]} צ׳יפים בערך ${value}`}>×{chipTray.available[value]}</strong>
        <button type="button" className={`bet-chip bet-chip-${value}`} disabled={!isTurn || !canBetWithChips || pending || chipTray.available[value] === 0} onClick={() => setChipTray((current) => selectChip(current, value))} aria-label={`הוספת צ׳יפ ${chipNames[value]} בשווי ${value}`}>{value}</button>
        {isTurn && canBetWithChips ? value > smallestChip ? <button type="button" className="chip-break" disabled={pending || chipTray.available[value] === 0} onClick={() => setChipTray((current) => breakChip(current, value))} aria-label={`פריטת צ׳יפ ${chipNames[value]}`}>פריטה</button> : <span className="chip-break-spacer" /> : null}
      </div>)}</div>
      {isTurn && canBetWithChips ? <div className="chip-tray-actions"><div className="chip-tray-selected" aria-label="צ׳יפים שנבחרו"><span>על השולחן</span>{selectedChipAmount > 0 ? CHIP_VALUES.filter((value) => chipTray.selected[value] > 0).map((value) => <button type="button" key={value} className={`bet-chip bet-chip-${value}`} disabled={pending} onClick={() => setChipTray((current) => returnChip(current, value))} aria-label={`החזרת צ׳יפ ${chipNames[value]} בשווי ${value}`}><b>{value}</b><i>×{chipTray.selected[value]}</i></button>) : <small>בחרו צ׳יפים מהערימות</small>}</div>
      <div className="chip-tray-footer"><button type="button" className={`chip-bet-submit${selectedRaiseTo === view.allInRaiseTo ? ' chip-bet-all-in' : ''}`} disabled={pending || !chipBetIsLegal} onClick={submitChipBet}>{selectedRaiseTo === view.allInRaiseTo ? 'אול אין' : 'הימור'} · {selectedRaiseTo.toLocaleString('he-IL')}</button><button type="button" className="chip-all-in" title="בחירת כל הצ׳יפים; יש לאשר את ההימור" disabled={pending} onClick={() => setChipTray(selectAllChips)}>אול אין</button><button type="button" className="chip-reset" disabled={pending || selectedChipAmount === 0} onClick={() => setChipTray(clearChipSelection)}>איפוס</button></div></div> : null}
    </section>;
}
