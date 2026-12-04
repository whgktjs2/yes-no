export interface VoiceUsageRoom { participants: number; updatedAt: number }
export interface VoiceUsageState { month: string; participantMs: number; rooms: Record<string, VoiceUsageRoom> }
export interface OfficialVoiceUsageSync { month: string; minutes: number; localParticipantMs: number; syncedAt: number }

export const VOICE_USAGE_HEARTBEAT_GRACE_MS = 30_000;

// The service owner operates in Korea, so monthly allowance resets at midnight KST.
export const usageMonth = (now: number) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 7);
export const emptyVoiceUsage = (now: number): VoiceUsageState => ({ month: usageMonth(now), participantMs: 0, rooms: {} });

export function recordVoiceUsage(previous: VoiceUsageState | undefined, room: string, participants: number, now: number): VoiceUsageState {
  const state = !previous || previous.month !== usageMonth(now) ? emptyVoiceUsage(now) : structuredClone(previous);
  const existing = state.rooms[room];
  if (existing) {
    // Registration happens every few seconds. The cap avoids charging long periods after an unclean disconnect.
    const elapsed = Math.min(Math.max(0, now - existing.updatedAt), VOICE_USAGE_HEARTBEAT_GRACE_MS);
    state.participantMs += existing.participants * elapsed;
  }
  if (participants > 0) state.rooms[room] = { participants, updatedAt: now };
  else delete state.rooms[room];
  return state;
}

export const usedVoiceMinutes = (state: VoiceUsageState) => state.participantMs / 60_000;

export function reconciledVoiceMinutes(state: VoiceUsageState, official?: OfficialVoiceUsageSync) {
  const local = usedVoiceMinutes(state);
  if (!official || official.month !== state.month || !Number.isFinite(official.minutes) || official.minutes < 0) return local;
  const sinceSyncMs = Math.max(0, state.participantMs - official.localParticipantMs);
  return official.minutes + sinceSyncMs / 60_000;
}

export function voiceLimitPolicy(usedMinutes: number, softLimitMinutes: number, hardLimitMinutes: number, overageAllowed: boolean) {
  const limitMinutes = overageAllowed ? hardLimitMinutes : softLimitMinutes;
  return { limitMinutes, limitReached: usedMinutes >= limitMinutes };
}
