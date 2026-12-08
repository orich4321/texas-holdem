import React from 'react';

type TurnBannerProps = {
  message?: string;
  isTurn: boolean;
  seconds?: number;
  playerName?: string;
};

export function TurnBanner({ message, isTurn, seconds, playerName }: TurnBannerProps) {
  if (seconds !== undefined && seconds > 0 && seconds <= 10) {
    return <div className="turn-banner turn-countdown" role="timer" aria-live="off" aria-label={`${isTurn ? 'התור שלכם' : `התור של ${playerName ?? 'השחקן'}`} · נותרו ${seconds} שניות`}>
      <span className="turn-countdown-label">{isTurn ? 'התור שלכם' : `התור של ${playerName ?? 'השחקן'}`}</span>
      <strong dir="ltr">{seconds}</strong>
      <span className="turn-countdown-label">שניות לסיום התור</span>
    </div>;
  }
  return message
    ? <p className={`turn-banner${isTurn ? ' turn-banner-active' : ''}`} role="status" aria-live="polite"><span aria-hidden="true" />{message}</p>
    : <div className="turn-banner-spacer" aria-hidden="true" />;
}
