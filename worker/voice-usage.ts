export interface VoiceUsageRoom { participants: number; updatedAt: number }
export interface VoiceUsageState { month: string; participantMs: number; rooms: Record<string, VoiceUsageRoom> }

// The service owner operates in Korea, so monthly allowance resets at midnight KST.
export const usageMonth = (now: number) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 7);
export const emptyVoiceUsage = (now: number): VoiceUsageState => ({ month: usageMonth(now), participantMs: 0, rooms: {} });

export function recordVoiceUsage(previous: VoiceUsageState | undefined, room: string, participants: number, now: number): VoiceUsageState {
  const state = !previous || previous.month !== usageMonth(now) ? emptyVoiceUsage(now) : structuredClone(previous);
  const existing = state.rooms[room];
  if (existing) {
    // Registration happens every few seconds. The cap avoids charging long periods after an unclean disconnect.
    const elapsed = Math.min(Math.max(0, now - existing.updatedAt), 60_000);
    state.participantMs += existing.participants * elapsed;
  }
  if (participants > 0) state.rooms[room] = { participants, updatedAt: now };
  else delete state.rooms[room];
  return state;
}

export const usedVoiceMinutes = (state: VoiceUsageState) => state.participantMs / 60_000;

export function voiceLimitPolicy(usedMinutes: number, softLimitMinutes: number, hardLimitMinutes: number, overageAllowed: boolean) {
  const limitMinutes = overageAllowed ? hardLimitMinutes : softLimitMinutes;
  return { limitMinutes, limitReached: usedMinutes >= limitMinutes };
}
