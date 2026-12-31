import { heldRevision, responseRevision } from './table-refresh';

declare const process: { env: { NODE_ENV?: string; NEXT_PUBLIC_GAME_URL?: string; NEXT_PUBLIC_SERVER_URL?: string } };

const SERVER_URL = process.env.NODE_ENV === 'production'
  ? '/server'
  : process.env.NEXT_PUBLIC_SERVER_URL ?? process.env.NEXT_PUBLIC_GAME_URL ?? 'http://localhost:3001';

export const EMPTY_NICKNAME_MESSAGE = 'צריך להזין כינוי כדי להצטרף.';
export const LOBBY_LOAD_ERROR_MESSAGE = 'לא הצלחנו לטעון את החדר. נסו שוב.';
export const LOBBY_JOIN_ERROR_MESSAGE = 'לא הצלחנו להצטרף לחדר. נסו שוב.';
export const ROOM_FULL_MESSAGE = 'השולחן כבר מלא. נסו חדר אחר.';
export const ROOM_NOT_JOINABLE_MESSAGE = 'המשחק בחדר הזה כבר הסתיים.';
export const PLAYER_REMOVED_MESSAGE = 'הוסרתם מהשולחן. פנו למארח אם תרצו לחזור.';

export type Lobby = {
  joinId: string;
  status: 'WAITING' | 'IN_PROGRESS' | 'COMPLETED';
  isHost: boolean;
  isParticipant: boolean;
  canStart: boolean;
  settings: { initialStack: number; smallBlind: number; bigBlind: number; maxPlayers: number };
  host: { displayName: string; avatarDataUrl?: string | null };
  players: Array<{ id?: string; displayName: string; avatarDataUrl?: string | null; initialStack: number; currentStack: number }>;
};

type ResponseBoundary = { status: number; headers?: { get: (name: string) => string | null }; json: () => Promise<unknown> };
type FetchBoundary = (input: string, init: RequestInit) => Promise<ResponseBoundary>;
type Boundaries = { fetch: FetchBoundary };
type Result<T> = { ok: true; lobby: T } | { ok: false; message: string };
const lobbyCache = new Map<string, { etag: string; lobby: Lobby }>();

function isPlayer(value: unknown): value is Lobby['players'][number] {
  if (value === null || typeof value !== 'object') return false;
  const player = value as Record<string, unknown>;
  return typeof player.displayName === 'string'
    && (player.id === undefined || typeof player.id === 'string')
    && (player.avatarDataUrl === undefined || player.avatarDataUrl === null || typeof player.avatarDataUrl === 'string')
    && typeof player.initialStack === 'number' && isFinite(player.initialStack)
    && typeof player.currentStack === 'number' && isFinite(player.currentStack);
}

export async function removeWaitingPlayer(joinId: string, playerId: string, boundaries: Boundaries): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await boundaries.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/lobby/players/${encodeURIComponent(playerId)}/remove`, {
      method: 'POST',
      credentials: 'include',
    });
    return response.status === 200
      ? { ok: true }
      : { ok: false, message: 'לא הצלחנו להסיר את השחקן. נסו שוב.' };
  } catch {
    return { ok: false, message: 'לא הצלחנו להסיר את השחקן. נסו שוב.' };
  }
}

export type RemovedLobbyPlayer = { id: string; displayName: string; rejoinRequestedAt?: string | null };

export async function loadRemovedWaitingPlayers(joinId: string, boundaries: Boundaries): Promise<RemovedLobbyPlayer[]> {
  const response = await boundaries.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/lobby/removed-players`, {
    credentials: 'include', cache: 'no-store',
  });
  if (response.status !== 200) throw new Error('Removed players are unavailable');
  const body = await response.json() as { players?: unknown };
  if (!Array.isArray(body.players) || !body.players.every((player) => player && typeof player.id === 'string' && typeof player.displayName === 'string')) {
    throw new Error('Invalid removed-player list');
  }
  return body.players as RemovedLobbyPlayer[];
}

