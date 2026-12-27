import { useState } from 'react';
import { API_URL } from './connection';

export function Admin() {
  const [password, setPassword] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [chatEnabled, setChatEnabled] = useState(true);
  const [usedMinutes, setUsedMinutes] = useState(0);
  const [limitMinutes, setLimitMinutes] = useState(30000);
  const [softLimitMinutes, setSoftLimitMinutes] = useState(30000);
  const [hardLimitMinutes, setHardLimitMinutes] = useState(30000);
  const [overageAllowed, setOverageAllowed] = useState(false);
  const [usageSource, setUsageSource] = useState<'cloudflare' | 'estimated'>('estimated');
  const [usageSyncedAt, setUsageSyncedAt] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const request = async (kind: 'voice' | 'chat', method: 'GET' | 'PUT', setting?: { enabled?: boolean; allowOverage?: boolean }) => {
    if (!API_URL) throw new Error('서버 주소가 설정되지 않았습니다.');
    const response = await fetch(`${API_URL}/api/admin/${kind}`, {
      method,
      headers: { Authorization: `Bearer ${password}`, ...(method === 'PUT' ? { 'Content-Type': 'application/json' } : {}) },
      ...(method === 'PUT' ? { body: JSON.stringify(setting) } : {}),
      cache: 'no-store',
    });
    const data = await response.json() as { enabled?: boolean; usedMinutes?: number; limitMinutes?: number; softLimitMinutes?: number; hardLimitMinutes?: number; overageAllowed?: boolean; usageSource?: 'cloudflare' | 'estimated'; usageSyncedAt?: number; error?: string };
    if (kind === 'chat' && typeof data.enabled === 'boolean') setChatEnabled(data.enabled);
    if (kind === 'voice' && typeof data.enabled === 'boolean') setEnabled(data.enabled);
    if (typeof data.usedMinutes === 'number') setUsedMinutes(data.usedMinutes);
    if (typeof data.limitMinutes === 'number') setLimitMinutes(data.limitMinutes);
    if (typeof data.softLimitMinutes === 'number') setSoftLimitMinutes(data.softLimitMinutes);
    if (typeof data.hardLimitMinutes === 'number') setHardLimitMinutes(data.hardLimitMinutes);
    if (typeof data.overageAllowed === 'boolean') setOverageAllowed(data.overageAllowed);
    if (data.usageSource === 'cloudflare' || data.usageSource === 'estimated') setUsageSource(data.usageSource);
    if (typeof data.usageSyncedAt === 'number') setUsageSyncedAt(data.usageSyncedAt);
    if (!response.ok) throw new Error(data.error || '설정을 확인하지 못했습니다.');
    return data;
  };

  const login = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await Promise.all([request('voice', 'GET'), request('chat', 'GET')]); setAuthenticated(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '접속에 실패했습니다.'); }
    finally { setBusy(false); }
  };

  const toggle = async () => {
    setBusy(true); setError('');
    try { await request('voice', 'PUT', { enabled: !enabled }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '변경에 실패했습니다.'); }
    finally { setBusy(false); }
  };

  const toggleOverage = async () => {
    setBusy(true); setError('');
    try { await request('voice', 'PUT', { allowOverage: !overageAllowed }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '초과 사용 설정 변경에 실패했습니다.'); }
    finally { setBusy(false); }
  };

  const toggleChat = async () => {
    setBusy(true); setError('');
    try { await request('chat', 'PUT', { enabled: !chatEnabled }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '채팅 설정 변경에 실패했습니다.'); }
    finally { setBusy(false); }
  };

  return <main className="admin-page">
    <div className="admin-card">
      <a href="#" className="admin-back">← YES / NO로 돌아가기</a>
      <h1>음성 대화 관리</h1>
      {!authenticated ? <form onSubmit={login}>
        <p>관리자 암호를 입력해 주세요.</p>
        <label htmlFor="admin-password">관리자 암호</label>
        <input id="admin-password" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="off" required />
        <button type="submit" disabled={busy}>{busy ? '확인 중…' : '관리 화면 열기'}</button>
      </form> : <>
        <p className="admin-state">현재 모든 방의 음성 대화: <strong>{enabled ? '켜짐' : '꺼짐'}</strong></p>
        <p className="admin-usage">이번 달 음성 사용량: <strong>{Math.floor(usedMinutes).toLocaleString()} / {limitMinutes.toLocaleString()} 참가자·분</strong></p>
        <p>{usageSource === 'cloudflare'
          ? `Cloudflare 공식 사용량 기준${usageSyncedAt ? ` · ${new Date(usageSyncedAt).toLocaleString('ko-KR')} 동기화` : ''}`
          : 'Cloudflare 동기화 전 임시 추정값입니다.'}</p>
        <p className="admin-state">7,500분 초과 사용: <strong>{overageAllowed ? `${hardLimitMinutes.toLocaleString()}분까지 허용됨` : '허용 안 됨'}</strong></p>
        <p>{overageAllowed ? `이번 달에는 ${hardLimitMinutes.toLocaleString()}분까지 사용할 수 있습니다. 초과분에는 Cloudflare 사용 요금이 발생할 수 있습니다.` : `${softLimitMinutes.toLocaleString()}분에서 자동 중지됩니다. 직접 허용하면 이번 달에만 ${hardLimitMinutes.toLocaleString()}분까지 사용할 수 있습니다.`}</p>
        <button type="button" onClick={toggleOverage} disabled={busy || usedMinutes >= hardLimitMinutes}>{busy ? '변경 중…' : overageAllowed ? '초과 사용 허용 취소' : `${hardLimitMinutes.toLocaleString()}분까지 초과 사용 허용`}</button>
        <p>끄면 새 음성 참여가 차단되고, 진행 중인 음성 회의도 종료됩니다. YES/NO 상태 기능은 계속 사용할 수 있습니다.</p>
        <button type="button" onClick={toggle} disabled={busy}>{busy ? '변경 중…' : enabled ? '모든 방의 음성 끄기' : '모든 방의 음성 켜기'}</button>
        <hr className="admin-divider" />
        <p className="admin-state">현재 모든 방의 채팅은 <strong>{chatEnabled ? '사용 가능' : '잠김'}</strong> 상태입니다.</p>
        <p>채팅을 잠그면 기존 메시지는 그대로 보이지만 새로운 메시지를 보낼 수 없습니다. 사용자가 자신이 보낸 메시지를 삭제하는 기능은 계속 사용할 수 있습니다.</p>
        <button type="button" onClick={toggleChat} disabled={busy}>{busy ? '변경 중…' : chatEnabled ? '모든 방의 채팅 잠그기' : '모든 방의 채팅 열기'}</button>
        <button type="button" className="admin-logout" onClick={() => { setPassword(''); setAuthenticated(false); setError(''); }}>관리 화면 닫기</button>
      </>}
      {error && <p role="alert" className="admin-error">{error}</p>}
    </div>
  </main>;
}
