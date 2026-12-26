import { useCallback, useEffect, useRef, useState } from 'react';
import { currentMemberLabel, type Choice, type ServerMessage, type Snapshot } from '../shared/protocol';

export const API_URL = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:8787' : '')).replace(/\/$/, '');
export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'error';
export function storageGet(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
export function storageSet(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Session still works without persistence. */ } }
export function storageRemove(key: string) { try { localStorage.removeItem(key); } catch { /* Ignore unavailable storage. */ } }
const sessionTokens = new Map<string, string>();
export function tokenFor(room: string) {
  const key = `yn:token:${room}`;
  let token = storageGet(key) || sessionTokens.get(key);
  if (!token) { token = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join(''); storageSet(key, token); sessionTokens.set(key, token); }
  return token;
}
export function newRoomToken() { return [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join(''); }
export function saveRoomToken(room: string, token: string) { const key = `yn:token:${room}`; storageSet(key, token); sessionTokens.set(key, token); }
const notices = new Map([
  ['요청이 올바르지 않습니다.', '잘못된 요청'],
  ['관리자가 음성 대화를 껐습니다.', '음성 사용 중지'],
  ['음성 참여 자격을 확인할 수 없습니다.', '음성 참여 권한 확인 필요'],
  ['이미 사용 중인 이름입니다.', '이미 사용 중인 이름'],
  ['이름은 16자 이내로 입력해 주세요.', '이름은 최대 16자'],
  ['관리자가 전체 채팅을 잠갔습니다.', '채팅 잠김'],
  ['메시지는 잠시 후 다시 보내 주세요.', '잠시 후 다시 전송해 주세요'],
  ['메시지는 1자 이상 200자 이내로 입력해 주세요.', '메시지는 1~200자'],
  ['자신이 보낸 메시지만 삭제할 수 있습니다.', '내 메시지만 삭제 가능'],
  ['YES 또는 NO를 선택해 주세요.', 'YES/NO를 선택해 주세요'],
  ['잠시 후 다시 선택해 주세요.', '잠시 후 다시 선택'],
  ['현재 화면 안 알림을 사용할 수 있습니다.', '앱 내 알림만 가능'],
  ['알림 등록에 실패했습니다. 다시 시도해 주세요.', '알림 등록 실패'],
]);

export const peerLabel = (snapshot: Snapshot, memberId: string) => currentMemberLabel(snapshot.members, memberId, '상대방');

export function useRoom(room: string | null, notify: (text: string) => void, securityPass?: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Choice | null>(null);
  const [pushOn, setPushOn] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [chatEnabled, setChatEnabled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const latest = useRef<Snapshot | null>(null);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  useEffect(() => {
    if (!room || !API_URL) return;
    let stopped = false, fatal = false, failures = 0, lastReceived = Date.now();
    let lastVoiceOff = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const seen = new Set<string>();
    latest.current = null;
    setSnapshot(null); setError(''); setPending(null); setPushOn(false); setVoiceEnabled(false); setChatEnabled(false);
    const connect = () => {
      if (stopped || fatal) return;
      if (!navigator.onLine) { setStatus('offline'); return; }
      setStatus(failures ? 'reconnecting' : 'connecting');
      const url = new URL(`${API_URL}/api/rooms/${room}/socket`);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(url);
      wsRef.current = ws;
      lastReceived = Date.now();
      ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token: tokenFor(room), securityPass, visible: !document.hidden }));
      ws.onmessage = event => {
        if (stopped || ws !== wsRef.current) return;
        lastReceived = Date.now();
        let message: ServerMessage;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === 'snapshot') {
          latest.current = message;
          setSnapshot(message); setStatus('connected'); setError(''); setPending(null); failures = 0;
        } else if (message.type === 'changed' && latest.current && !seen.has(message.eventId)) {
          seen.add(message.eventId);
          if (seen.size > 100) seen.delete(seen.values().next().value!);
          notifyRef.current(`${peerLabel(latest.current, message.memberId)} 상태 변경`);
        } else if (message.type === 'error') {
          setPending(null);
          if (message.code === 'CHAT_DISABLED') setChatEnabled(false);
          if (['ROOM_FULL', 'ROOM_NOT_FOUND', 'BAD_TOKEN', 'UNAUTHORIZED', 'TOO_MANY_CONNECTIONS', 'TURNSTILE_REQUIRED'].includes(message.code)) {
            fatal = true; setError(message.message); setStatus('error');
          } else notifyRef.current(notices.get(message.message) ?? message.message);
        } else if (message.type === 'subscribed') {
          setPushOn(message.enabled);
          notifyRef.current(message.enabled ? '알림 켜짐' : '알림 꺼짐');
        } else if (message.type === 'voicePolicy') {
          if (!message.enabled) lastVoiceOff = Date.now();
          setVoiceEnabled(message.enabled);
        }
      };
      ws.onclose = event => {
        if (stopped || ws !== wsRef.current) return;
        setPending(null);
        if (event.code === 4001) { fatal = true; setError('같은 방을 다른 탭에서 열었습니다. 여기서 다시 연결할 수 있습니다.'); setStatus('error'); }
        if (fatal) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        failures++;
        retryTimer = setTimeout(connect, Math.min(1000 * 2 ** Math.min(failures - 1, 4), 15_000));
      };
      ws.onerror = () => { /* onclose owns retry to avoid overlapping connections. */ };
    };
    const interval = setInterval(() => {
      const ws = wsRef.current;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        if (Date.now() - lastReceived > 20_000) { setStatus('reconnecting'); ws.close(); }
        else if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', visible: !document.hidden }));
      }
    }, 5000);
    const refreshVoice = () => {
      const started = Date.now();
      return fetch(`${API_URL}/api/voice-policy`, { cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (!stopped && data && typeof data.enabled === 'boolean' && !(data.enabled && started < lastVoiceOff)) setVoiceEnabled(data.enabled); })
      .catch(() => {});
    };
    void refreshVoice();
    const voiceInterval = setInterval(refreshVoice, 15_000);
    const refreshChat = () => fetch(`${API_URL}/api/chat-policy`, { cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (!stopped && data && typeof data.enabled === 'boolean') setChatEnabled(data.enabled); })
      .catch(() => {});
    void refreshChat();
    const chatInterval = setInterval(refreshChat, 10_000);
    const onOffline = () => { setStatus('offline'); setPending(null); wsRef.current?.close(); };
    const onOnline = () => { if (fatal) return; clearTimeout(retryTimer); if (!wsRef.current || wsRef.current.readyState > WebSocket.OPEN) connect(); };
    const onVisible = () => {
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        if (!document.hidden && Date.now() - lastReceived > 20_000) { setStatus('reconnecting'); ws.close(); }
        else ws.send(JSON.stringify({ type: 'visibility', visible: !document.hidden }));
      } else if (!document.hidden) onOnline();
    };
    window.addEventListener('offline', onOffline); window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    connect();
    return () => {
      stopped = true; clearTimeout(retryTimer); clearInterval(interval); clearInterval(voiceInterval); clearInterval(chatInterval);
      window.removeEventListener('offline', onOffline); window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      wsRef.current?.close(); wsRef.current = null;
    };
  }, [room, attempt, securityPass]);

  const send = useCallback((message: unknown) => {
    if (wsRef.current?.readyState !== WebSocket.OPEN) return false;
    wsRef.current.send(JSON.stringify(message)); return true;
  }, []);
  const choose = (choice: Choice) => {
    if (status !== 'connected' || pending) return;
    if (send({ type: 'choice', choice })) setPending(choice);
  };
  return { snapshot, status, error, pending, pushOn, voiceEnabled, chatEnabled, send, choose, retry: () => setAttempt(n => n + 1) };
}
