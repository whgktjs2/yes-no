import test from 'node:test';
import assert from 'node:assert/strict';
import { addChatMessage, deleteChatMessage, EMPTY_ROOM_EXPIRY_MS, OFFLINE_EVICTION_MS, emptyRoom, joinRoom, nextOfflineEviction, reconcilePresence, setChoice, setName, updateEmptySince, validPushSubscription } from '../worker/state.ts';
import { MAX_PARTICIPANTS, ROOM_PATTERN, currentMemberLabel, formatRoom, memberLabel, normalizeRoom } from '../shared/protocol.ts';

test('Only four digit room codes are accepted and displayed', () => {
  assert.equal(ROOM_PATTERN.test('4827'), true);
  assert.equal(ROOM_PATTERN.test('0000'), true);
  assert.equal(ROOM_PATTERN.test('ABCD1234ABCD1234'), false);
  assert.equal(ROOM_PATTERN.test('123'), false);
  assert.equal(ROOM_PATTERN.test('12345'), false);
  assert.equal(ROOM_PATTERN.test('12A4'), false);
  assert.equal(normalizeRoom(' 4827 '), '4827');
  assert.equal(formatRoom('4827'), '4827');
});

test('A display name replaces the default label without exposing the internal join number', () => {
  assert.equal(memberLabel({ slot: 1 }, '나'), '나');
  assert.equal(memberLabel({ slot: 1, name: 'dkd' }, '나'), 'dkd');
  assert.equal(memberLabel({ slot: 2, name: '고릴라' }, '상대방'), '고릴라');
});

test('Internal join numbers do not affect visible member labels', () => {
  const members = [
    { id: 'first', slot: 1 },
    { id: 'second', slot: 16, name: '고릴라' },
    { id: 'third', slot: 20 },
  ];
  assert.equal(currentMemberLabel(members, 'first', '나'), '나');
  assert.equal(currentMemberLabel(members, 'second', '상대방'), '고릴라');
  assert.equal(currentMemberLabel(members, 'third', '상대방'), '상대방');
  assert.equal(currentMemberLabel(members.slice(1), 'second', '나'), '고릴라');
  assert.equal(currentMemberLabel(members.slice(1), 'third', '상대방'), '상대방');
});

test('A room has the configured participant slots; the same credential rejoins even when full', () => {
  const room = emptyRoom();
  const first = joinRoom(room, 'first');
  for (let i = 1; i < MAX_PARTICIPANTS; i++) joinRoom(room, `participant-${i}`);
  assert.throws(() => joinRoom(room, 'extra'), /ROOM_FULL/);
  assert.equal(joinRoom(room, 'first').id, first.id);
  assert.equal(room.members.length, MAX_PARTICIPANTS);
});

test('Chat keeps the latest 50 safe text messages with the sender label', () => {
  const room = emptyRoom();
  const member = joinRoom(room, 'sender');
  setName(room, member.id, '고릴라');
  for (let index = 0; index < 52; index++) addChatMessage(room, member.id, `메시지 ${index}`, index);
  assert.equal(room.messages.length, 50);
  assert.equal(room.messages[0].text, '메시지 2');
  assert.equal(room.messages[49].senderLabel, '고릴라');
  assert.throws(() => addChatMessage(room, member.id, '   '), /INVALID_CHAT/);
  assert.throws(() => addChatMessage(room, member.id, '가'.repeat(201)), /INVALID_CHAT/);
});

test('A participant can delete only their own chat messages', () => {
  const room = emptyRoom();
  const owner = joinRoom(room, 'owner');
  const other = joinRoom(room, 'other');
  const message = addChatMessage(room, owner.id, 'delete me', 100);
  assert.throws(() => deleteChatMessage(room, other.id, message.id, 200), /FORBIDDEN/);
  assert.equal(room.messages.length, 1);
  assert.equal(deleteChatMessage(room, owner.id, message.id, 300), true);
  assert.equal(room.messages.length, 0);
  assert.equal(deleteChatMessage(room, owner.id, message.id, 400), false);
});

test('A room remains available for twenty minutes after its last active member leaves', () => {
  const room = emptyRoom();
  assert.equal(updateEmptySince(room, true, 100), true);
  assert.equal(room.emptySince, undefined);
  assert.equal(updateEmptySince(room, false, 200), true);
  assert.equal(room.emptySince, 200);
  assert.equal(200 + EMPTY_ROOM_EXPIRY_MS - 1 < room.emptySince + EMPTY_ROOM_EXPIRY_MS, true);
  assert.equal(updateEmptySince(room, true, 300), true);
  assert.equal(room.emptySince, undefined);
});

test('A disconnected member keeps their place until ten minutes and then frees it', () => {
  const room = emptyRoom(), a = joinRoom(room, 'a'), b = joinRoom(room, 'b');
  assert.equal(reconcilePresence(room, new Set([a.id, b.id]), 100), false);
  assert.equal(reconcilePresence(room, new Set([a.id]), 200), true);
  assert.equal(b.offlineSince, 200);
  assert.equal(nextOfflineEviction(room), 200 + OFFLINE_EVICTION_MS);
  assert.equal(reconcilePresence(room, new Set([a.id]), 200 + OFFLINE_EVICTION_MS - 1), false);
  assert.equal(room.members.length, 2);
  assert.equal(reconcilePresence(room, new Set([a.id]), 200 + OFFLINE_EVICTION_MS), true);
  assert.deepEqual(room.members.map(m => m.id), [a.id]);
  assert.equal(nextOfflineEviction(room), null);
  const returned = joinRoom(room, 'b');
  assert.notEqual(returned.id, b.id);
  assert.equal(returned.slot, 3);
});

