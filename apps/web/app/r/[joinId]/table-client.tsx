'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import Link from 'next/link';
import { io } from 'socket.io-client';
import { parsePositiveInteger } from '../../numeric-input';
import { ProfileImage } from '../../profile-image';
import { RejoinPanel } from '../../rejoin-panel';
import { JackpotBadge } from '../../jackpot-badge';
import { CoachButton } from '../../coach/coach-button';
import { createTableRefresh } from '../../table-refresh';
import { TurnBanner } from '../../turn-banner';
import { formatChipsInBigBlinds } from '../../chips-in-blinds';
import { actionAudioIsReady, playActionSound, unlockActionAudio } from '../../action-sounds';
import { CHIP_VALUES, breakChip, chipTotal, clearChipSelection, createChipTray, displayChipCounts, returnChip, selectAllChips, selectChip, isChipAmount, type ChipValue } from '../../betting-chips';

declare const process: { env: { NODE_ENV?: string; NEXT_PUBLIC_GAME_URL?: string; NEXT_PUBLIC_SERVER_URL?: string } };

const SERVER_URL = process.env.NODE_ENV === 'production'
  ? '/server'
  : process.env.NEXT_PUBLIC_SERVER_URL ?? process.env.NEXT_PUBLIC_GAME_URL ?? 'http://localhost:3001';

type Card = { rank: string; suit: string };
type PlayerAction =
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'fold' }
  | { type: 'all-in' }
  | { type: 'raise'; raiseTo: number };
type PlayerActionNotification = {
  sequence: number;
  actorPlayerId: string;
  actorPlayerName: string;
  avatarDataUrl?: string;
  action: PlayerAction;
  raiseKind?: 'bet' | 'raise';
  amount?: number;
};
type Showdown = {
  winners: readonly { seatNumber: number; playerId: string; playerName: string; chipsWon: number; winningCards?: readonly Card[] }[];
  pots: readonly { amount: number; eligibleSeatNumbers: readonly number[]; winnerSeatNumbers: readonly number[]; payouts: readonly { seatNumber: number; amount: number }[] }[];
  uncalledReturns: readonly { seatNumber: number; amount: number }[];
};
type ExposedHand = {
  seatNumber: number;
  playerId: string;
  playerName: string;
  cards?: readonly { cardIndex: 0 | 1; card: Card }[];
  holeCards?: readonly [Card, Card];
  reason: 'all-in' | 'winner' | 'showdown' | 'voluntary';
};
type AllInRunout = { nextStreet: 'flop' | 'turn' | 'river' | 'showdown' };
type RabbitRunout = { nextStreet: 'flop' | 'turn' | 'river' };
type FinalSummary = {
  version: number;
  room: { joinId: string; initialStack: number; smallBlind: number; bigBlind: number };
  standings: readonly { playerId?: string; displayName: string; avatarDataUrl?: string; initialStack: number; addedChips?: number; totalBuyIn?: number; finalStack: number; net: number }[];
  handCount: number;
  recap?: {
    largestPot: { handNumber: number; amount: number } | null;
    biggestWin: { handNumber: number; playerId: string; amount: number } | null;
    playerStats: readonly { playerId: string; handsPlayed: number; handsWon: number }[];
  };
};
type PlayerView = {
  jackpot?: { contributionPerPlayer: number; contributions: readonly { playerId: string; amount: number }[]; payouts: readonly { playerId: string; amount: number }[] };
  rejoinRequestCount?: number;
  sequence?: number;
  hostPlayerId?: string;
  gameCompleted?: boolean;
  finalSummaryVisible?: boolean;
  isSittingOut?: boolean;
  lastAction?: PlayerActionNotification;
  recentActions?: readonly PlayerActionNotification[];
  preAction?: { type: 'check-fold' | 'call'; quotedToCall?: number };
  gameStartedAt?: string;
  turnDeadlineAt?: string;
  timeCardsRemaining?: number;
  playerId: string;
  street: 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
  dealerSeat: number;
  smallBlindSeat: number;
  bigBlindSeat: number;
  bigBlind: number;
  currentActorSeat: number;
  communityCards: readonly Card[];
  pot: number;
  toCall: number;
  waitingToCall?: number;
  raise?: { minRaiseTo: number; maxRaiseTo: number; minimumIncrement: number };
  allInRaiseTo?: number;
  holeCards: readonly [Card, Card] | readonly [];
  seats: readonly { seatNumber: number; playerId: string; playerName: string; avatarDataUrl?: string; stack: number; currentBet: number; isFolded: boolean; isSittingOut: boolean }[];
  exposedHands: readonly ExposedHand[];
  allInRunout?: AllInRunout;
  rabbitRunout?: RabbitRunout;
  showdown?: Showdown;
};
type ManagementView = {
  removedPlayers?: readonly { id: string; displayName: string; currentStack: number; rejoinRequestedAt: string | null }[];
  smallBlind: number;
  bigBlind: number;
  nextHandIsFinal: boolean;
  players: readonly { id: string; displayName: string; currentStack: number; isHost: boolean; leaveAfterHand: boolean; pendingChips: number; isSittingOut: boolean; rebuyDecisionPending: boolean }[];
};
const streetNames: Record<PlayerView['street'], string> = {
  preflop: 'לפני הפלופ', flop: 'פלופ', turn: 'טרן', river: 'ריבר', showdown: 'חשיפה',
};
const suits: Record<string, string> = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' };
const chipNames: Record<ChipValue, string> = { 100: 'שחור', 50: 'כחול', 25: 'ירוק', 5: 'אדום', 1: 'לבן', 0.1: 'עשירית' };

function isCard(value: unknown): value is Card {
  return value !== null && typeof value === 'object'
    && typeof (value as Record<string, unknown>).rank === 'string'
    && typeof (value as Record<string, unknown>).suit === 'string';
}

function isExposedHand(value: unknown): value is ExposedHand {
  if (value === null || typeof value !== 'object') return false;
  const hand = value as Record<string, unknown>;
  const cards = Array.isArray(hand.cards) && hand.cards.length >= 1 && hand.cards.length <= 2
    && hand.cards.every((entry) => entry !== null && typeof entry === 'object'
      && ((entry as Record<string, unknown>).cardIndex === 0 || (entry as Record<string, unknown>).cardIndex === 1)
      && isCard((entry as Record<string, unknown>).card))
    && new Set(hand.cards.map((entry) => (entry as Record<string, unknown>).cardIndex)).size === hand.cards.length;
  const legacyHand = Array.isArray(hand.holeCards) && hand.holeCards.length === 2 && hand.holeCards.every(isCard);
  return typeof hand.seatNumber === 'number'
    && typeof hand.playerId === 'string'
    && typeof hand.playerName === 'string'
    && (hand.reason === 'all-in' || hand.reason === 'winner' || hand.reason === 'showdown' || hand.reason === 'voluntary')
    && (cards || legacyHand);
}

function exposedCards(hand: ExposedHand): readonly { cardIndex: 0 | 1; card: Card }[] {
  return hand.cards ?? hand.holeCards?.map((card, cardIndex) => ({ cardIndex: cardIndex as 0 | 1, card })) ?? [];
}

function isAllInRunout(value: unknown): value is AllInRunout {
  return value !== null && typeof value === 'object'
    && ['flop', 'turn', 'river', 'showdown'].includes((value as Record<string, unknown>).nextStreet as string);
}

function isRabbitRunout(value: unknown): value is RabbitRunout {
  return value !== null && typeof value === 'object'
    && ['flop', 'turn', 'river'].includes((value as Record<string, unknown>).nextStreet as string);
}

function isShowdown(value: unknown): value is Showdown {
  if (value === null || typeof value !== 'object') return false;
  const showdown = value as Record<string, unknown>;
  return Array.isArray(showdown.winners)
    && showdown.winners.every((winner) => winner !== null && typeof winner === 'object'
      && Number.isSafeInteger((winner as Record<string, unknown>).seatNumber)
      && typeof (winner as Record<string, unknown>).playerName === 'string')
    && Array.isArray(showdown.pots)
    && showdown.pots.every((pot) => {
      if (pot === null || typeof pot !== 'object') return false;
      const record = pot as Record<string, unknown>;
      if (!isChipAmount(record.amount) || record.amount <= 0
        || !Array.isArray(record.eligibleSeatNumbers) || !record.eligibleSeatNumbers.every(Number.isSafeInteger)
        || !Array.isArray(record.winnerSeatNumbers) || !record.winnerSeatNumbers.every(Number.isSafeInteger)
        || !Array.isArray(record.payouts)) return false;
      const payouts = record.payouts as unknown[];
      return payouts.every((payout) => payout !== null && typeof payout === 'object'
        && Number.isSafeInteger((payout as Record<string, unknown>).seatNumber)
        && isChipAmount((payout as Record<string, unknown>).amount)
        && ((payout as Record<string, unknown>).amount as number) > 0)
        && payouts.reduce<number>((total, payout) => total + Math.round((payout as Record<string, number>).amount * 10), 0) === Math.round(record.amount * 10);
    })
    && Array.isArray(showdown.uncalledReturns);
}

function isPlayerAction(value: unknown): value is PlayerAction {
  if (value === null || typeof value !== 'object') return false;
  const action = value as Record<string, unknown>;
  return ['check', 'call', 'fold', 'all-in'].includes(action.type as string)
    || (action.type === 'raise' && isChipAmount(action.raiseTo));
}

function isPlayerActionNotification(value: unknown): value is PlayerActionNotification {
  if (value === null || typeof value !== 'object') return false;
  const notice = value as Record<string, unknown>;
  return Number.isSafeInteger(notice.sequence)
    && typeof notice.actorPlayerId === 'string'
    && typeof notice.actorPlayerName === 'string'
    && (notice.avatarDataUrl === undefined || typeof notice.avatarDataUrl === 'string')
    && (notice.raiseKind === undefined || notice.raiseKind === 'bet' || notice.raiseKind === 'raise')
    && (notice.amount === undefined || isChipAmount(notice.amount))
    && isPlayerAction(notice.action);
}

