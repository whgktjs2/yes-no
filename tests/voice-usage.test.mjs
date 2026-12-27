import test from 'node:test';
import assert from 'node:assert/strict';
import { reconciledVoiceMinutes, recordVoiceUsage, usedVoiceMinutes, voiceLimitPolicy } from '../worker/voice-usage.ts';

test('simultaneous voice participants are counted as participant minutes', () => {
  const start = Date.UTC(2026, 11, 1);
  let usage = recordVoiceUsage(undefined, '1234', 3, start);
  for (let elapsed = 10_000; elapsed <= 60_000; elapsed += 10_000) {
    usage = recordVoiceUsage(usage, '1234', 3, start + elapsed);
  }
  assert.equal(usedVoiceMinutes(usage), 3);
});

test('voice usage resets when a new month starts', () => {
  let usage = recordVoiceUsage(undefined, '1234', 2, Date.UTC(2026, 10, 30, 14, 59));
  usage = recordVoiceUsage(usage, '1234', 2, Date.UTC(2026, 10, 30, 15, 0));
  assert.equal(usedVoiceMinutes(usage), 0);
  assert.equal(usage.month, '2026-12');
});

test('an unclean disconnect can add at most 30 seconds of stale usage', () => {
  const start = Date.UTC(2026, 11, 1);
  let usage = recordVoiceUsage(undefined, '1234', 2, start);
  usage = recordVoiceUsage(usage, '1234', 0, start + 10 * 60_000);
  assert.equal(usedVoiceMinutes(usage), 1);
});

test('official Cloudflare usage replaces history and keeps only usage after synchronization', () => {
  const start = Date.UTC(2026, 11, 1);
  let usage = { month: '2026-12', participantMs: 95 * 60_000, rooms: {} };
  const official = { month: '2026-12', minutes: 73, localParticipantMs: usage.participantMs, syncedAt: start };
  assert.equal(reconciledVoiceMinutes(usage, official), 73);
  usage = { ...usage, participantMs: usage.participantMs + 2 * 60_000 };
  assert.equal(reconciledVoiceMinutes(usage, official), 75);
});

test('default limit allows 29,999 minutes and stops at 30,000 without approval', () => {
  assert.equal(voiceLimitPolicy(29_999, 30_000, 30_000, false).limitReached, false);
  assert.equal(voiceLimitPolicy(30_000, 30_000, 30_000, false).limitReached, true);
});

test('voice stops at 7,500 minutes unless the owner allows use up to 30,000 minutes', () => {
  assert.deepEqual(voiceLimitPolicy(7_500, 7_500, 30_000, false), { limitMinutes: 7_500, limitReached: true });
  assert.deepEqual(voiceLimitPolicy(7_500, 7_500, 30_000, true), { limitMinutes: 30_000, limitReached: false });
  assert.deepEqual(voiceLimitPolicy(30_000, 7_500, 30_000, true), { limitMinutes: 30_000, limitReached: true });
  assert.deepEqual(voiceLimitPolicy(29_999, 7_500, 30_000, true), { limitMinutes: 30_000, limitReached: false });
});
