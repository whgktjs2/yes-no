import { StrictMode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { API_URL, newRoomToken, peerLabel, saveRoomToken, storageGet, storageRemove, storageSet, useRoom } from './connection';
import { emptyPeerOrder, nextDemotionAt, reconcilePeerOrder } from './peer-order';
import { VoiceControls, VoiceIcon } from './voice';
import { Admin } from './admin';
import { currentMemberLabel, formatRoom, MAX_PARTICIPANTS, normalizeRoom, ROOM_PATTERN, type ChatMessage, type MemberView } from '../shared/protocol';
import './styles.css';
import './room.css';

function Icon({ name }: { name: 'copy' | 'exit' | 'arrow' | 'close' | 'edit' | 'mic' | 'chat' | 'send' }) {
  const paths = {
    copy: <><rect x="8" y="8" width="12" height="12" rx="3" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    exit: <><path d="M9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M9 12h12m-4-4 4 4-4 4" /></>,
    arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    edit: <><path d="M4 20h4l11-11-4-4L4 16v4ZM13 7l4 4" /></>,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></>,
    chat: <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v8Z" />,
    send: <><path d="m22 2-7 20-4-9-9-4 20-7Z" /><path d="M22 2 11 13" /></>,
  };
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function ChatPanel({ messages, selfId, connected, enabled, send, onClose }: {
  messages: ChatMessage[]; selfId: string | null; connected: boolean; enabled: boolean;
  send: (message: unknown) => boolean; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [messageMenu, setMessageMenu] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const followLatest = useRef(true);
  const previousLast = useRef<string | undefined>(undefined);
  const [newChat, setNewChat] = useState(false);
  const scrollToLatest = () => {
    followLatest.current = true;
    setNewChat(false);
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  };
  const keepInputFocus = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (document.activeElement === inputRef.current) event.preventDefault();
  };
  useLayoutEffect(() => {
    const last = messages.at(-1);
    const added = last && last.id !== previousLast.current && messages.some(m => m.id === previousLast.current);
    previousLast.current = last?.id;
    if (followLatest.current || (added && last.memberId === selfId)) scrollToLatest();
    else if (added) setNewChat(true);
  }, [messages, selfId]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (followLatest.current) scrollToLatest();
    });
    observer.observe(listRef.current!);
    return () => observer.disconnect();
  }, []);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || [...value].length > 200 || !connected || !enabled) return;
    if (send({ type: 'chat', text: value })) {
      inputRef.current?.focus({ preventScroll: true });
      setText('');
    }
  };
  return <><button type="button" className="chat-backdrop" onClick={onClose} aria-label="채팅창 바깥을 눌러 닫기" /><aside className="chat-panel" role="dialog" aria-modal="false" aria-labelledby="chat-title">
    <header><div><h2 id="chat-title">방 채팅</h2><span>최근 메시지 50개</span></div><button className="icon-button" onClick={onClose} aria-label="채팅 닫기"><Icon name="close" /></button></header>
    <div className="chat-list" ref={listRef} aria-live="polite" onScroll={event => {
      const list = event.currentTarget;
      followLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight <= 24;
      if (followLatest.current) setNewChat(false);
    }}>
      <div className="chat-history">
      {messages.length ? messages.map((message, index) => { const mine = message.memberId === selfId; const grouped = index > 0 && messages[index - 1].memberId === message.memberId; const legacySafeLabel = message.senderLabel.replace(/^#\d+\s+/, ''); const senderLabel = mine && legacySafeLabel === '상대방' ? '나' : legacySafeLabel; const time = new Date(message.createdAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }); return <article key={message.id} className={`chat-message ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}`}>
        {!mine && !grouped && <strong className="chat-sender">{senderLabel}</strong>}
        <div className="chat-message-row">
          {mine ? <button type="button" className="chat-bubble" onClick={() => setMessageMenu(current => current === message.id ? null : message.id)} aria-expanded={messageMenu === message.id} aria-label={`내 메시지: ${message.text}. 삭제 메뉴 열기`}>{message.text}</button> : <p className="chat-bubble">{message.text}</p>}
          <time dateTime={new Date(message.createdAt).toISOString()}>{time}</time>
          {mine && messageMenu === message.id && <div className="chat-message-menu"><button type="button" onClick={() => { if (send({ type: 'deleteChat', messageId: message.id })) setMessageMenu(null); }} disabled={!connected}>삭제</button></div>}
        </div>
      </article> }) : <p className="chat-empty">아직 메시지가 없습니다.<br />먼저 짧은 인사를 보내 보세요.</p>}
      </div>
    </div>
    {newChat && <button className="latest-chat" type="button" onClick={scrollToLatest}>새 메시지 ↓</button>}
    {!enabled && <p className="chat-locked" role="status">관리자가 전체 채팅을 잠갔습니다.</p>}
    <form className="chat-form" onSubmit={submit}><textarea ref={inputRef} value={text} onChange={event => setText(event.target.value)} onKeyDown={event => { if (!event.nativeEvent.isComposing && event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} maxLength={200} rows={2} placeholder={!enabled ? '현재 채팅이 잠겨 있습니다' : connected ? '메시지를 입력하세요' : '연결을 확인하고 있어요'} disabled={!connected || !enabled} aria-label="채팅 메시지" /><button type="submit" onPointerDown={keepInputFocus} onMouseDown={keepInputFocus} disabled={!connected || !enabled || !text.trim()} aria-label="메시지 보내기"><Icon name="send" /></button><small>{[...text].length}/200</small></form>
  </aside></>;
}

function readRoom() {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get('room');
  const code = normalizeRoom(fromHash || storageGet('yn:lastRoom') || '');
  return ROOM_PATTERN.test(code) ? code : null;
}
const invitation = (room: string) => `${location.origin}${location.pathname}#room=${room}`;
const workerReady = () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then(() => navigator.serviceWorker.ready);

declare global {
  interface Window { turnstile?: { render: (target: HTMLElement, options: Record<string, unknown>) => string; remove: (id: string) => void } }
}

function TurnstileWidget({ siteKey, nonce, onToken }: { siteKey: string; nonce: number; onToken: (token: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let widgetId = '';
    const render = () => {
      if (!host.current || !window.turnstile) return;
      widgetId = window.turnstile.render(host.current, {
        sitekey: siteKey, theme: 'light', size: 'flexible',
        callback: onToken,
        'expired-callback': () => onToken(''),
        'error-callback': () => onToken(''),
      });
    };
    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile-script]');
    if (window.turnstile) render();
    else if (existing) existing.addEventListener('load', render, { once: true });
    else {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true; script.defer = true; script.dataset.turnstileScript = 'true';
      script.addEventListener('load', render, { once: true });
      document.head.appendChild(script);
    }
    return () => { existing?.removeEventListener('load', render); if (widgetId && window.turnstile) window.turnstile.remove(widgetId); };
  }, [siteKey, nonce, onToken]);
  return <div className="turnstile-wrap"><div ref={host} /></div>;
}

function StatusPanel({ member, label, connected, speaking, mine, onAction }: {
  member?: MemberView; label: string; connected: boolean; speaking?: boolean; mine?: boolean; onAction?: () => void;
}) {
  const online = connected && member?.online;
  const active = online && speaking && member?.voiceJoined && !member.voiceMuted;
  const choice = online && member?.choice || '—';
  const mic = member?.voiceMuted ? '마이크 꺼짐' : '마이크 켜짐';
  const Card = mine ? 'button' : 'div';
  return <Card className={`person-card ${mine ? 'mine' : 'peer'} ${active ? 'talking' : ''}`} data-slot={member?.slot}
    onClick={onAction} disabled={mine ? !online : undefined} aria-label={mine ? `${label} · 내 이름 변경 · ${choice}` : undefined}>
    {mine && label !== '나' && <small className="self-marker">나</small>}
    <b className={`answer-chip answer-${choice}`} data-testid={mine ? 'my-status' : 'peer-status'} data-choice={choice}
      aria-label={online && choice === '—' ? '미선택' : undefined}>{online ? choice : '연결 끊김'}</b>
    <span className="avatar-disc" style={{backgroundColor: ['#ede6dc','#e9e5f1','#e2ebee','#f3e6dc'][(member?.slot ?? 0)%4]}}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2z"/></svg>
    </span>
    <strong className="participant-name">{label}</strong>
    <small className="card-signal">{!online ? '연결 끊김' : member?.voiceReconnecting ? '재연결 중' : member?.voiceJoined ? <VoiceIcon name={active ? 'speaking' : member.voiceMuted ? 'micOff' : 'mic'} /> : null}
    {online && member?.voiceJoined && <span className="sr-only">{active ? '말하는 중' : mic}</span>}</small>
  </Card>;
}

function App() {
  const initialRoom = useRef(readRoom());
  const [room, setRoom] = useState<string | null>(null);
  const [input, setInput] = useState(initialRoom.current || '');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [dialog, setDialog] = useState<'leave' | 'notifications' | 'share' | 'name' | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [speakingIds, setSpeakingIds] = useState<Set<string>>(new Set());
  const [pushKey, setPushKey] = useState<string | null>(null);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);
  const [turnstileNonce, setTurnstileNonce] = useState(0);
  const [securityPass, setSecurityPass] = useState(() => storageGet('yn:securityPass') || '');
  const [securityBusy, setSecurityBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [lastReadMessageId, setLastReadMessageId] = useState<string | null>(null);
  const initializedChat = useRef(false);
  const notify = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts(items => [...items.slice(-2), { id, text }]);
    setTimeout(() => setToasts(items => items.filter(item => item.id !== id)), 4500);
  }, []);
  const connection = useRoom(room, notify, securityPass || undefined);
  const { snapshot, status, error, pending, pushOn } = connection;
  const online = status === 'connected';
  const self = snapshot?.members.find(m => m.id === snapshot.selfId);
  const messages = snapshot?.messages || [];
  useEffect(() => {
    initializedChat.current = false;
    setLastReadMessageId(null);
    setChatOpen(false);
  }, [room]);
  useEffect(() => {
    if (!snapshot) return;
    const latestId = messages.at(-1)?.id || '__empty__';
    if (!initializedChat.current) { initializedChat.current = true; setLastReadMessageId(latestId); return; }
    if (chatOpen) setLastReadMessageId(latestId);
  }, [snapshot, chatOpen, messages.length]);
  const readIndex = lastReadMessageId === '__empty__' ? -1 : messages.findIndex(message => message.id === lastReadMessageId);
  const unreadMessages = !initializedChat.current || !messages.length ? 0 : readIndex < 0 ? messages.length : messages.length - readIndex - 1;
  const [peerOrder, setPeerOrder] = useState(emptyPeerOrder);
  useEffect(() => {
    setPeerOrder(previous => reconcilePeerOrder(previous, room, snapshot, Date.now()));
  }, [room, snapshot]);
  useEffect(() => {
    const deadline = nextDemotionAt(peerOrder);
    if (deadline === null) return;
    const timer = window.setTimeout(() => {
      setPeerOrder(previous => reconcilePeerOrder(previous, room, snapshot, Date.now()));
    }, Math.max(1, deadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [peerOrder, room, snapshot]);
  const rank = new Map((peerOrder.room === room ? peerOrder.order : []).map((id, index) => [id, index]));
  const peers = snapshot?.members.filter(m => m.id !== snapshot.selfId).sort((a, b) =>
    (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.slot - b.slot) || [];

  useEffect(() => { if (online && room) storageSet('yn:lastRoom', room); }, [online, room]);

  useEffect(() => {
    if (!API_URL) return;
    fetch(`${API_URL}/api/config`).then(r => r.json()).then(data => {
      setPushKey(data.pushPublicKey || null);
      setTurnstileSiteKey(data.turnstileSiteKey || null);
      if ((!data.turnstileSiteKey || securityPass) && initialRoom.current) enter(initialRoom.current);
    }).catch(() => {});
    if ('serviceWorker' in navigator) workerReady().catch(() => {});
  }, []);
  const completeSecurityCheck = useCallback(async (token: string) => {
    if (!token || !API_URL) return;
    setSecurityBusy(true); setFormError('');
    try {
      const response = await fetch(`${API_URL}/api/security-session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ turnstileToken: token }), signal: AbortSignal.timeout(12_000) });
      const data = await response.json() as { securityPass?: string; error?: string };
      if (!response.ok || !data.securityPass) throw new Error(data.error || '보안 확인에 실패했습니다.');
      storageSet('yn:securityPass', data.securityPass); setSecurityPass(data.securityPass);
      if (initialRoom.current && !room) enter(initialRoom.current);
    } catch (error) { setFormError((error as Error).message); setTurnstileNonce(value => value + 1); }
    finally { setSecurityBusy(false); }
  }, [room]);
  useEffect(() => {
    const handler = () => { const next = readRoom(); if (next) setInput(next); else setRoom(null); };
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);
  // Re-register an existing browser subscription after reconnecting to this room.
  useEffect(() => {
    if (!online || !pushKey || !room || storageGet(`yn:push:${room}`) !== 'on' || !('serviceWorker' in navigator)) return;
    let current = true;
    workerReady().then(reg => reg.pushManager.getSubscription()).then(subscription => {
      if (current && subscription) connection.send({ type: 'subscribe', subscription: subscription.toJSON(), appUrl: invitation(room) });
    }).catch(() => {});
    return () => { current = false; };
  }, [online, room, pushKey]);

  function enter(code: string) {
    setFormError(''); storageSet('yn:lastRoom', code);
    history.replaceState(null, '', `#room=${code}`); setRoom(code);
  }
  async function createRoom() {
    if (!API_URL) return setFormError('배포할 서버 주소를 먼저 설정해 주세요. README의 배포 안내를 확인할 수 있습니다.');
    setBusy(true); setFormError('');
    if (turnstileSiteKey && !securityPass) { setBusy(false); return setFormError('보안 확인을 먼저 완료해 주세요.'); }
    try {
      const roomToken = newRoomToken();
      const result = await fetch(`${API_URL}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ securityPass, roomToken }), signal: AbortSignal.timeout(12_000) });
      const data = await result.json();
      if (!result.ok) throw new Error(data.error || '방을 만들지 못했습니다.');
      saveRoomToken(data.code, roomToken);
      enter(data.code);
    } catch (e) { setFormError(e instanceof TypeError ? '서버에 연결하지 못했습니다. 연결 상태를 확인해 주세요.' : (e as Error).message); }
    finally { setBusy(false); }
  }
  function join(event: React.FormEvent) {
    event.preventDefault();
    let value = input.trim();
    try { if (value.includes('://')) value = new URLSearchParams(new URL(value).hash.slice(1)).get('room') || ''; } catch { /* Validate below. */ }
    const code = normalizeRoom(value);
    if (!ROOM_PATTERN.test(code)) return setFormError('숫자 4자리 방 코드 또는 초대 링크를 입력해 주세요.');
    if (!API_URL) return setFormError('배포할 서버 주소를 먼저 설정해 주세요.');
    if (turnstileSiteKey && !securityPass) return setFormError('보안 확인을 먼저 완료해 주세요.');
    enter(code);
  }
  function leave() {
    connection.send({ type: 'leave' });
    if (room) { storageRemove(`yn:token:${room}`); storageRemove(`yn:push:${room}`); }
    storageRemove('yn:lastRoom'); history.replaceState(null, '', location.pathname); setRoom(null); setDialog(null);
  }
  async function share() {
    try { await navigator.clipboard.writeText(invitation(room!)); notify('초대 링크를 복사했습니다. 상대방에게 보내 주세요.'); }
    catch { setDialog('share'); }
  }
  function saveName(event: React.FormEvent) {
    event.preventDefault();
    if ([...nameInput.trim()].length > 16) return notify('이름은 16자 이내로 입력해 주세요.');
    if (connection.send({ type: 'rename', name: nameInput.trim() })) setDialog(null);
  }
  async function togglePush() {
    if (!room) return;
    if (!pushKey || !('PushManager' in window) || !('serviceWorker' in navigator)) { setDialog('notifications'); return; }
    setPushBusy(true);
    try {
      if (pushOn) { connection.send({ type: 'unsubscribe' }); storageRemove(`yn:push:${room}`); return; }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { setDialog('notifications'); return; }
      const reg = await workerReady();
      const key = Uint8Array.from(atob(pushKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const subscription = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      if (connection.send({ type: 'subscribe', subscription: subscription.toJSON(), appUrl: invitation(room) })) storageSet(`yn:push:${room}`, 'on');
      else notify('연결된 뒤 알림을 다시 켜 주세요.');
    } catch { notify('알림을 켜지 못했습니다. 브라우저의 알림 권한을 확인해 주세요.'); }
    finally { setPushBusy(false); }
  }

  return <main className={room ? 'app in-room' : 'app lobby'}>
    <header className="app-header">
      <a className="wordmark" href="#" onClick={e => { e.preventDefault(); if (room) setDialog('leave'); }}>YES<span>/</span>NO<i /></a>
      {room ? <>
        <button className="room-code" onClick={share} aria-label="방 코드와 초대 링크 복사">{formatRoom(room)}<Icon name="copy" /></button>
        <div className="toolbar"><span className={`connection-indicator ${online ? 'is-online' : ''}`}><i />{online ? `${snapshot?.members.filter(m => m.online).length || 1}/${MAX_PARTICIPANTS} 연결됨` : status === 'error' ? '접속 확인' : status === 'offline' ? '연결 끊김' : '연결 중'}</span>
          <button className={`icon-button chat-toggle ${chatOpen ? 'active' : ''}`} onClick={() => setChatOpen(open => !open)} disabled={!snapshot} aria-label={chatOpen ? '채팅 닫기' : `채팅 열기${unreadMessages ? `, 새 메시지 ${unreadMessages}개` : ''}`} title="방 채팅" aria-pressed={chatOpen}><Icon name="chat" />{unreadMessages > 0 && <span className="unread-badge">{Math.min(unreadMessages, 99)}</span>}</button>
          <button className="icon-button" onClick={() => setDialog('leave')} aria-label="방 나가기" title="방 나가기"><Icon name="exit" /></button>
        </div>
      </> : <span className="header-note">작은 신호, 확실한 연결.</span>}
    </header>

    {!room ? <div className="lobby-content">
      <div className="intro"><span className="eyebrow"><i /> TOGETHER, IN REAL TIME</span><h1>말 대신,<br /><span>YES 또는 NO.</span></h1><p>같은 생각인지, 지금 괜찮은지.<br />작은 신호 하나로 서로의 상태를 확인하세요.</p></div>
      <div className="lobby-sample" aria-hidden="true"><div className="sample-no"><span>상대방</span><strong>NO</strong></div><div className="sample-yes"><span>나</span><strong>YES</strong></div></div>
      <div className="join-card"><div className="join-card-heading"><h2>시작하기</h2><span>최대 {MAX_PARTICIPANTS}명</span></div>
        {turnstileSiteKey && !securityPass && <TurnstileWidget siteKey={turnstileSiteKey} nonce={turnstileNonce} onToken={completeSecurityCheck} />}
        <button className="primary-button create-button" onClick={createRoom} disabled={busy || securityBusy}>{busy ? '방 만드는 중…' : securityBusy ? '보안 확인 중…' : '새 방 만들기'}<Icon name="arrow" /></button>
        <div className="divider"><span>초대받으셨나요?</span></div>
        <form onSubmit={join}><label htmlFor="room-input">방 코드 또는 초대 링크</label><div className="input-row"><input id="room-input" type="text" inputMode="numeric" value={input} onChange={e => setInput(e.target.value)} placeholder="방 코드를 입력하세요" autoComplete="off" spellCheck={false} /><button className="join-button" type="submit" disabled={securityBusy} aria-label="방 참여하기"><Icon name="arrow" /></button></div></form>
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <p className="card-footnote">가입 없이, 링크 하나로 연결돼요.</p>
      </div>
      <div className="lobby-foot"><span>YES / NO</span><span>whgktjs</span></div>
    </div> : error || !API_URL ? <div className="connection-card"><span className="eyebrow">잠시 확인해 주세요</span><h1>{error || '연결 설정이 필요합니다.'}</h1><p>{!API_URL ? 'README의 안내에 따라 서버 주소를 설정해 주세요.' : '방 코드와 연결 상태를 확인한 뒤 다시 시도해 주세요.'}</p><div className="dialog-actions"><button className="secondary-button" onClick={leave}>시작 화면으로</button><button className="primary-button" onClick={connection.retry}>다시 연결</button></div></div> : <>
      <div className="people-grid" data-density={peers.length < 2 ? 'wide' : peers.length < 6 ? 'normal' : 'compact'}>
        {peers.map(member => <StatusPanel key={member.id} member={member} label={peerLabel(snapshot!, member.id)} connected={online} speaking={speakingIds.has(member.id)} />)}
        <div className="self-card">
          <StatusPanel member={self} label={self?.name || '나'} mine connected={online} speaking={!!self && speakingIds.has(self.id)}
            onAction={() => { setNameInput(self?.name || ''); setDialog('name'); }} />
          <div className="answer-picker" role="group" aria-label="내 상태"><div className="choice-buttons">
            <button className="choice no-choice" onClick={() => connection.choose('NO')} disabled={!online || !!pending} aria-pressed={self?.choice === 'NO'}>NO</button>
            <button className="choice yes-choice" onClick={() => connection.choose('YES')} disabled={!online || !!pending} aria-pressed={self?.choice === 'YES'}>YES</button>
          </div></div>
        </div>
      </div>
      <footer className="call-dock"><VoiceControls room={room} connected={online} enabled={connection.voiceEnabled} selfId={self?.id || null} send={connection.send} onSpeakingChange={setSpeakingIds} /></footer>
      {chatOpen && <ChatPanel messages={messages} selfId={self?.id || null} connected={online} enabled={connection.chatEnabled} send={connection.send} onClose={() => setChatOpen(false)} />}
    </>}

    <div className="toast-stack" role="status" aria-live="polite" aria-atomic="false">{toasts.map(t => <div className="toast" key={t.id}><span className="toast-dot" />{t.text}</div>)}</div>
    {dialog && <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget) setDialog(null); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={e => { if (e.key === 'Escape') setDialog(null); if (e.key === 'Tab') { const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>('button, input')]; const first = buttons[0], last = buttons[buttons.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } } }}>
        <button className="dialog-close icon-button" autoFocus onClick={() => setDialog(null)} aria-label="닫기"><Icon name="close" /></button>
        <h2 id="dialog-title">{dialog === 'leave' ? '방에서 나갈까요?' : dialog === 'share' ? '함께할 사람을 초대하세요' : dialog === 'name' ? '내 이름 변경' : '상태 변경 알림'}</h2>
        {dialog === 'leave' ? <><p>내 자리가 비워집니다.<br />초대 링크로 언제든 다시 참여할 수 있어요.</p><div className="dialog-actions"><button className="secondary-button" onClick={() => setDialog(null)}>계속 있기</button><button className="primary-button" onClick={leave}>나가기</button></div></> : dialog === 'share' ? <><p>아래 링크를 복사해 상대방에게 보내 주세요.</p><input className="share-input" readOnly value={invitation(room!)} onFocus={e => e.currentTarget.select()} aria-label="초대 링크" /></> : dialog === 'name' ? <form onSubmit={saveName}><p>이름을 입력하면 방에 있는 사람 모두에게 표시됩니다. 비우고 저장하면 기본 표시로 돌아갑니다.</p><label htmlFor="display-name">내 이름</label><input id="display-name" className="share-input" value={nameInput} onChange={e => setNameInput(e.target.value)} maxLength={32} autoComplete="nickname" placeholder="이름을 입력하세요" /><div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setDialog(null)}>취소</button><button type="submit" className="primary-button">저장</button></div></form> : <><p>앱을 보고 있을 때는 상대방의 변경 내용을 화면에서 바로 알려 드려요.</p><p>아이패드에서 다른 앱을 사용하는 동안에도 알림을 받으려면 Safari에서 <strong>공유 → 홈 화면에 추가</strong>한 뒤, 홈 화면의 앱을 열고 알림을 허용해 주세요.</p>{!pushKey && <p className="notification-note">현재 시스템 알림은 준비되지 않았습니다. 화면 안 알림은 사용할 수 있어요.</p>}<button className="primary-button full-width" onClick={() => setDialog(null)}>확인</button></>}
      </div>
    </div>}
  </main>;
}

function Root() {
  const [admin, setAdmin] = useState(location.hash === '#admin');
  useEffect(() => {
    const update = () => setAdmin(location.hash === '#admin');
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return admin ? <Admin /> : <App />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
