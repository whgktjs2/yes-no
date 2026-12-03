import { currentMemberLabel, MAX_PARTICIPANTS, type ChatMessage, type Choice } from '../shared/protocol.ts';

export interface Member {
  id: string; token: string; slot: number; choice: Choice | null; name?: string; offlineSince?: number;
  push?: { endpoint: string; keys: { auth: string; p256dh: string }; expirationTime: number | null };
  appUrl?: string;
  voice?: { id: string; token: string; expiresAt: number };
  voiceJoined?: boolean; voiceMuted?: boolean; voiceReconnecting?: boolean;
}
export interface RoomState { members: Member[]; messages?: ChatMessage[]; nextSlot: number; revision: number; lastActivity: number; emptySince?: number; voiceMeetingId?: string; accessGrants?: Record<string, number> }
export const emptyRoom = (): RoomState => { const now = Date.now(); return { members: [], messages: [], nextSlot: 1, revision: 0, lastActivity: now, emptySince: now }; };
export const OFFLINE_EVICTION_MS = 10 * 60 * 1000;
export const EMPTY_ROOM_EXPIRY_MS = 20 * 60 * 1000;

export function updateEmptySince(state: RoomState, hasActiveMembers: boolean, now: number): boolean {
  if (hasActiveMembers && state.emptySince !== undefined) { delete state.emptySince; return true; }
  if (!hasActiveMembers && state.emptySince === undefined) { state.emptySince = now; return true; }
  return false;
}

export function reconcilePresence(state: RoomState, onlineIds: Set<string>, now: number): boolean {
  let changed = false;
  const remaining: Member[] = [];
  for (const member of state.members) {
    if (onlineIds.has(member.id)) {
      if (member.offlineSince !== undefined) { delete member.offlineSince; changed = true; }
      remaining.push(member);
    } else if (member.offlineSince === undefined) {
      member.offlineSince = now;
      changed = true;
      remaining.push(member);
    } else if (now - member.offlineSince >= OFFLINE_EVICTION_MS) {
      changed = true;
    } else {
      remaining.push(member);
    }
  }
  if (changed) {
    state.members = remaining;
    state.revision++;
    state.lastActivity = now;
  }
  return changed;
}

export function nextOfflineEviction(state: RoomState): number | null {
  const deadlines = state.members.flatMap(member => member.offlineSince === undefined ? [] : [member.offlineSince + OFFLINE_EVICTION_MS]);
  return deadlines.length ? Math.min(...deadlines) : null;
}

export function joinRoom(state: RoomState, token: string): Member {
  const existing = state.members.find(m => m.token === token);
  if (existing) return existing;
  if (state.members.length >= MAX_PARTICIPANTS) throw new Error('ROOM_FULL');
  const member: Member = { id: crypto.randomUUID(), token, slot: state.nextSlot++, choice: null };
  state.members.push(member);
  state.revision++;
  return member;
}

export function setChoice(state: RoomState, id: string, choice: unknown): boolean {
  if (choice !== 'YES' && choice !== 'NO') throw new Error('INVALID_CHOICE');
  const member = state.members.find(m => m.id === id);
  if (!member) throw new Error('UNAUTHORIZED');
  if (member.choice === choice) return false;
  member.choice = choice as Choice;
  state.revision++;
  state.lastActivity = Date.now();
  return true;
}

export function setName(state: RoomState, id: string, input: unknown): boolean {
  if (typeof input !== 'string') throw new Error('INVALID_NAME');
  const name = input.trim();
  if ([...name].length > 16 || /[\u0000-\u001f\u007f<>]/u.test(name)) throw new Error('INVALID_NAME');
  const member = state.members.find(m => m.id === id);
  if (!member) throw new Error('UNAUTHORIZED');
  if ((member.name || '') === name) return false;
  if (name && state.members.some(m => m.id !== id && m.name?.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error('NAME_TAKEN');
  if (name) member.name = name;
  else delete member.name;
  state.revision++;
  state.lastActivity = Date.now();
  return true;
}

export function addChatMessage(state: RoomState, memberId: string, input: unknown, now = Date.now()): ChatMessage {
  if (typeof input !== 'string') throw new Error('INVALID_CHAT');
  const text = input.trim();
  if (!text || [...text].length > 200 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) throw new Error('INVALID_CHAT');
  const member = state.members.find(item => item.id === memberId);
  if (!member) throw new Error('UNAUTHORIZED');
  const message: ChatMessage = {
    id: crypto.randomUUID(), memberId, text, createdAt: now,
    senderLabel: currentMemberLabel(state.members, memberId, '상대방'),
  };
  state.messages = [...(state.messages || []), message].slice(-50);
  state.revision++;
  state.lastActivity = now;
  return message;
}

export function deleteChatMessage(state: RoomState, memberId: string, messageId: unknown, now = Date.now()): boolean {
  if (typeof messageId !== 'string' || !messageId || messageId.length > 100) throw new Error('INVALID_CHAT');
  if (!state.members.some(member => member.id === memberId)) throw new Error('UNAUTHORIZED');
  const messages = state.messages || [];
  const message = messages.find(item => item.id === messageId);
  if (!message) return false;
  if (message.memberId !== memberId) throw new Error('FORBIDDEN');
  state.messages = messages.filter(item => item.id !== messageId);
  state.revision++;
  state.lastActivity = now;
  return true;
}

export function validPushSubscription(value: unknown): value is NonNullable<Member['push']> {
  if (!value || typeof value !== 'object') return false;
  const s = value as NonNullable<Member['push']>;
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 2000) return false;
  try {
    const u = new URL(s.endpoint);
    const allowed = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'notify.windows.com'];
    if (u.protocol !== 'https:' || u.port || u.username || u.password ||
      !allowed.some(host => u.hostname === host || u.hostname.endsWith('.' + host))) return false;
    return typeof s.keys?.auth === 'string' && /^[\w-]{22}$/.test(s.keys.auth) &&
      typeof s.keys.p256dh === 'string' && /^[\w-]{87}$/.test(s.keys.p256dh);
  } catch { return false; }
}