export async function restoreWaitingPlayer(joinId: string, playerId: string, boundaries: Boundaries): Promise<boolean> {
  try {
    const response = await boundaries.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/lobby/players/${encodeURIComponent(playerId)}/restore`, {
      method: 'POST', credentials: 'include',
    });
    return response.status === 200;
  } catch { return false; }
}

function isLobby(value: unknown, expectedJoinId: string): value is Lobby {
  if (value === null || typeof value !== 'object') return false;
  const lobby = value as Record<string, unknown>;
  return lobby.joinId === expectedJoinId
    && (lobby.status === 'WAITING' || lobby.status === 'IN_PROGRESS' || lobby.status === 'COMPLETED')
    && typeof lobby.isHost === 'boolean'
    && typeof lobby.isParticipant === 'boolean'
    && typeof lobby.canStart === 'boolean'
    && lobby.settings !== null && typeof lobby.settings === 'object'
    && ['initialStack', 'smallBlind', 'bigBlind', 'maxPlayers'].every((key) => typeof (lobby.settings as Record<string, unknown>)[key] === 'number')
    && lobby.host !== null
    && typeof lobby.host === 'object'
    && typeof (lobby.host as Record<string, unknown>).displayName === 'string'
    && ((lobby.host as Record<string, unknown>).avatarDataUrl === undefined || (lobby.host as Record<string, unknown>).avatarDataUrl === null || typeof (lobby.host as Record<string, unknown>).avatarDataUrl === 'string')
    && Array.isArray(lobby.players)
    && lobby.players.length <= 9
    && lobby.players.every(isPlayer);
}

export async function startLobbyGame(
  joinId: string,
  boundaries: Boundaries,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await boundaries.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/start`, {
      method: 'POST',
      credentials: 'include',
    });
    return response.status === 201
      ? { ok: true }
      : { ok: false, message: 'לא הצלחנו להתחיל את המשחק. נסו שוב.' };
  } catch {
    return { ok: false, message: 'לא הצלחנו להתחיל את המשחק. נסו שוב.' };
  }
}

export async function loadLobby(
  joinId: string,
  boundaries: Boundaries,
  signal?: AbortSignal,
): Promise<Result<Lobby>> {
  try {
    const cached = lobbyCache.get(joinId);
    const response = await boundaries.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}`, {
      credentials: 'include',
      // Every reuse is validated against the current server-side room marker.
      // A new player or changed host permission produces a fresh 200 response.
      cache: 'no-store',
      ...(cached ? heldRevision(cached.etag) : {}),
      ...(signal ? { signal } : {}),
    });
    if (response.status === 304 && cached) return { ok: true, lobby: cached.lobby };
    if (response.status !== 200) return { ok: false, message: LOBBY_LOAD_ERROR_MESSAGE };
    const lobby = await response.json();
    if (!isLobby(lobby, joinId)) {
      lobbyCache.delete(joinId);
      return { ok: false, message: LOBBY_LOAD_ERROR_MESSAGE };
    }
    const etag = responseRevision(response);
    if (etag) {
      if (!lobbyCache.has(joinId) && lobbyCache.size >= 4) lobbyCache.delete(lobbyCache.keys().next().value!);
      lobbyCache.set(joinId, { etag, lobby });
    }
    else lobbyCache.delete(joinId);
    return { ok: true, lobby };
  } catch {
    return { ok: false, message: LOBBY_LOAD_ERROR_MESSAGE };
  }
}

export async function joinLobby(
  joinId: string,
  nickname: string,
  boundaries: Boundaries,
  avatarDataUrl?: string,
): Promise<{ ok: true } | { ok: false; message: string; removed?: boolean }> {
  const displayName = nickname.trim();
  if (!displayName) return { ok: false, message: EMPTY_NICKNAME_MESSAGE };

  try {
    const response = await boundaries.fetch(`${SERVER_URL}/rooms/${encodeURIComponent(joinId)}/join`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName, ...(avatarDataUrl ? { avatarDataUrl } : {}) }),
    });
    if (response.status === 201 || response.status === 200) return { ok: true };
    if (response.status === 409) {
      const body = await response.json().catch(() => undefined) as { error?: { code?: string } } | undefined;
      return { ok: false, message: body?.error?.code === 'ROOM_NOT_JOINABLE' ? ROOM_NOT_JOINABLE_MESSAGE : ROOM_FULL_MESSAGE };
    }
    if (response.status === 403) {
      const body = await response.json().catch(() => undefined) as { error?: { code?: string } } | undefined;
      return { ok: false, message: PLAYER_REMOVED_MESSAGE, removed: body?.error?.code === 'PLAYER_REMOVED' };
    }
    return { ok: false, message: LOBBY_JOIN_ERROR_MESSAGE };
  } catch {
    return { ok: false, message: LOBBY_JOIN_ERROR_MESSAGE };
  }
}