function actionPresentation(notice: PlayerActionNotification) {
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

function isFinalSummary(value: unknown, joinId: string): value is FinalSummary {
  if (value === null || typeof value !== 'object') return false;
  const summary = value as Record<string, unknown>;
  return (summary.version === 1 || summary.version === 2 || summary.version === 3)
    && summary.room !== null && typeof summary.room === 'object'
    && (summary.room as Record<string, unknown>).joinId === joinId
    && Array.isArray(summary.standings)
    && summary.standings.every((standing) => standing !== null && typeof standing === 'object'
      && ['displayName', 'initialStack', 'finalStack', 'net'].every((key) => typeof (standing as Record<string, unknown>)[key] === (key === 'displayName' ? 'string' : 'number'))
      && ((standing as Record<string, unknown>).avatarDataUrl === undefined || typeof (standing as Record<string, unknown>).avatarDataUrl === 'string'))
    && typeof summary.handCount === 'number';
}

export function isPlayerView(value: unknown): value is PlayerView {
  if (value === null || typeof value !== 'object') return false;
  const view = value as Record<string, unknown>;
  return typeof view.playerId === 'string'
    && (view.sequence === undefined || typeof view.sequence === 'number')
    && (view.hostPlayerId === undefined || typeof view.hostPlayerId === 'string')
    && (view.gameCompleted === undefined || typeof view.gameCompleted === 'boolean')
    && (view.finalSummaryVisible === undefined || typeof view.finalSummaryVisible === 'boolean')
    && (view.isSittingOut === undefined || typeof view.isSittingOut === 'boolean')
    && (view.lastAction === undefined || isPlayerActionNotification(view.lastAction))
    && (view.recentActions === undefined || (Array.isArray(view.recentActions) && view.recentActions.every(isPlayerActionNotification)))
    && (view.waitingToCall === undefined || isChipAmount(view.waitingToCall))
    && (view.preAction === undefined || (view.preAction !== null && typeof view.preAction === 'object'
      && (view.preAction as { type?: unknown }).type !== undefined
      && ['check-fold', 'call'].includes((view.preAction as { type: string }).type)))
    && (view.gameStartedAt === undefined || (typeof view.gameStartedAt === 'string' && Number.isFinite(Date.parse(view.gameStartedAt))))
    && (view.turnDeadlineAt === undefined || (typeof view.turnDeadlineAt === 'string' && Number.isFinite(Date.parse(view.turnDeadlineAt))))
    && (view.timeCardsRemaining === undefined || (Number.isSafeInteger(view.timeCardsRemaining) && (view.timeCardsRemaining as number) >= 0))
    && typeof view.street === 'string'
    && typeof view.dealerSeat === 'number'
    && typeof view.smallBlindSeat === 'number'
    && typeof view.bigBlindSeat === 'number'
    && Number.isSafeInteger(view.bigBlind) && (view.bigBlind as number) > 0
    && typeof view.currentActorSeat === 'number'
    && typeof view.pot === 'number'
    && typeof view.toCall === 'number'
    && Array.isArray(view.communityCards) && view.communityCards.every(isCard)
    && Array.isArray(view.holeCards) && (view.holeCards.length === 2 || (view.holeCards.length === 0 && view.isSittingOut === true)) && view.holeCards.every(isCard)
    && Array.isArray(view.seats) && view.seats.every((seat) => seat !== null && typeof seat === 'object'
      && typeof (seat as Record<string, unknown>).playerName === 'string'
      && typeof (seat as Record<string, unknown>).isSittingOut === 'boolean'
      && ((seat as Record<string, unknown>).avatarDataUrl === undefined || typeof (seat as Record<string, unknown>).avatarDataUrl === 'string'))
    && Array.isArray(view.exposedHands) && view.exposedHands.every(isExposedHand)
    && (view.raise === undefined || (view.raise !== null && typeof view.raise === 'object'
      && ['minRaiseTo', 'maxRaiseTo', 'minimumIncrement'].every((key) => typeof (view.raise as Record<string, unknown>)[key] === 'number')))
    && (view.allInRaiseTo === undefined || (isChipAmount(view.allInRaiseTo) && view.allInRaiseTo > 0))
    && (view.allInRunout === undefined || isAllInRunout(view.allInRunout))
    && (view.rabbitRunout === undefined || isRabbitRunout(view.rabbitRunout))
    && (view.showdown === undefined || isShowdown(view.showdown));
}

function cardKey(card: Card) {
  return `${card.rank}-${card.suit}`;
}

function showdownPotLabel(index: number) {
  return index === 0 ? 'קופה ראשית' : `קופת צד ${index}`;
}

function seatPosition(index: number, count: number): CSSProperties {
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

function ChipAmount({ amount, className = '' }: { amount: number; className?: string }) {
  const counts = displayChipCounts(amount);
  return <span className={`chip-amount ${className}`} role="img" aria-label={`${amount.toLocaleString('he-IL')} צ׳יפים`}>
    {CHIP_VALUES.filter((value) => counts[value] > 0).map((value) => <span className="chip-amount-piece" key={value} aria-hidden="true"><b>×{counts[value]}</b><i className={`bet-chip bet-chip-${value}`}>{value}</i></span>)}
  </span>;
}

function PlayingCard({ card, hidden = false, placeholder = false, highlighted = false }: { card?: Card; hidden?: boolean; placeholder?: boolean; highlighted?: boolean }) {
  if (placeholder) return <span className="playing-card playing-card-slot" aria-hidden="true" />;
  if (hidden || !card) return <span className="playing-card playing-card-back" aria-label="קלף סגור">♠</span>;
  const suit = suits[card.suit] ?? '?';
  const red = card.suit === 'hearts' || card.suit === 'diamonds';
  return <span className={`playing-card${red ? ' playing-card-red' : ''}${highlighted ? ' playing-card-winning' : ''}`} aria-label={`${card.rank} ${card.suit}`}><b>{card.rank}</b><i>{suit}</i></span>;
}

export default function TableClient({ joinId, isHost, networkActive = true }: { joinId: string; isHost: boolean; networkActive?: boolean }) {
  const [view, setView] = useState<PlayerView>();
  const [avatarByPlayerId, setAvatarByPlayerId] = useState<Readonly<Record<string, string | null>>>({});
  const [status, setStatus] = useState('מתחברים לשולחן…');
  const [chipTray, setChipTray] = useState(() => createChipTray(0));
  const [pending, setPending] = useState(false);
  const [startingNextHand, setStartingNextHand] = useState(false);
  const [revealingSummary, setRevealingSummary] = useState(false);
  const [continueDialogOpen, setContinueDialogOpen] = useState(false);
  const [continuingHand, setContinuingHand] = useState(false);
  const [advancingRunout, setAdvancingRunout] = useState(false);
  const [advancingRabbitRunout, setAdvancingRabbitRunout] = useState(false);
  const [revealingCardIndex, setRevealingCardIndex] = useState<0 | 1>();
  const [cardDrag, setCardDrag] = useState<{ x: number; y: number }>();
  const [waitingForNextHand, setWaitingForNextHand] = useState(false);
  const [membershipLost, setMembershipLost] = useState(false);
  const [restorationError, setRestorationError] = useState('');
  const [seatActions, setSeatActions] = useState<ReadonlyMap<string, PlayerActionNotification>>(() => new Map());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [turnClock, setTurnClock] = useState<{ deadlineAt?: string; seconds: number }>({ seconds: 60 });
  // Never show the previous turn's final seconds after a new deadline arrives.
  const turnSeconds = turnClock.deadlineAt === view?.turnDeadlineAt ? turnClock.seconds : 60;
  const [usingTimeCard, setUsingTimeCard] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);
  const [savingPreAction, setSavingPreAction] = useState(false);
  const [activePotIndex, setActivePotIndex] = useState(0);
  const [finalSummary, setFinalSummary] = useState<FinalSummary>();
  const [downloadingSummary, setDownloadingSummary] = useState(false);
  const [managingPlayerId, setManagingPlayerId] = useState<string>();
  const [managementOpen, setManagementOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);
  const [management, setManagement] = useState<ManagementView>();
  const [managementBusy, setManagementBusy] = useState(false);
  const [rebuyPlayerId, setRebuyPlayerId] = useState<string>();
  const [smallBlind, setSmallBlind] = useState('1');
  const [bigBlind, setBigBlind] = useState('2');
  const [topUpAmounts, setTopUpAmounts] = useState<Record<string, string>>({});
  const selectedSmallBlind = parsePositiveInteger(smallBlind);
  const selectedBigBlind = parsePositiveInteger(bigBlind);
  const validBlinds = selectedSmallBlind !== undefined && selectedSmallBlind <= 100_000
    && selectedBigBlind !== undefined && selectedBigBlind <= 100_000 && selectedBigBlind > selectedSmallBlind;
  const socketRef = useRef<ReturnType<typeof io> | null>(null);
  const latestSequenceRef = useRef(-1);
  const viewRef = useRef<PlayerView | undefined>(undefined);
  const actionPendingRef = useRef(false);
  const feltRef = useRef<HTMLDivElement>(null);
  const cardDragRef = useRef<{ pointerId: number; startX: number; startY: number; moved: boolean } | undefined>(undefined);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | undefined>(undefined);
  const actionStreamInitializedRef = useRef(false);
  const seenActionSequenceRef = useRef(-1);
  const previousStreetRef = useRef<PlayerView['street'] | undefined>(undefined);
  const expiryRequestRef = useRef<string | undefined>(undefined);
  const seenSoundSequenceRef = useRef<number | undefined>(undefined);
  const skipRecoveredSoundsRef = useRef(false);
  const soundTimeoutsRef = useRef<Set<ReturnType<typeof globalThis.setTimeout>>>(new Set());

  useEffect(() => {
    try {
      const saved = globalThis.localStorage.getItem('holdem-action-sound-enabled') !== 'false';
      soundEnabledRef.current = saved;
      setSoundEnabled(saved);
    } catch { /* Storage is optional. */ }
    const unlock = () => { if (soundEnabledRef.current) void unlockActionAudio(); };
    const resume = () => {
      skipRecoveredSoundsRef.current = true;
      if (globalThis.document.visibilityState === 'visible') unlock();
    };
    globalThis.document.addEventListener('click', unlock);
    globalThis.document.addEventListener('keydown', unlock);
    globalThis.document.addEventListener('visibilitychange', resume);
    globalThis.addEventListener('focus', resume);
    globalThis.addEventListener('offline', resume);
    return () => {
      globalThis.document.removeEventListener('click', unlock);
      globalThis.document.removeEventListener('keydown', unlock);
      globalThis.document.removeEventListener('visibilitychange', resume);
      globalThis.removeEventListener('focus', resume);
      globalThis.removeEventListener('offline', resume);
      for (const timer of soundTimeoutsRef.current) globalThis.clearTimeout(timer);
      soundTimeoutsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!view) return;
    const sequence = view.sequence ?? -1;
    if (seenSoundSequenceRef.current === undefined || skipRecoveredSoundsRef.current) {
      seenSoundSequenceRef.current = sequence;
      skipRecoveredSoundsRef.current = false;
      return;
    }
    const fresh = (view.recentActions ?? (view.lastAction ? [view.lastAction] : []))
      .filter((notice) => notice.sequence > seenSoundSequenceRef.current! && notice.sequence <= sequence)
      .sort((left, right) => left.sequence - right.sequence);
    seenSoundSequenceRef.current = Math.max(seenSoundSequenceRef.current, sequence);
    if (!soundEnabled || globalThis.document.visibilityState !== 'visible') return;
    fresh.forEach((notice, index) => {
      const kind = notice.action.type === 'fold'
        ? 'fold'
        : notice.action.type === 'check'
          ? 'check'
          : 'chips';
      const own = notice.actorPlayerId === view.playerId;
      const timer = globalThis.setTimeout(() => {
        soundTimeoutsRef.current.delete(timer);
        playActionSound(kind, own);
      }, index * 170);
      soundTimeoutsRef.current.add(timer);
    });
  }, [view, soundEnabled]);
  const turnAlertRef = useRef<{ identity: string; observedSequence: number; vibrated: boolean; soundNotified: boolean } | undefined>(undefined);

  useEffect(() => { viewRef.current = view; }, [view]);
  const avatarRoster = view?.seats.map((seat) => seat.playerId).sort().join('.') ?? '';
  useEffect(() => {
    if (!avatarRoster || !networkActive) return;
    let active = true;
    let retry: ReturnType<typeof globalThis.setTimeout> | undefined;
    const controller = new AbortController();
    let attempts = 0;
    const loadAvatars = async () => {
      try {
        const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/avatars?roster=${encodeURIComponent(avatarRoster)}`, {
          credentials: 'include', signal: controller.signal,
        });
        if (!response.ok) throw new Error('Avatar roster unavailable');
        const result: unknown = await response.json();
        if (!result || typeof result !== 'object' || !('avatars' in result) || !Array.isArray(result.avatars)) throw new Error('Invalid avatar roster');
        const avatars: Record<string, string | null> = {};
        for (const entry of result.avatars) {
          if (!entry || typeof entry.id !== 'string' || (entry.avatarDataUrl !== null && typeof entry.avatarDataUrl !== 'string')) throw new Error('Invalid avatar');
          avatars[entry.id] = entry.avatarDataUrl;
        }
        if (active) setAvatarByPlayerId(avatars);
      } catch {
        if (active && attempts < 3) retry = globalThis.setTimeout(() => { attempts += 1; void loadAvatars(); }, 1_500 * 2 ** attempts);
      }
    };
    void loadAvatars();
    return () => {
      active = false;
      controller.abort();
      if (retry !== undefined) globalThis.clearTimeout(retry);
    };
  }, [avatarRoster, joinId, networkActive]);

  useEffect(() => {
    if (!networkActive || membershipLost) return;
    let active = true;
    let reconnecting = false;
    const transport = createTableRefresh({
      url: `${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game`,
      validate: isPlayerView,
      currentSequence: () => latestSequenceRef.current,
      onView: (next) => {
        reconnecting = false;
        latestSequenceRef.current = next.sequence ?? latestSequenceRef.current;
        setWaitingForNextHand(false);
        setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
        setStatus(next.street === 'showdown' ? 'היד הסתיימה' : 'מחוברים לשולחן');
      },
      onUnchanged: () => {
        if (!reconnecting) return;
        reconnecting = false;
        setStatus(viewRef.current?.street === 'showdown' ? 'היד הסתיימה' : 'מחוברים לשולחן');
      },
      onUnauthorized: () => setMembershipLost(true),
      onWaiting: () => {
        reconnecting = false;
        setWaitingForNextHand(true);
        setStatus('הצטרפתם בין ידיים — ממתינים למארח שיתחיל את היד הבאה…');
      },
      onError: (kind) => {
        reconnecting = true;
        setStatus(kind === 'INVALID_STATE' ? 'לא הצלחנו לעדכן את השולחן — מנסים שוב…' : 'החיבור נותק זמנית — מתחברים מחדש…');
      },
    });
    const refresh = transport.refresh;

    // Socket.IO is available for a standalone server. Vercel's same-origin
    // function cannot keep a WebSocket open; avoid repeated failed handshakes.
    // Authenticated conditional HTTP reads remain its live/reconnect path.
    const socketOptions = {
      path: SERVER_URL.startsWith('http') ? '/socket.io' : '/server/socket.io',
      withCredentials: true,
      auth: { roomJoinId: joinId },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 10_000,
      randomizationFactor: 0.35,
      timeout: 8_000,
    };
    const socket = SERVER_URL.startsWith('http') ? io(SERVER_URL, socketOptions) : null;
    socketRef.current = socket;
    socket?.on('connect', () => { void refresh(); });
    socket?.on('game:state', (next: unknown) => {
      if (!active || !isPlayerView(next)) return;
      if ((next.sequence ?? 0) < latestSequenceRef.current) return;
      latestSequenceRef.current = next.sequence ?? latestSequenceRef.current;
      reconnecting = false;
      setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
      setStatus(next.street === 'showdown' ? 'היד הסתיימה' : 'מחוברים לשולחן');
    });
    socket?.on('game:error', () => { void refresh(); });
    socket?.on('disconnect', () => {
      reconnecting = true;
      if (active) setStatus('החיבור נותק זמנית — מתחברים מחדש…');
    });

    const restoreAfterResume = () => { void refresh(); };
    const onVisibilityChange = () => {
      if (globalThis.document.visibilityState === 'visible') restoreAfterResume();
    };
    // Vercel's portable realtime path is authenticated HTTP polling. Schedule
    // the next read only after the prior one finishes so slow mobile networks
    // cannot build a stale request queue, while keeping turn hand-offs fast.
    let pollTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
    const poll = async () => {
      if (globalThis.document.visibilityState === 'visible') await refresh();
      if (!active) return;
      const current = viewRef.current;
      const ownSeat = current?.seats.find((seat) => seat.playerId === current.playerId);
      const ownTurn = current && ownSeat && !current.gameCompleted && current.street !== 'showdown'
        && !current.allInRunout && ownSeat.seatNumber === current.currentActorSeat;
      const delay = ownTurn ? 750 : current?.street === 'showdown' ? 2_000 : 1_500;
      pollTimer = globalThis.setTimeout(() => { void poll(); }, delay);
    };
    void poll();
    globalThis.addEventListener('focus', restoreAfterResume);
    globalThis.addEventListener('online', restoreAfterResume);
    globalThis.document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      transport.dispose();
      socket?.close();
      socketRef.current = null;
      if (pollTimer !== undefined) globalThis.clearTimeout(pollTimer);
      globalThis.removeEventListener('focus', restoreAfterResume);
      globalThis.removeEventListener('online', restoreAfterResume);
      globalThis.document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [joinId, networkActive, membershipLost]);

  useEffect(() => {
    if (!view) return;
    const viewSequence = view.sequence ?? -1;
    const streetChanged = previousStreetRef.current !== undefined && previousStreetRef.current !== view.street;
    previousStreetRef.current = view.street;
    if (!actionStreamInitializedRef.current) {
      actionStreamInitializedRef.current = true;
      seenActionSequenceRef.current = viewSequence;
      return;
    }
    if (!view.lastAction || view.lastAction.sequence <= seenActionSequenceRef.current) {
      seenActionSequenceRef.current = Math.max(seenActionSequenceRef.current, viewSequence);
      if (streetChanged) setSeatActions(new Map());
      return;
    }
    seenActionSequenceRef.current = view.lastAction.sequence;
    const notice = view.lastAction;
    if (streetChanged) {
      setSeatActions(new Map());
    } else {
      setSeatActions((current) => new Map(current).set(notice.actorPlayerId, notice));
    }
  }, [view]);

  useEffect(() => {
    if (view?.street !== 'showdown') return;
    setSeatActions(new Map());
  }, [view?.street]);

  useEffect(() => {
    if (!view?.gameStartedAt) return;
    const startedAt = Date.parse(view.gameStartedAt);
    const update = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1_000)));
    update();
    const timer = globalThis.setInterval(update, 1_000);
    return () => globalThis.clearInterval(timer);
  }, [view?.gameStartedAt]);

  const ownSeat = useMemo(() => view?.seats.find((seat) => seat.playerId === view.playerId), [view]);
  const selectedChipAmount = chipTotal(chipTray.selected);
  const selectedRaiseTo = Math.round(((ownSeat?.currentBet ?? 0) + selectedChipAmount) * 10) / 10;
  const canBetWithChips = Boolean(view?.raise || view?.allInRaiseTo !== undefined);
  const chipBetIsLegal = Boolean(view && ownSeat && selectedChipAmount > 0
    && (selectedRaiseTo === view.allInRaiseTo || (view.raise && selectedRaiseTo >= view.raise.minRaiseTo && selectedRaiseTo <= view.raise.maxRaiseTo))
    && selectedChipAmount <= ownSeat.stack);
  const bustedPlayers = management?.players.filter((player) => player.rebuyDecisionPending) ?? [];
  const selectedRebuyPlayer = bustedPlayers.find((player) => player.id === rebuyPlayerId);
  const orderedSeats = useMemo(() => {
    if (!view) return [];
    const ownIndex = view.seats.findIndex((seat) => seat.playerId === view.playerId);
    if (ownIndex < 0) return [...view.seats];
    return [...view.seats.slice(ownIndex), ...view.seats.slice(0, ownIndex)];
  }, [view]);
  const isTurn = Boolean(view && ownSeat && !view.gameCompleted && view.currentActorSeat === ownSeat.seatNumber && view.street !== 'showdown' && !view.allInRunout);
  const callIsAllIn = Boolean(isTurn && ownSeat && view && view.toCall > 0 && view.toCall >= ownSeat.stack);
  const callAmount = Math.min(view?.toCall ?? 0, ownSeat?.stack ?? 0);

  useEffect(() => {
    if (!isTurn || !view || !ownSeat || ownSeat.stack <= 0 || ownSeat.isFolded || ownSeat.isSittingOut || view.holeCards.length !== 2) {
      turnAlertRef.current = undefined;
      return;
    }

    const identity = `${joinId}:${view.playerId}:${view.street}:${view.holeCards.map(cardKey).join(',')}`;
    const previous = turnAlertRef.current;
    const actionSequence = view.lastAction?.sequence;
    const observedSequence = Math.max(view.sequence ?? -1, actionSequence ?? -1);
    // Repeated polling, reconnects, and time-card extensions keep the same
    // alert. A newer player action can hand the turn back between two polls.
    if (!previous || previous.identity !== identity || (actionSequence !== undefined && actionSequence > previous.observedSequence)) {
      turnAlertRef.current = { identity, observedSequence, vibrated: false, soundNotified: false };
    } else {
      previous.observedSequence = Math.max(previous.observedSequence, observedSequence);
    }
    const turn = turnAlertRef.current!;
    if (!turn.soundNotified && soundEnabled && actionAudioIsReady() && globalThis.document.visibilityState === 'visible') {
      turn.soundNotified = true;
      playActionSound('turn');
    }
    if (turn.vibrated || typeof globalThis.navigator.vibrate !== 'function') return;

    const notify = () => {
      if (turn.vibrated || turnAlertRef.current !== turn || globalThis.document.visibilityState !== 'visible') return;
      // Browsers require an interaction with the page before allowing haptics.
      if (globalThis.navigator.userActivation && !globalThis.navigator.userActivation.hasBeenActive) return;
      try {
        turn.vibrated = globalThis.navigator.vibrate(80);
      } catch {
        // Missing hardware or browser restrictions must not interrupt play.
      }
    };
    notify();
    globalThis.document.addEventListener('visibilitychange', notify);
    globalThis.document.addEventListener('click', notify);
    globalThis.document.addEventListener('keyup', notify);
    globalThis.addEventListener('focus', notify);
    return () => {
      globalThis.document.removeEventListener('visibilitychange', notify);
      globalThis.document.removeEventListener('click', notify);
      globalThis.document.removeEventListener('keyup', notify);
      globalThis.removeEventListener('focus', notify);
    };
  }, [joinId, isTurn, view, ownSeat, soundEnabled]);

  useEffect(() => {
    if (!networkActive) return;
    const deadline = view?.turnDeadlineAt ? Date.parse(view.turnDeadlineAt) : Number.NaN;
    if (!view || !Number.isFinite(deadline) || view.street === 'showdown' || view.allInRunout) {
      setTurnClock({ seconds: 0 });
      return;
    }
    const expiryKey = `${view.sequence ?? -1}:${view.turnDeadlineAt}`;
    const update = () => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1_000));
      setTurnClock((current) => current.deadlineAt === view.turnDeadlineAt && current.seconds === seconds
        ? current : { deadlineAt: view.turnDeadlineAt, seconds });
      if (seconds !== 0 || expiryRequestRef.current === expiryKey) return;
      expiryRequestRef.current = expiryKey;
      void globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/turn/expire`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      }).then(async (response) => {
        const next = await response.json();
        if (response.ok && isPlayerView(next)) {
          latestSequenceRef.current = Math.max(latestSequenceRef.current, next.sequence ?? 0);
          setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
        }
      }).catch(() => undefined);
    };
    update();
    const timer = globalThis.setInterval(update, 250);
    return () => globalThis.clearInterval(timer);
  }, [joinId, networkActive, view?.sequence, view?.turnDeadlineAt, view?.street, view?.allInRunout?.nextStreet]);
  const exposedBySeat = useMemo(() => new Map(view?.exposedHands.map((hand) => [hand.seatNumber, hand])), [view]);
  const ownExposedCardIndexes = useMemo(() => {
    const exposedHand = view?.exposedHands.find((hand) => hand.playerId === view.playerId);
    return new Set(exposedHand ? exposedCards(exposedHand).map((entry) => entry.cardIndex) : []);
  }, [view]);
  const ownHoleCards = view?.holeCards.length === 2 ? view.holeCards : undefined;
  const showdownPotSignature = view?.showdown?.pots.map((pot) => `${pot.amount}:${pot.payouts.map((payout) => `${payout.seatNumber}-${payout.amount}`).join(',')}`).join('|') ?? '';
  const safeActivePotIndex = Math.min(activePotIndex, Math.max(0, (view?.showdown?.pots.length ?? 1) - 1));
  const activeShowdownPot = view?.showdown?.pots[safeActivePotIndex];
  const winnerSeatNumbers = useMemo(() => new Set(activeShowdownPot?.winnerSeatNumbers ?? []), [activeShowdownPot]);
  const eligibleSeatNumbers = useMemo(() => new Set(activeShowdownPot?.eligibleSeatNumbers ?? []), [activeShowdownPot]);
  const winningCardKeys = useMemo(() => {
    if (!view?.showdown || !activeShowdownPot) return new Set<string>();
    return new Set(view.showdown.winners
      .filter((winner) => activeShowdownPot.winnerSeatNumbers.includes(winner.seatNumber))
      .flatMap((winner) => winner.winningCards?.map(cardKey) ?? []));
  }, [view?.showdown, activeShowdownPot]);
  const uncalledReturnBySeat = useMemo(() => new Map(view?.showdown?.uncalledReturns?.map((returned) => [returned.seatNumber, returned.amount]) ?? []), [view?.showdown]);
  const displayedPot = view?.showdown?.pots.reduce((total, pot) => total + pot.amount, 0) ?? view?.pot ?? 0;
  const canRevealAtShowdown = Boolean(
    view?.street === 'showdown'
    && !view.finalSummaryVisible
    && ownSeat
    && ownHoleCards
    && ownExposedCardIndexes.size < 2,
  );
  const isCurrentHost = Boolean(view && (view.hostPlayerId ? view.hostPlayerId === view.playerId : isHost));
  const gameTime = `${Math.floor(elapsedSeconds / 3_600).toString().padStart(2, '0')}:${Math.floor((elapsedSeconds % 3_600) / 60).toString().padStart(2, '0')}:${(elapsedSeconds % 60).toString().padStart(2, '0')}`;

  useEffect(() => {
    setActivePotIndex(0);
  }, [showdownPotSignature]);

  useEffect(() => {
    const potCount = view?.showdown?.pots.length ?? 0;
    if (potCount < 2 || activePotIndex >= potCount - 1) return;
    const timer = globalThis.setTimeout(() => setActivePotIndex((current) => Math.min(current + 1, potCount - 1)), 4_500);
    return () => globalThis.clearTimeout(timer);
  }, [showdownPotSignature, activePotIndex, view?.showdown?.pots.length]);

  useEffect(() => {
    setChipTray(createChipTray(ownSeat?.stack ?? 0));
  }, [ownSeat?.stack, view?.street]);

  useEffect(() => {
    if (!networkActive || !view?.gameCompleted || !view.finalSummaryVisible) return;
    let active = true;
    let attempts = 0;
    let retryTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
    const load = async () => {
      try {
        const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/final-summary`, { credentials: 'include', cache: 'no-store' });
        const body = await response.json();
        if (active && response.ok && isFinalSummary(body, joinId)) {
          setFinalSummary(body);
          return;
        }
      } catch {
        // The completed room and its summary are committed together, but a
        // retry also covers a transient serverless cold start or network gap.
      }
      if (active) retryTimer = globalThis.setTimeout(() => { void load(); }, Math.min(10_000, 350 * 2 ** attempts++));
    };
    void load();
    return () => {
      active = false;
      if (retryTimer !== undefined) globalThis.clearTimeout(retryTimer);
    };
  }, [joinId, networkActive, view?.gameCompleted, view?.finalSummaryVisible, view?.street]);

  useEffect(() => {
    if (!isTurn) {
      setChipTray(createChipTray(ownSeat?.stack ?? 0));
      cardDragRef.current = undefined;
      setCardDrag(undefined);
    }
  }, [isTurn, ownSeat?.stack]);

  useEffect(() => {
    if (!isCurrentHost || view?.gameCompleted) setManagementOpen(false);
  }, [isCurrentHost, view?.gameCompleted]);

  useEffect(() => {
    if (view?.street !== 'showdown' || !view.gameCompleted || view.finalSummaryVisible) setContinueDialogOpen(false);
  }, [view?.street, view?.gameCompleted, view?.finalSummaryVisible]);

  useEffect(() => {
    if (!managementOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setManagementOpen(false);
    };
    globalThis.document.addEventListener('keydown', closeOnEscape);
    return () => globalThis.document.removeEventListener('keydown', closeOnEscape);
  }, [managementOpen]);

  useEffect(() => {
    if (isCurrentHost && view?.street === 'showdown' && !view.finalSummaryVisible) void loadManagement();
  }, [isCurrentHost, view?.street, view?.sequence, view?.finalSummaryVisible]);

  useEffect(() => {
    if (isCurrentHost && managementOpen) void loadManagement();
  }, [isCurrentHost, managementOpen, view?.rejoinRequestCount]);

  function handleTablePointerUp(event: ReactPointerEvent<HTMLElement>) {
    if (!isTurn || view?.toCall !== 0 || actionPendingRef.current || cardDragRef.current?.moved) {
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
      void act({ type: 'check' });
    } else {
      lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
    }
  }

  function startCardDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isTurn || pending || ownSeat?.isFolded || view?.holeCards.length !== 2 || (event.pointerType === 'mouse' && event.button !== 0)) return;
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
    if (!drag.moved || !felt || !isTurn || actionPendingRef.current) return;
    const centerX = (felt.left + felt.right) / 2;
    const centerY = (felt.top + felt.bottom) / 2;
    if (Math.abs(event.clientX - centerX) <= Math.min(felt.width * .22, 150)
      && Math.abs(event.clientY - centerY) <= Math.min(felt.height * .19, 120)) {
      void act({ type: 'fold' });
    }
  }

  async function act(action: PlayerAction) {
    if (!isTurn || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setPending(true);
    const clientActionId = globalThis.crypto.randomUUID();
    const submittedSequence = view?.sequence ?? -1;
    try {
      const socket = socketRef.current;
      // A standalone game server can acknowledge actions over Socket.IO.
      // On the same-origin Vercel deployment, send the authoritative HTTP
      // request immediately instead of paying a WebSocket timeout first.
      if (SERVER_URL.startsWith('http') && socket?.connected) {
        const acknowledged = await new Promise<PlayerView | undefined>((resolve) => {
          const timeout = globalThis.setTimeout(() => resolve(undefined), 1_200);
          socket.emit('game:action', { clientActionId, action }, (result: unknown) => {
            globalThis.clearTimeout(timeout);
            const candidate = result && typeof result === 'object' ? (result as { view?: unknown }).view : undefined;
            resolve(isPlayerView(candidate) ? candidate : undefined);
          });
        });
        if (acknowledged) {
          latestSequenceRef.current = Math.max(latestSequenceRef.current, acknowledged.sequence ?? 0);
          setView((current) => ({ ...acknowledged, gameStartedAt: acknowledged.gameStartedAt ?? current?.gameStartedAt }));
          setStatus(acknowledged.street === 'showdown' ? 'היד הסתיימה' : 'מחוברים לשולחן');
          return;
        }
      }
      let next: unknown;
      let accepted = false;
      for (let attempt = 0; attempt < 2 && !accepted; attempt += 1) {
        try {
          const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/actions`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ clientActionId, action }),
          });
          next = await response.json();
          accepted = response.ok && isPlayerView(next);
        } catch {
          accepted = false;
        }
        if (!accepted && attempt === 0) await new Promise((resolve) => globalThis.setTimeout(resolve, 180));
      }
      if (!accepted || !isPlayerView(next)) throw new Error('Action unavailable');
      latestSequenceRef.current = Math.max(latestSequenceRef.current, next.sequence ?? 0);
      setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
      setStatus(next.street === 'showdown' ? 'היד הסתיימה' : 'מחוברים לשולחן');
    } catch {
      try {
        const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game`, { credentials: 'include', cache: 'no-store' });
        const recovered = await response.json();
        if (response.ok && isPlayerView(recovered) && (recovered.sequence ?? -1) > submittedSequence) {
          latestSequenceRef.current = Math.max(latestSequenceRef.current, recovered.sequence ?? 0);
          setView((current) => ({ ...recovered, gameStartedAt: recovered.gameStartedAt ?? current?.gameStartedAt }));
          setStatus(recovered.street === 'showdown' ? 'היד הסתיימה' : 'מחוברים לשולחן');
        } else {
          setStatus('הפעולה לא זמינה כרגע. נסו שוב.');
        }
      } catch {
        setStatus('הפעולה לא זמינה כרגע. נסו שוב.');
      }
    } finally {
      actionPendingRef.current = false;
      setPending(false);
    }
  }

  async function selectPreAction(type: 'check-fold' | 'call') {
    if (!view || isTurn || savingPreAction) return;
    const selected = view.preAction?.type === type ? null : type;
    const street = view.street;
    setSavingPreAction(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/pre-action`, {
        method: 'PUT', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: selected }),
      });
      const body = await response.json();
      if (!response.ok || !body || typeof body !== 'object') throw new Error('Pre-action unavailable');
      setView((current) => current && current.street === street && current.currentActorSeat !== ownSeat?.seatNumber
        ? { ...current, preAction: body.preAction ?? undefined }
        : current);
    } catch {
      setStatus('לא הצלחנו לשמור את הפעולה מראש. נסו שוב.');
    } finally {
      setSavingPreAction(false);
    }
  }

  function toggleSound() {
    const next = !soundEnabled;
    if (!next) {
      for (const timer of soundTimeoutsRef.current) globalThis.clearTimeout(timer);
      soundTimeoutsRef.current.clear();
    }
    soundEnabledRef.current = next;
    setSoundEnabled(next);
    try { globalThis.localStorage.setItem('holdem-action-sound-enabled', String(next)); } catch { /* Storage is optional. */ }
    if (next) void unlockActionAudio().then((ready) => {
      if (ready && !isTurn) playActionSound('check');
    });
  }

  function submitChipBet() {
    if (!view || !chipBetIsLegal) return;
    void act(selectedRaiseTo === view.allInRaiseTo ? { type: 'all-in' } : { type: 'raise', raiseTo: selectedRaiseTo });
  }

  async function startNextHand() {
    if (!isCurrentHost || view?.street !== 'showdown' || startingNextHand) return;
    setStartingNextHand(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/next-hand`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      });
      if (!response.ok) throw new Error('Next hand unavailable');
      setManagement((current) => current ? { ...current, nextHandIsFinal: false } : current);
      setStatus('מחלקים את היד הבאה…');
    } catch {
      setStatus('לא הצלחנו להתחיל את היד הבאה. נסו שוב.');
    } finally {
      setStartingNextHand(false);
    }
  }

  async function revealFinalSummary() {
    if (!isCurrentHost || !view?.gameCompleted || view.finalSummaryVisible || revealingSummary) return;
    setRevealingSummary(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/final-summary/reveal`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      });
      if (!response.ok) throw new Error('Final summary reveal unavailable');
      setStatus('מציגים את הסיכום הסופי לכולם…');
    } catch {
      setStatus('לא הצלחנו להציג את הסיכום הסופי. נסו שוב.');
    } finally {
      setRevealingSummary(false);
    }
  }

  async function continueAfterFinalHand(finalHand: boolean) {
    if (!isCurrentHost || !view?.gameCompleted || view.finalSummaryVisible || continuingHand) return;
    setContinuingHand(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/continue`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ finalHand }),
      });
      if (!response.ok) throw new Error('Continuation unavailable');
      setContinueDialogOpen(false);
      setStatus(finalHand ? 'מחלקים עוד יד אחרונה…' : 'ממשיכים לשחק…');
    } catch {
      setStatus('לא הצלחנו להתחיל עוד יד. נסו שוב.');
    } finally {
      setContinuingHand(false);
    }
  }

  async function loadManagement() {
    if (!isCurrentHost) return;
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management`, { credentials: 'include', cache: 'no-store' });
      const next = await response.json() as ManagementView;
      if (!response.ok || !Array.isArray(next.players)) throw new Error('Management unavailable');
      setManagement(next);
      setSmallBlind(String(next.smallBlind));
      setBigBlind(String(next.bigBlind));
    } catch {
      setStatus('לא הצלחנו לטעון את ניהול השולחן. נסו שוב.');
    }
  }

  async function restoreRemovedPlayer(playerId: string) {
    if (!isCurrentHost || managementBusy) return;
    setManagementBusy(true);
    setRestorationError('');
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management/players/${encodeURIComponent(playerId)}/restore`, { method: 'POST', credentials: 'include' });
      if (!response.ok) throw new Error();
      await loadManagement();
      setStatus('השחקן חזר עם היתרה שלו ויוכל להשתתף מהיד הבאה.');
    } catch { setRestorationError('לא הצלחנו להחזיר את השחקן. בדקו שיש מקום בשולחן ושהמשחק עדיין פעיל.'); }
    finally { setManagementBusy(false); }
  }

  async function scheduleFinalHand(enabled: boolean) {
    if (!isCurrentHost || managementBusy) return;
    if (enabled && !globalThis.confirm('לסמן את היד הבאה כיד האחרונה של המשחק?')) return;
    setManagementBusy(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/final-hand`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }),
      });
      if (!response.ok) throw new Error('Final hand unavailable');
      await loadManagement();
      setStatus(enabled ? 'היד הבאה סומנה כיד האחרונה.' : 'סימון היד האחרונה בוטל.');
    } catch {
      setStatus('לא הצלחנו לעדכן את היד האחרונה. נסו שוב.');
    } finally { setManagementBusy(false); }
  }

  async function removePlayerBetweenHands(targetPlayerId: string, playerName: string, enabled: boolean) {
    if (!isCurrentHost || managingPlayerId) return;
    if (enabled && !globalThis.confirm(`להוציא את ${playerName} לפני היד הבאה?`)) return;
    setManagingPlayerId(targetPlayerId);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management/players/${encodeURIComponent(targetPlayerId)}/removal`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }),
      });
      if (!response.ok) throw new Error('Player removal unavailable');
      await loadManagement();
      setStatus(enabled ? `${playerName} ייצא/תצא לפני היד הבאה.` : `היציאה של ${playerName} בוטלה.`);
    } catch {
      setStatus('לא הצלחנו לעדכן את יציאת השחקן/ית.');
    } finally {
      setManagingPlayerId(undefined);
    }
  }

  async function saveBlinds() {
    if (!isCurrentHost || managementBusy || !validBlinds) return;
    setManagementBusy(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management/blinds`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ smallBlind: selectedSmallBlind, bigBlind: selectedBigBlind }),
      });
      if (!response.ok) throw new Error('Blind update unavailable');
      await loadManagement();
      setStatus('הבליינדים החדשים יחולו מהיד הבאה.');
    } catch { setStatus('ערכי הבליינדים אינם תקינים.'); } finally { setManagementBusy(false); }
  }

  async function addChips(targetPlayerId: string, playerName: string, amount: number) {
    if (!isCurrentHost || managementBusy || !Number.isSafeInteger(amount) || amount < 1) return;
    setManagementBusy(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management/players/${encodeURIComponent(targetPlayerId)}/chips`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount }),
      });
      if (!response.ok) throw new Error('Chip adjustment unavailable');
      await loadManagement();
      setTopUpAmounts((current) => ({ ...current, [targetPlayerId]: '' }));
      setRebuyPlayerId(undefined);
      setStatus(`${amount.toLocaleString('he-IL')} ז׳יטונים יתווספו ל${playerName} ביד הבאה.`);
    } catch { setStatus('לא הצלחנו לתזמן את תוספת הז׳יטונים.'); } finally { setManagementBusy(false); }
  }

  async function cancelChips(targetPlayerId: string) {
    if (!isCurrentHost || managementBusy) return;
    setManagementBusy(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management/players/${encodeURIComponent(targetPlayerId)}/chips`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount: 0 }),
      });
      if (!response.ok) throw new Error('Chip adjustment unavailable');
      await loadManagement();
      setStatus('תוספת הז׳יטונים הממתינה בוטלה.');
    } catch { setStatus('לא הצלחנו לבטל את תוספת הז׳יטונים.'); } finally { setManagementBusy(false); }
  }

  async function declineRebuy(targetPlayerId: string, playerName: string) {
    if (!isCurrentHost || managementBusy) return;
    setManagementBusy(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management/players/${encodeURIComponent(targetPlayerId)}/rebuy/decline`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      });
      if (!response.ok) throw new Error('Rebuy decision unavailable');
      await loadManagement();
      if (rebuyPlayerId === targetPlayerId) setRebuyPlayerId(undefined);
      setStatus(`${playerName} מחוץ לשולחן. אפשר להחזיר אותו בהמשך דרך ניהול השולחן.`);
    } catch { setStatus('לא הצלחנו לעדכן את החלטת המארח. נסו שוב.'); } finally { setManagementBusy(false); }
  }

  async function transferHost(targetPlayerId: string | undefined, leaveAfterHand: boolean) {
    if (!isCurrentHost || managementBusy || !globalThis.confirm('להעביר את ניהול השולחן? לאחר האישור ההרשאות יעברו מיד.')) return;
    setManagementBusy(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/management/transfer-host`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targetPlayerId, leaveAfterHand }),
      });
      if (!response.ok) throw new Error('Host transfer unavailable');
      setManagementOpen(false);
      setStatus(leaveAfterHand ? 'הניהול הועבר. תצאו לפני היד הבאה.' : 'הניהול הועבר. נשארתם כשחקנים רגילים.');
    } catch { setStatus('לא הצלחנו להעביר את ניהול השולחן.'); } finally { setManagementBusy(false); }
  }

  async function copyInvitationForNextHand() {
    try {
      await globalThis.navigator.clipboard.writeText(new URL(`/r/${encodeURIComponent(joinId)}`, globalThis.location.origin).toString());
      setStatus('קישור ההזמנה הועתק. חברים יכולים להצטרף בין ידיים וייכנסו ליד הבאה.');
    } catch {
      setStatus('לא הצלחנו להעתיק את הקישור. אפשר להעתיק אותו משורת הכתובת.');
    }
  }

  async function copyRoomCode() {
    try {
      await globalThis.navigator.clipboard.writeText(joinId.toUpperCase());
      setStatus('קוד החדר הועתק. החברים יכולים להזין אותו בכתובת /enter-room.');
    } catch {
      setStatus('לא הצלחנו להעתיק את הקוד. אפשר להקריא אותו מהמסך.');
    }
  }

  async function downloadFinalSummary() {
    if (!finalSummary || !isCurrentHost || downloadingSummary) return;
    setDownloadingSummary(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/final-summary/download`, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error('Summary download unavailable');
      const blob = await response.blob();
      const url = globalThis.URL.createObjectURL(blob);
      const link = globalThis.document.createElement('a');
      link.href = url;
      link.download = `texas-holdem-${joinId}-summary.json`;
      link.click();
      globalThis.setTimeout(() => globalThis.URL.revokeObjectURL(url), 1_000);
    } catch {
      setStatus('לא הצלחנו להוריד את סיכום המשחק. נסו שוב.');
    } finally {
      setDownloadingSummary(false);
    }
  }

  async function advanceAllInRunout() {
    if (!isCurrentHost || !view?.allInRunout || advancingRunout) return;
    setAdvancingRunout(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/runout/next`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      });
      const next = await response.json();
      if (!response.ok || !isPlayerView(next)) throw new Error('All-in board unavailable');
      latestSequenceRef.current = Math.max(latestSequenceRef.current, next.sequence ?? 0);
      setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
      setStatus(`נחשף ${streetNames[view.allInRunout.nextStreet]}…`);
    } catch {
      setStatus('לא הצלחנו לחשוף את השלב הבא. נסו שוב.');
    } finally {
      setAdvancingRunout(false);
    }
  }

  async function advanceRabbitRunout() {
    if (!isCurrentHost || !view?.rabbitRunout || advancingRabbitRunout) return;
    setAdvancingRabbitRunout(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/runout/uncontested`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      });
      const next = await response.json();
      if (!response.ok || !isPlayerView(next)) throw new Error('Uncontested board unavailable');
      latestSequenceRef.current = Math.max(latestSequenceRef.current, next.sequence ?? 0);
      setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
      setStatus(`נחשף ${streetNames[view.rabbitRunout.nextStreet]}…`);
    } catch {
      setStatus('לא הצלחנו לחשוף את המשך הלוח. נסו שוב.');
    } finally {
      setAdvancingRabbitRunout(false);
    }
  }

  async function useTimeCard() {
    if (!isTurn || usingTimeCard || (view?.timeCardsRemaining ?? 0) < 1) return;
    setUsingTimeCard(true);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/turn/time-card`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      });
      const next = await response.json();
      if (!response.ok || !isPlayerView(next)) throw new Error('Time card unavailable');
      setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
      setStatus('כרטיס הזמן הופעל · נוספה דקה לתור.');
    } catch {
      setStatus('לא הצלחנו להפעיל את כרטיס הזמן.');
    } finally {
      setUsingTimeCard(false);
    }
  }

  async function revealCard(cardIndex: 0 | 1) {
    if (view?.street !== 'showdown' || revealingCardIndex !== undefined || ownExposedCardIndexes.has(cardIndex)) return;
    setRevealingCardIndex(cardIndex);
    try {
      const response = await globalThis.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/game/reveal`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cardIndex }),
      });
      const next = await response.json();
      if (!response.ok || !isPlayerView(next)) throw new Error('Showdown reveal unavailable');
      setView((current) => ({ ...next, gameStartedAt: next.gameStartedAt ?? current?.gameStartedAt }));
      setStatus('הקלף שבחרתם נחשף לשולחן.');
    } catch {
      setStatus('לא הצלחנו לחשוף את הקלף. נסו שוב.');
    } finally {
      setRevealingCardIndex(undefined);
    }
  }

  if (membershipLost) return <RejoinPanel joinId={joinId} networkActive={networkActive} />;
  if (!view) return <main className="table-shell"><p className="table-connection" role="status">{waitingForNextHand ? '♠ ' : ''}{status}</p></main>;

  const turnMessage = view.street === 'showdown'
    ? 'היד הסתיימה'
    : view.isSittingOut && !ownSeat
      ? 'אתם מחוץ לשולחן · המארח יכול להחזיר אתכם עם ז׳יטונים ליד הבאה'
    : view.allInRunout
      ? `ההימורים הסתיימו — ממתינים לחשיפת ${streetNames[view.allInRunout.nextStreet]}`
    : isTurn
      ? `התור שלכם${view.toCall ? ` · צריך להשוות ${view.toCall.toLocaleString('he-IL')}` : ' · אפשר לעשות צ׳ק'}`
      : undefined;
  const activePotPayouts = activeShowdownPot?.payouts.map((payout) => ({
    ...payout,
    playerName: view.seats.find((seat) => seat.seatNumber === payout.seatNumber)?.playerName ?? `מושב ${payout.seatNumber}`,
  })) ?? [];
  const activePotEligibleNames = activeShowdownPot?.eligibleSeatNumbers.map((seatNumber) =>
    view.seats.find((seat) => seat.seatNumber === seatNumber)?.playerName ?? `מושב ${seatNumber}`) ?? [];

  return (
    <main className="table-shell" dir="rtl" onPointerUpCapture={handleTablePointerUp}>
      <header className="table-header">
        <JackpotBadge active={networkActive} revision={`${view.holeCards.map(cardKey).join(',')}-${view.street === 'showdown'}`} />
        <div className="table-header-tools"><button type="button" className="table-sound-toggle" aria-label={soundEnabled ? 'השתקת צלילי המשחק' : 'הפעלת צלילי המשחק'} aria-pressed={soundEnabled} title={soundEnabled ? 'השתקת צלילים' : 'הפעלת צלילים ובדיקתם'} onClick={toggleSound}><span aria-hidden="true">{soundEnabled ? '♪' : '♪̸'}</span></button></div>
        {isCurrentHost ? <button type="button" className="table-management-button" aria-label="ניהול שולחן" title="ניהול שולחן" aria-expanded={managementOpen} onClick={() => {
          setManagementOpen(true);
          void loadManagement();
        }}><span aria-hidden="true">⚙</span>{(view.rejoinRequestCount ?? 0) > 0 ? <span className="rejoin-request-badge" aria-label={`${view.rejoinRequestCount} בקשות חזרה למשחק`}>{view.rejoinRequestCount}</span> : null}</button> : null}
        <div className="table-timer"><span>זמן משחק</span><strong dir="ltr">{gameTime}</strong></div>
        {view.street !== 'showdown' && !view.allInRunout ? <div className={`turn-clock${turnSeconds <= 10 ? ' turn-clock-urgent' : ''}`} aria-label={`נותרו ${turnSeconds} שניות לתור`}><span>זמן לתור</span><strong dir="ltr">{Math.floor(turnSeconds / 60).toString().padStart(2, '0')}:{(turnSeconds % 60).toString().padStart(2, '0')}</strong>{isTurn ? <button type="button" disabled={usingTimeCard || (view.timeCardsRemaining ?? 0) < 1} onClick={() => void useTimeCard()} title="שימוש בכרטיס זמן מוסיף דקה אחת לתור">כרטיס זמן: עוד דקה · נותרו {view.timeCardsRemaining ?? 0}</button> : null}</div> : null}
        <div className="table-round"><span>שלב במשחק</span><strong>{streetNames[view.street]}</strong></div>
        <div className="table-header-pot"><span>{view.showdown ? 'קופה שחולקה' : 'קופה נוכחית'}</span><strong><i aria-hidden="true" />{displayedPot.toLocaleString('he-IL')}</strong></div>
      </header>
      {activeShowdownPot ? <section className="pot-award-card" key={safeActivePotIndex} aria-live="polite" aria-label={`${showdownPotLabel(safeActivePotIndex)} חולקה`}>
        <header><span>{showdownPotLabel(safeActivePotIndex)} · {safeActivePotIndex + 1} מתוך {view.showdown!.pots.length}</span><strong><i aria-hidden="true" />{activeShowdownPot.amount.toLocaleString('he-IL')}</strong></header>
        <p>{activePotPayouts.map((payout) => <span key={payout.seatNumber}><b>{payout.playerName}</b> זוכה ב־{payout.amount.toLocaleString('he-IL')} צ׳יפים</span>)}</p>
        <small>זכאים לקופה: {activePotEligibleNames.join(' · ')}</small>
        {view.jackpot?.payouts.map((payout) => <small className="jackpot-award" key={payout.playerId}>ג׳קפוט 2–7 · {view.seats.find((seat) => seat.playerId === payout.playerId)?.playerName} זוכה בעוד {payout.amount.toLocaleString('he-IL')} צ׳יפים</small>)}
        {view.showdown!.pots.length > 1 ? <nav aria-label="מעבר בין קופות">{view.showdown!.pots.map((pot, index) => <button type="button" className={index === safeActivePotIndex ? 'is-active' : ''} aria-label={`הצגת ${showdownPotLabel(index)}, ${pot.amount.toLocaleString('he-IL')} צ׳יפים`} aria-pressed={index === safeActivePotIndex} onClick={() => setActivePotIndex(index)} key={`${pot.amount}-${index}`}>{index + 1}</button>)}</nav> : null}
      </section> : <TurnBanner message={turnMessage} isTurn={isTurn}
        seconds={networkActive && !view.gameCompleted && view.street !== 'showdown' && !view.allInRunout && view.turnDeadlineAt && view.currentActorSeat !== undefined ? turnSeconds : undefined}
        playerName={view.seats.find((seat) => seat.seatNumber === view.currentActorSeat)?.playerName} />}
      <section className="poker-table" aria-label="שולחן טקסס הולדם">
        <div className="table-felt" ref={feltRef}>
          <div className="table-pot"><span><i aria-hidden="true" /> {view.showdown ? 'סך הקופות' : 'קופה'}</span><strong>{displayedPot.toLocaleString('he-IL')}</strong></div>
          {cardDrag ? <div className="fold-drop-zone" aria-hidden="true">שחררו כאן לפרישה</div> : null}
          <div className="community-cards" aria-label="קלפי קהילה">
            {Array.from({ length: 5 }, (_, index) => <PlayingCard key={index} card={view.communityCards[index]} placeholder={!view.communityCards[index]} highlighted={Boolean(view.communityCards[index] && winningCardKeys.has(cardKey(view.communityCards[index])))} />)}
          </div>
          {isCurrentHost && !view.finalSummaryVisible && (view.allInRunout || view.rabbitRunout || view.showdown) ? <div className="table-board-actions" aria-label="פעולות המארח על השולחן">
            {view.allInRunout ? <button type="button" disabled={advancingRunout} onClick={() => void advanceAllInRunout()}>{advancingRunout ? 'חושפים…' : `חשיפת ${streetNames[view.allInRunout.nextStreet]}`}</button> : null}
            {view.rabbitRunout ? <button type="button" title="לוח דמיוני — החשיפה לא משנה את תוצאת היד" disabled={advancingRabbitRunout} onClick={() => void advanceRabbitRunout()}>{advancingRabbitRunout ? 'חושפים…' : `מה היה יוצא? חשיפת ${streetNames[view.rabbitRunout.nextStreet]}`}</button> : null}
            {view.showdown && (view.gameCompleted ? <div className="table-board-final-actions"><button type="button" disabled={revealingSummary || continuingHand} onClick={() => void revealFinalSummary()}>{revealingSummary ? 'מציגים…' : 'הצגת הסיכום'}</button><button type="button" disabled={revealingSummary || continuingHand} onClick={() => setContinueDialogOpen(true)}>עוד יד</button></div> : <button type="button" className="next-hand-button" disabled={startingNextHand || bustedPlayers.length > 0} onClick={() => void startNextHand()}>{startingNextHand ? 'מחלקים…' : bustedPlayers.length ? 'קודם מחליטים על חידוש צ׳יפים' : management?.nextHandIsFinal ? 'התחלת היד האחרונה' : 'היד הבאה'}</button>) }
          </div> : null}
          {view.street !== 'showdown' ? <div className="table-wagers" aria-label="צ׳יפים שהונחו בשולחן">
            {orderedSeats.map((seat, seatIndex) => seat.currentBet > 0 ? <div className="seat-wager" key={seat.playerId} style={seatPosition(seatIndex, orderedSeats.length)} aria-label={`${seat.playerName} שם ${seat.currentBet.toLocaleString('he-IL')} צ׳יפים`}>
              <ChipAmount amount={seat.currentBet} />
            </div> : null)}
          </div> : null}
          <div className="table-seats">
            {orderedSeats.map((seat, seatIndex) => {
              const isYou = seat.playerId === view.playerId;
              const isActor = seat.seatNumber === view.currentActorSeat && view.street !== 'showdown' && !view.allInRunout;
              const exposed = exposedBySeat.get(seat.seatNumber);
              const isWinner = winnerSeatNumbers.has(seat.seatNumber);
              const isPotEligible = Boolean(activeShowdownPot && eligibleSeatNumbers.has(seat.seatNumber));
              const seatAction = seatActions.get(seat.playerId);
              const presentedAction = seatAction ? actionPresentation(seatAction) : undefined;
              const pendingRebuy = isCurrentHost ? bustedPlayers.find((player) => player.id === seat.playerId) : undefined;
              return <article key={seat.playerId} style={seatPosition(seatIndex, orderedSeats.length)} className={`table-seat${isYou ? ' table-seat-self' : ''}${isActor ? ' table-seat-active' : ''}${isPotEligible ? ' table-seat-pot-eligible' : ''}${isWinner ? ' table-seat-winner' : ''}${seat.isFolded ? ' table-seat-folded' : ''}${seat.isSittingOut ? ' table-seat-sitting-out' : ''}`}>
                <span className="seat-roles" aria-label={seat.isSittingOut ? `${seat.playerName} לא משתתף ביד` : `תפקידי ${seat.playerName}`}>
                  {seat.isSittingOut ? <i className="seat-role seat-role-out">OUT</i> : <>
                    {seat.seatNumber === view.dealerSeat ? <i className="seat-role dealer-button">D</i> : null}
                    {seat.seatNumber === view.smallBlindSeat ? <i className="seat-role blind-button">SB</i> : null}
                    {seat.seatNumber === view.bigBlindSeat ? <i className="seat-role blind-button">BB</i> : null}
                  </>}
                </span>
                <ProfileImage className="table-seat-avatar" dataUrl={avatarByPlayerId[seat.playerId] ?? seat.avatarDataUrl} fallback={seat.playerName.slice(0, 1)} />
                <div className="table-seat-info">
                  <strong>{seat.playerName}{isYou ? ' · אתם' : ''}</strong>
                  <small>{seat.isSittingOut ? 'יושב/ת בחוץ · לא מקבל/ת קלפים' : <><span className="seat-stack-chips"><i aria-hidden="true" />{seat.stack.toLocaleString('he-IL')} צ׳יפים</span><span className="seat-stack-blinds" aria-label={`${formatChipsInBigBlinds(seat.stack, view.bigBlind)} ביג בליינדים`}>{formatChipsInBigBlinds(seat.stack, view.bigBlind)}</span></>}</small>
                  {seat.isFolded && !seat.isSittingOut ? <em>פרש/ה מהיד</em> : null}
                  {!seat.isSittingOut && seat.currentBet > 0 ? <em>הימור {seat.currentBet.toLocaleString('he-IL')}</em> : null}
                  {uncalledReturnBySeat.has(seat.seatNumber) ? <em>הוחזרו {uncalledReturnBySeat.get(seat.seatNumber)!.toLocaleString('he-IL')} צ׳יפים שלא הושוו</em> : null}
                </div>
                {presentedAction && !seat.isSittingOut ? <span className={`seat-action seat-action-${presentedAction.tone}`} aria-label={`${seat.playerName}: ${presentedAction.label}`}><i aria-hidden="true">{presentedAction.icon}</i><b>{presentedAction.label}</b></span> : null}
                {exposed ? <div className="seat-revealed-cards" aria-label={`הקלפים שנחשפו של ${seat.playerName}`}>{exposedCards(exposed).map(({ cardIndex, card }) => <PlayingCard key={cardIndex} card={card} highlighted={winningCardKeys.has(cardKey(card))} />)}</div> : null}
                {pendingRebuy ? <div className="seat-rebuy-actions" aria-label={`החלטת ז׳יטונים עבור ${seat.playerName}`}><button type="button" disabled={managementBusy} onClick={() => {
                  setTopUpAmounts((current) => ({ ...current, [pendingRebuy.id]: current[pendingRebuy.id] ?? '' }));
                  setRebuyPlayerId(pendingRebuy.id);
                }}>＋ ז׳יטונים</button><button type="button" className="seat-rebuy-decline" disabled={managementBusy} onClick={() => void declineRebuy(pendingRebuy.id, pendingRebuy.displayName)}>לא כרגע</button></div> : null}
              </article>;
            })}
          </div>
        </div>
      </section>
      <section className="player-panel" aria-label="היד שלכם">
        <div className="your-hand"><p><span aria-hidden="true">◆</span> {view.holeCards.length ? 'הקלפים שלכם' : 'מחוץ לשולחן'}</p><div className={`hole-cards${isTurn && view.holeCards.length === 2 ? ' hole-cards-draggable' : ''}${cardDrag ? ' is-dragging' : ''}`} title={isTurn ? 'גררו את הקלפים למרכז השולחן כדי לפרוש' : undefined} style={cardDrag ? { transform: `translate(${cardDrag.x}px, ${cardDrag.y}px)` } : undefined} onPointerDown={startCardDrag} onPointerMove={moveCardDrag} onPointerUp={finishCardDrag} onPointerCancel={() => { cardDragRef.current = undefined; setCardDrag(undefined); }}>{view.holeCards.length ? <><PlayingCard card={view.holeCards[0]} /><PlayingCard card={view.holeCards[1]} /></> : <small>ממתינים להחזרה ליד הבאה</small>}</div></div>
        <div className="your-stack"><span>הערימה שלכם</span><strong><i aria-hidden="true" />{ownSeat?.stack.toLocaleString('he-IL') ?? (view.isSittingOut ? '0' : '—')}</strong><small>צ׳יפים · {formatChipsInBigBlinds(ownSeat?.stack ?? 0, view.bigBlind)}</small></div>
        {status.includes('נכשל') || status.includes('לא זמינה') || status.startsWith('לא הצלחנו') ? <p className="table-status" role="alert">{status}</p> : null}
        {isTurn && view.toCall > 0 ? <div className="action-bar" aria-label="פעולות בתור שלכם">
          <button type="button" className="action-primary" disabled={pending} onClick={() => void act({ type: 'call' })}><b>שולם · {callAmount.toLocaleString('he-IL')}{callIsAllIn ? ' (אול אין)' : ''}</b><ChipAmount amount={callAmount} className="chip-amount-call" /></button>
        </div> : isTurn ? <p className="turn-gesture-hint">צ׳ק: הקשה כפולה · פרישה: גרירת הקלפים</p> : null}
        {ownSeat && !ownSeat.isSittingOut ? <section className={`chip-tray${!isTurn || !canBetWithChips ? ' chip-tray-waiting' : ''}`} aria-label="הערימות שלכם בצ׳יפים">
          <div className="chip-tray-header"><span>{isTurn && view.raise ? `בחרו צ׳יפים · מינימום ${view.raise.minRaiseTo.toLocaleString('he-IL')}` : isTurn && view.allInRaiseTo !== undefined ? 'אפשר להיכנס אול אין גם בלי העלאה מלאה' : 'הצ׳יפים שלכם'}</span><strong>{isTurn && canBetWithChips && selectedChipAmount > 0 ? `נבחרו ${selectedChipAmount.toLocaleString('he-IL')} · עד ${selectedRaiseTo.toLocaleString('he-IL')}` : `${ownSeat.stack.toLocaleString('he-IL')} צ׳יפים`}</strong></div>
          <div className="chip-piles" aria-label="הערימות שלכם">{CHIP_VALUES.map((value) => <div className="chip-pile" key={value}>
            <strong aria-label={`${chipTray.available[value]} צ׳יפים בערך ${value}`}>×{chipTray.available[value]}</strong>
            <button type="button" className={`bet-chip bet-chip-${value}`} disabled={!isTurn || !canBetWithChips || pending || chipTray.available[value] === 0} onClick={() => setChipTray((current) => selectChip(current, value))} aria-label={`הוספת צ׳יפ ${chipNames[value]} בשווי ${value}`}>{value}</button>
            {isTurn && canBetWithChips ? value !== 0.1 ? <button type="button" className="chip-break" disabled={pending || chipTray.available[value] === 0} onClick={() => setChipTray((current) => breakChip(current, value))} aria-label={`פריטת צ׳יפ ${chipNames[value]}`}>פריטה</button> : <span className="chip-break-spacer" /> : null}
          </div>)}</div>
          {isTurn && canBetWithChips ? <div className="chip-tray-actions"><div className="chip-tray-selected" aria-label="צ׳יפים שנבחרו"><span>על השולחן</span>{selectedChipAmount > 0 ? CHIP_VALUES.filter((value) => chipTray.selected[value] > 0).map((value) => <button type="button" key={value} className={`bet-chip bet-chip-${value}`} disabled={pending} onClick={() => setChipTray((current) => returnChip(current, value))} aria-label={`החזרת צ׳יפ ${chipNames[value]} בשווי ${value}`}><b>{value}</b><i>×{chipTray.selected[value]}</i></button>) : <small>בחרו צ׳יפים מהערימות</small>}</div>
          <div className="chip-tray-footer"><button type="button" className={`chip-bet-submit${selectedRaiseTo === view.allInRaiseTo ? ' chip-bet-all-in' : ''}`} disabled={pending || !chipBetIsLegal} onClick={submitChipBet}>{selectedRaiseTo === view.allInRaiseTo ? 'אול אין' : 'הימור'} · {selectedRaiseTo.toLocaleString('he-IL')}</button><button type="button" className="chip-all-in" title="בחירת כל הצ׳יפים; יש לאשר את ההימור" disabled={pending} onClick={() => setChipTray(selectAllChips)}>אול אין</button><button type="button" className="chip-reset" disabled={pending || selectedChipAmount === 0} onClick={() => setChipTray(clearChipSelection)}>איפוס</button></div></div> : null}
        </section> : null}
        {!isTurn && view.street !== 'showdown' && !view.allInRunout && ownSeat && ownSeat.stack > 0 && !ownSeat.isFolded && !ownSeat.isSittingOut && view.holeCards.length === 2 ? <div className="pre-action-bar" aria-label="בחירת פעולה לפני התור">
          <span>לפני התור</span>
          <button type="button" aria-pressed={view.preAction?.type === 'check-fold'} className={view.preAction?.type === 'check-fold' ? 'is-selected pre-action-check-fold' : 'pre-action-check-fold'} disabled={savingPreAction} onClick={() => void selectPreAction('check-fold')}>צ׳ק / פרישה</button>
          {(view.waitingToCall ?? 0) > 0 ? <button type="button" aria-pressed={view.preAction?.type === 'call'} className={view.preAction?.type === 'call' ? 'is-selected pre-action-call' : 'pre-action-call'} disabled={savingPreAction} onClick={() => void selectPreAction('call')}>שולם · {(view.preAction?.type === 'call' ? view.preAction.quotedToCall ?? view.waitingToCall! : view.waitingToCall!).toLocaleString('he-IL')}<ChipAmount amount={Math.min(view.preAction?.type === 'call' ? view.preAction.quotedToCall ?? view.waitingToCall! : view.waitingToCall!, ownSeat.stack)} className="chip-amount-call" /></button> : null}
          {view.preAction ? <small>לחיצה נוספת מבטלת</small> : null}
        </div> : null}
        {view.showdown && (!view.gameCompleted || !view.finalSummaryVisible) && canRevealAtShowdown && ownHoleCards ? <div className="between-hands-controls" aria-label="חשיפת קלפים בין ידיים">
          <div className="reveal-card-picker"><span>בחרו קלף לחשיפה</span><div>{ownHoleCards.map((card, index) => {
            const cardIndex = index as 0 | 1;
            const alreadyExposed = ownExposedCardIndexes.has(cardIndex);
            return <button type="button" key={cardIndex} disabled={alreadyExposed || revealingCardIndex !== undefined} aria-label={alreadyExposed ? `קלף ${index + 1} כבר חשוף` : `חשיפת קלף ${index + 1}`} onClick={() => void revealCard(cardIndex)}><PlayingCard card={card} /><small>{alreadyExposed ? 'נחשף' : revealingCardIndex === cardIndex ? 'חושפים…' : 'חשיפה'}</small></button>;
          })}</div></div>
        </div> : null}
      </section>
      {isCurrentHost && view.street === 'showdown' && !view.finalSummaryVisible && selectedRebuyPlayer ? <div className="rebuy-amount-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !managementBusy) setRebuyPlayerId(undefined);
      }}><section className="rebuy-amount-dialog" role="dialog" aria-modal="true" aria-labelledby="rebuy-amount-title">
        <header><div><small>החזרה ליד הבאה</small><h2 id="rebuy-amount-title">ז׳יטונים ל{selectedRebuyPlayer.displayName}</h2></div><button type="button" aria-label="סגירת החלון" disabled={managementBusy} onClick={() => setRebuyPlayerId(undefined)}>×</button></header>
        <label>כמות ז׳יטונים<input autoFocus aria-label={`כמות ז׳יטונים ל${selectedRebuyPlayer.displayName}`} type="number" inputMode="numeric" min="1" placeholder="לדוגמה: 500" value={topUpAmounts[selectedRebuyPlayer.id] ?? ''} onChange={(event) => setTopUpAmounts((current) => ({ ...current, [selectedRebuyPlayer.id]: event.target.value }))} /></label>
        <div><button type="button" className="rebuy-amount-cancel" disabled={managementBusy} onClick={() => setRebuyPlayerId(undefined)}>ביטול</button><button type="button" disabled={managementBusy || parsePositiveInteger(topUpAmounts[selectedRebuyPlayer.id] ?? '') === undefined} onClick={() => void addChips(selectedRebuyPlayer.id, selectedRebuyPlayer.displayName, parsePositiveInteger(topUpAmounts[selectedRebuyPlayer.id] ?? '') ?? 0)}>{managementBusy ? 'מוסיפים…' : 'הוספה ליד הבאה'}</button></div>
      </section></div> : null}
      {continueDialogOpen && isCurrentHost && view?.gameCompleted && !view.finalSummaryVisible ? <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !continuingHand) setContinueDialogOpen(false);
      }}><section className="continue-hand-dialog" role="dialog" aria-modal="true" aria-labelledby="continue-hand-title">
        <p>ממשיכים לשחק</p>
        <h2 id="continue-hand-title">האם היד הבאה תהיה האחרונה?</h2>
        <div><button type="button" disabled={continuingHand} onClick={() => void continueAfterFinalHand(true)}>{continuingHand ? 'מחלקים…' : 'כן, עוד יד אחרונה'}</button><button type="button" disabled={continuingHand} onClick={() => void continueAfterFinalHand(false)}>{continuingHand ? 'מחלקים…' : 'לא, ממשיכים כרגיל'}</button></div>
        <button type="button" className="continue-cancel" disabled={continuingHand} onClick={() => setContinueDialogOpen(false)}>ביטול</button>
      </section></div> : null}
      {managementOpen && isCurrentHost ? <div className="management-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setManagementOpen(false);
      }}><section className="management-sheet" role="dialog" aria-modal="true" aria-labelledby="management-title">
        <header><div><small>הרשאות מארח</small><h2 id="management-title">ניהול שולחן</h2></div><button type="button" aria-label="סגירת ניהול" onClick={() => setManagementOpen(false)}>×</button></header>
        <p className="management-note">שינויים בערימות, בליינדים ויציאות יחולו לפני היד הבאה.</p>
        {management?.removedPlayers?.length ? <section className="management-players"><h3>החזרת שחקנים למשחק</h3><p>חוזרים עם אותה יתרת צ׳יפים, מהיד הבאה. ללא צ׳יפים, חוזרים בהמתנה לתוספת.</p>{management.removedPlayers.map((player) => <article key={player.id}>
          <div><strong>{player.displayName}</strong><small>{player.currentStack.toLocaleString('he-IL')} צ׳יפים · {player.rejoinRequestedAt ? 'מבקש לחזור למשחק' : 'מחוץ לשולחן'}</small></div>
          <button type="button" disabled={managementBusy} onClick={() => void restoreRemovedPlayer(player.id)}>החזרה למשחק</button>
        </article>)}</section> : null}
        {restorationError ? <p role="alert">{restorationError}</p> : null}
        <div className="management-grid">
          <section className="management-card"><h3>היד האחרונה</h3><p>{management?.nextHandIsFinal ? 'היד הבאה מסומנת כאחרונה.' : 'המשחק ימשיך כרגיל.'}</p><button type="button" className={management?.nextHandIsFinal ? 'management-cancel' : 'management-gold'} disabled={managementBusy} onClick={() => void scheduleFinalHand(!management?.nextHandIsFinal)}>{management?.nextHandIsFinal ? 'ביטול הסימון' : 'סימון סיבוב אחרון'}</button></section>
          <section className="management-card"><h3>בליינדים מהיד הבאה</h3><div className="blind-inputs"><label>סמול<input type="number" inputMode="numeric" min="1" value={smallBlind} onChange={(event) => setSmallBlind(event.target.value)} /></label><label>ביג<input type="number" inputMode="numeric" min="2" value={bigBlind} onChange={(event) => setBigBlind(event.target.value)} /></label></div><button type="button" disabled={managementBusy || !validBlinds} onClick={() => void saveBlinds()}>שמירת בליינדים</button></section>
          <section className="management-card management-invite"><h3>הוספת שחקנים</h3><p>אפשר להזמין בקישור או למסור את קוד החדר. מצטרפים חדשים ייכנסו ליד הבאה.</p><div className="room-code-display"><small>קוד החדר</small><code dir="ltr">{joinId.toUpperCase()}</code></div><div className="room-share-buttons"><button type="button" onClick={() => void copyInvitationForNextHand()}>העתקת קישור הזמנה</button><button type="button" onClick={() => void copyRoomCode()}>העתקת קוד</button></div></section>
        </div>
        <button type="button" className="management-roster-toggle" aria-expanded={playersOpen} onClick={() => setPlayersOpen((open) => !open)}><span>רשימת שחקנים</span><strong>{management?.players.length ?? 0}</strong><i aria-hidden="true">{playersOpen ? '−' : '+'}</i></button>
        {playersOpen ? <section className="management-players"><h3>שחקנים וניהול ערימות</h3>{management?.players.map((player) => <article key={player.id} className={player.leaveAfterHand ? 'player-management-leaving' : ''}>
          <div><strong>{player.displayName}{player.isHost ? ' · מארח' : ''}</strong><small>{player.currentStack.toLocaleString('he-IL')} ז׳יטונים{player.isSittingOut ? ' · מחוץ לשולחן' : ''}{player.pendingChips ? ` · ${player.pendingChips.toLocaleString('he-IL')}+ ממתינים ליד הבאה` : ''}{player.leaveAfterHand ? ' · יוצא ביד הבאה' : ''}</small></div>
          <div className="player-management-actions">
            {!player.leaveAfterHand ? <><input aria-label={`ז׳יטונים ל${player.displayName}`} type="number" inputMode="numeric" min="1" placeholder="כמות" value={topUpAmounts[player.id] ?? ''} onChange={(event) => setTopUpAmounts((current) => ({ ...current, [player.id]: event.target.value }))} /><button type="button" disabled={managementBusy || parsePositiveInteger(topUpAmounts[player.id] ?? '') === undefined} onClick={() => void addChips(player.id, player.displayName, parsePositiveInteger(topUpAmounts[player.id] ?? '') ?? 0)}>{player.isSittingOut ? 'החזרה לשולחן' : 'הוספה'}</button>{player.pendingChips > 0 ? <button type="button" className="management-cancel" disabled={managementBusy} onClick={() => void cancelChips(player.id)}>ביטול תוספת</button> : null}</> : null}
            {!player.isHost ? <button type="button" className="management-danger" disabled={Boolean(managingPlayerId)} onClick={() => void removePlayerBetweenHands(player.id, player.displayName, !player.leaveAfterHand)}>{player.leaveAfterHand ? 'ביטול יציאה' : 'הוצאה ביד הבאה'}</button> : null}
            {!player.isHost && !player.leaveAfterHand ? <><button type="button" className="management-transfer" disabled={managementBusy} onClick={() => void transferHost(player.id, false)}>העברת ניהול</button><button type="button" className="management-danger" disabled={managementBusy} onClick={() => void transferHost(player.id, true)}>העברה ויציאה שלי</button></> : null}
          </div>
        </article>)}</section> : null}
        {ownSeat?.stack === 0 ? <button type="button" className="busted-host-exit" disabled={managementBusy} onClick={() => void transferHost(undefined, true)}>נגמרו לי הז׳יטונים · יציאה ומינוי אוטומטי</button> : null}
      </section></div> : null}
      {finalSummary ? <div className="modal-backdrop final-summary-backdrop"><section className="final-summary" aria-live="polite" aria-label="סיכום המשחק">
        <header className="final-summary-header"><span aria-hidden="true">♠</span><div><p>המשחק הסתיים</p><h2>סיכום השולחן</h2><small>{finalSummary.handCount} ידיים שוחקו</small></div><span aria-hidden="true">♥</span></header>
        {finalSummary.recap ? <div className="final-summary-highlights">
          <article><span>הקופה הגדולה בערב</span><strong>{finalSummary.recap.largestPot ? finalSummary.recap.largestPot.amount.toLocaleString('he-IL') : '—'}</strong><small>{finalSummary.recap.largestPot ? `יד ${finalSummary.recap.largestPot.handNumber}` : 'אין ידיים שהסתיימו'}</small></article>
          <article><span>הזכייה הגדולה ביד אחת</span><strong>{finalSummary.recap.biggestWin ? finalSummary.recap.biggestWin.amount.toLocaleString('he-IL') : '—'}</strong><small>{finalSummary.recap.biggestWin ? `${finalSummary.standings.find((standing) => standing.playerId === finalSummary.recap?.biggestWin?.playerId)?.displayName ?? 'שחקן'} · יד ${finalSummary.recap.biggestWin.handNumber}` : 'אין זכייה מתועדת'}</small></article>
        </div> : null}
        <ul>{finalSummary.standings.map((standing, index) => {
          const resultClass = standing.net > 0 ? 'is-profit' : standing.net < 0 ? 'is-loss' : 'is-even';
          const resultLabel = standing.net > 0 ? 'רווח' : standing.net < 0 ? 'הפסד' : 'ללא שינוי';
          const recapStats = finalSummary.recap?.playerStats.find((player) => player.playerId === standing.playerId);
          return <li key={`${standing.displayName}-${index}`} className={`${resultClass}${index === 0 ? ' is-leader' : ''}`}>
            <strong className="final-summary-rank" aria-label={`מקום ${index + 1}`}>{index + 1}</strong>
            <ProfileImage className="final-summary-avatar" dataUrl={standing.avatarDataUrl} fallback={standing.displayName.slice(0, 1)} />
            <div className="final-summary-player"><strong>{standing.displayName}</strong><small>נשארו {standing.finalStack.toLocaleString('he-IL')} · כניסות {(standing.totalBuyIn ?? standing.initialStack).toLocaleString('he-IL')}</small>{recapStats ? <small>{recapStats.handsPlayed} ידיים שיחק/ה · {recapStats.handsWon} ידיים זכה/תה</small> : null}</div>
            <div className="final-summary-result"><small>{resultLabel}</small><strong dir="ltr">{standing.net > 0 ? '+' : ''}{standing.net.toLocaleString('he-IL')}</strong><span>צ׳יפים</span></div>
          </li>;
        })}</ul>
        <small className="final-summary-note">הדירוג מסודר לפי הרווח הנקי{isCurrentHost ? ' · פירוט מלא נשמר בקובץ JSON.' : '.'}</small>
        <div className="final-summary-actions"><Link href="/">חזרה למסך הראשי</Link><Link href={`/history/${encodeURIComponent(joinId)}`}>צפייה בידיים במשחק</Link><CoachButton joinId={joinId} />
          {isCurrentHost ? <button type="button" disabled={downloadingSummary} onClick={() => void downloadFinalSummary()}>{downloadingSummary ? 'מורידים…' : 'הורדת סיכום JSON'}</button> : null}
        </div>
      </section></div> : null}
    </main>
  );
}
