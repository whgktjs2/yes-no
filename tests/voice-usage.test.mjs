import test from 'node:test';
import assert from 'node:assert/strict';
import { recordVoiceUsage, usedVoiceMinutes, voiceLimitPolicy } from '../worker/voice-usage.ts';

test('simultaneous voice participants are counted as participant minutes', () => {
  const start = Date.UTC(2026, 11, 1);
  let usage = recordVoiceUsage(undefined, '1234', 3, start);
  usage = recordVoiceUsage(usage, '1234', 3, start + 60_000);
  assert.equal(usedVoiceMinutes(usage), 3);
});

test('voice usage resets when a new month starts', () => {
  let usage = recordVoiceUsage(undefined, '1234', 2, Date.UTC(2026, 10, 30, 14, 59));
  usage = recordVoiceUsage(usage, '1234', 2, Date.UTC(2026, 10, 30, 15, 0));
  assert.equal(usedVoiceMinutes(usage), 0);
  assert.equal(usage.month, '2026-12');
});

test('voice stops at 7,500 minutes unless the owner allows use up to 15,000 minutes', () => {
  assert.deepEqual(voiceLimitPolicy(7_500, 7_500, 15_000, false), { limitMinutes: 7_500, limitReached: true });
  assert.deepEqual(voiceLimitPolicy(7_500, 7_500, 15_000, true), { limitMinutes: 15_000, limitReached: false });
  assert.deepEqual(voiceLimitPolicy(15_000, 7_500, 15_000, true), { limitMinutes: 15_000, limitReached: true });
});