test('Reconnecting before ten minutes cancels eviction and multiple offline deadlines stay separate', () => {
  const room = emptyRoom(), a = joinRoom(room, 'a'), b = joinRoom(room, 'b'), c = joinRoom(room, 'c');
  reconcilePresence(room, new Set([a.id, c.id]), 100);
  reconcilePresence(room, new Set([a.id]), 200);
  assert.equal(nextOfflineEviction(room), 100 + OFFLINE_EVICTION_MS);
  reconcilePresence(room, new Set([a.id, b.id]), 100 + OFFLINE_EVICTION_MS - 1);
  assert.equal(b.offlineSince, undefined);
  assert.equal(nextOfflineEviction(room), 200 + OFFLINE_EVICTION_MS);
  reconcilePresence(room, new Set([a.id, b.id]), 200 + OFFLINE_EVICTION_MS);
  assert.deepEqual(room.members.map(m => m.id), [a.id, b.id]);
  assert.equal(joinRoom(room, 'b').id, b.id);
});

test('Expired disconnected seats are available to a new participant in a formerly full room', () => {
  const room = emptyRoom();
  const members = Array.from({ length: MAX_PARTICIPANTS }, (_, i) => joinRoom(room, `p${i}`));
  reconcilePresence(room, new Set(members.slice(1).map(m => m.id)), 100);
  assert.throws(() => joinRoom(room, 'new'), /ROOM_FULL/);
  reconcilePresence(room, new Set(members.slice(1).map(m => m.id)), 100 + OFFLINE_EVICTION_MS);
  assert.equal(room.members.length, MAX_PARTICIPANTS - 1);
  assert.equal(joinRoom(room, 'new').slot, MAX_PARTICIPANTS + 1);
});

test('Names can be set, changed, reset and kept with the same room credential', () => {
  const room = emptyRoom(), a = joinRoom(room, 'a'), b = joinRoom(room, 'b');
  assert.equal(setName(room, a.id, '  민지  '), true);
  assert.equal(a.name, '민지');
  const revision = room.revision;
  assert.equal(setName(room, a.id, '민지'), false);
  assert.equal(room.revision, revision);
  assert.equal(joinRoom(room, 'a').name, '민지');
  assert.throws(() => setName(room, b.id, '민지'), /NAME_TAKEN/);
  assert.throws(() => setName(room, b.id, 'x'.repeat(17)), /INVALID_NAME/);
  assert.throws(() => setName(room, b.id, '<script>'), /INVALID_NAME/);
  assert.throws(() => setName(room, 'missing', '민수'), /UNAUTHORIZED/);
  assert.equal(setName(room, a.id, ''), true);
  assert.equal(a.name, undefined);
});
test('Changes affect only the authenticated participant and duplicate selections do not create events', () => {
  const room = emptyRoom(), a = joinRoom(room, 'a'), b = joinRoom(room, 'b');
  assert.equal(setChoice(room, a.id, 'YES'), true);
  const revision = room.revision;
  assert.equal(setChoice(room, a.id, 'YES'), false);
  assert.equal(room.revision, revision);
  assert.equal(b.choice, null);
  assert.equal(setChoice(room, b.id, 'NO'), true);
  assert.equal(a.choice, 'YES');
  assert.throws(() => setChoice(room, a.id, 'MAYBE'), /INVALID_CHOICE/);
  assert.throws(() => setChoice(room, 'unknown', 'YES'), /UNAUTHORIZED/);
});
test('A departed slot does not rename remaining members', () => {
  const room = emptyRoom(), a = joinRoom(room, 'a'), b = joinRoom(room, 'b');
  room.members = room.members.filter(m => m.id !== a.id);
  const c = joinRoom(room, 'c');
  assert.equal(b.slot, 2); assert.equal(c.slot, 3);
});
test('Push registration only permits HTTPS push services, not arbitrary server-side URLs', () => {
  const keys = { auth: 'a'.repeat(22), p256dh: 'b'.repeat(87) };
  const s = endpoint => ({ endpoint, keys, expirationTime: null });
  assert.equal(validPushSubscription(s('https://web.push.apple.com/abc')), true);
  assert.equal(validPushSubscription(s('https://fcm.googleapis.com/fcm/send/abc')), true);
  for (const endpoint of ['http://localhost/push', 'https://example.com/push', 'https://web.push.apple.com.evil.test/push', 'https://user@web.push.apple.com/push', 'https://web.push.apple.com:8443/push']) {
    assert.equal(validPushSubscription(s(endpoint)), false);
  }
  assert.equal(validPushSubscription({ endpoint: 'https://web.push.apple.com/abc', keys: {} }), false);
});
