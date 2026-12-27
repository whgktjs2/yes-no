import { DurableObject } from 'cloudflare:workers';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { currentMemberLabel, MAX_PARTICIPANTS, ROOM_PATTERN, type ServerMessage } from '../shared/protocol';
import { addChatMessage, deleteChatMessage, EMPTY_ROOM_EXPIRY_MS, emptyRoom, joinRoom, nextOfflineEviction, reconcilePresence, setChoice, setName, updateEmptySince, validPushSubscription, type RoomState, type Member } from './state';
import { emptyVoiceUsage, reconciledVoiceMinutes, recordVoiceUsage, usedVoiceMinutes, usageMonth, voiceLimitPolicy, type OfficialVoiceUsageSync, type VoiceUsageState } from './voice-usage';

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  VOICE_GATE: DurableObjectNamespace<VoiceGate>;
  ALLOWED_ORIGINS: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  RTK_ACCOUNT_ID?: string;
  RTK_APP_ID?: string;
  RTK_API_TOKEN?: string;
  RTK_VOICE_PRESET?: string;
  VOICE_ADMIN_PASSWORD?: string;
  VOICE_MONTHLY_LIMIT_MINUTES?: string;
  VOICE_MONTHLY_EXTENDED_LIMIT_MINUTES?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
}
interface Attachment { memberId?: string; lastSeen: number; visible: boolean; lastChange?: number; lastChat?: number; remoteIp?: string }
const HEARTBEAT_TIMEOUT = 25_000;
const CHECK_INTERVAL = 5_000;
const DEFAULT_VOICE_MONTHLY_LIMIT_MINUTES = 30_000;
const DEFAULT_VOICE_MONTHLY_EXTENDED_LIMIT_MINUTES = 30_000;
const json = (data: unknown, status = 200) => Response.json(data, { status });
const origins = (env: Env) => env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);
const pushEnabled = (env: Env) => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
const voiceGate = (env: Env) => env.VOICE_GATE.get(env.VOICE_GATE.idFromName('global'));
const turnstileEnabled = (env: Env) => !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
const SECURITY_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const securityEncoder = new TextEncoder();
const base64Url = (bytes: Uint8Array) => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};
const decodeBase64Url = (value: string) => {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '='));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
};
async function securityKey(env: Env) {
  return crypto.subtle.importKey('raw', securityEncoder.encode(env.TURNSTILE_SECRET_KEY!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function createSecurityPass(env: Env) {
  const payload = base64Url(securityEncoder.encode(JSON.stringify({ exp: Date.now() + SECURITY_SESSION_MS })));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await securityKey(env), securityEncoder.encode(payload)));
  return { securityPass: `ts1.${payload}.${base64Url(signature)}`, expiresAt: Date.now() + SECURITY_SESSION_MS };
}
async function verifySecurityPass(env: Env, value: unknown) {
  if (!turnstileEnabled(env)) return true;
  if (typeof value !== 'string' || value.length > 1024) return false;
  const [version, payload, signature] = value.split('.');
  if (version !== 'ts1' || !payload || !signature) return false;
  try {
    const valid = await crypto.subtle.verify('HMAC', await securityKey(env), decodeBase64Url(signature), securityEncoder.encode(payload));
    if (!valid) return false;
    const data = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload))) as { exp?: unknown };
    return typeof data.exp === 'number' && data.exp > Date.now();
  } catch { return false; }
}
async function verifyTurnstile(env: Env, token: unknown, remoteIp?: string) {
  if (!turnstileEnabled(env)) return true;
  if (typeof token !== 'string' || token.length < 20 || token.length > 2048) return false;
  const body = new FormData();
  body.set('secret', env.TURNSTILE_SECRET_KEY!);
  body.set('response', token);
  if (remoteIp) body.set('remoteip', remoteIp);
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(8_000) });
    const result = await response.json() as { success?: boolean };
    return response.ok && result.success === true;
  } catch (error) {
    console.error('Turnstile verification failed', error);
    return false;
  }
}
async function adminAuthorized(request: Request, env: Env) {
  const secret = env.VOICE_ADMIN_PASSWORD;
  const supplied = request.headers.get('Authorization')?.replace(/^Bearer /i, '') || '';
  if (!secret || secret.length < 16 || !supplied || supplied.length > 256) return false;
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)), crypto.subtle.digest('SHA-256', new TextEncoder().encode(supplied))]);
  return new Uint8Array(a).every((byte, index) => byte === new Uint8Array(b)[index]);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') return json({ ok: true });
    const origin = request.headers.get('Origin');
    if (!origin || !origins(env).includes(origin)) return json({ error: '허용되지 않은 접속 주소입니다.' }, 403);
    const cors = {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Room-Token, Authorization', 'Access-Control-Max-Age': '600',
      'Vary': 'Origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let response: Response;
    if (url.pathname === '/api/config' && request.method === 'GET') {
      response = json({ pushPublicKey: pushEnabled(env) ? env.VAPID_PUBLIC_KEY : null, turnstileSiteKey: turnstileEnabled(env) ? env.TURNSTILE_SITE_KEY : null });
    } else if (url.pathname === '/api/security-session' && request.method === 'POST') {
      let body: { turnstileToken?: unknown } = {};
      try { body = await request.json() as typeof body; } catch { /* Invalid body is rejected below. */ }
      if (!await verifyTurnstile(env, body.turnstileToken, request.headers.get('CF-Connecting-IP') || undefined)) response = json({ error: '보안 확인에 실패했습니다.' }, 403);
      else response = json(await createSecurityPass(env), 201);
    } else if (url.pathname === '/api/voice-policy' && request.method === 'GET') {
      const policy = await voiceGate(env).fetch('https://voice.internal/state');
      response = json({ enabled: policy.ok && (await policy.json() as { enabled?: boolean }).enabled === true });
    } else if (url.pathname === '/api/chat-policy' && request.method === 'GET') {
      response = await voiceGate(env).fetch('https://voice.internal/chat-state');
    } else if (url.pathname === '/api/admin/voice' && ['GET', 'PUT'].includes(request.method)) {
      if (!env.VOICE_ADMIN_PASSWORD || env.VOICE_ADMIN_PASSWORD.length < 16) response = json({ error: '관리자 암호를 먼저 설정해 주세요.' }, 503);
      else if (!await adminAuthorized(request, env)) response = json({ error: '관리자 암호가 올바르지 않습니다.' }, 401);
      else if (request.method === 'GET') response = await voiceGate(env).fetch('https://voice.internal/state?official=1');
      else {
        let body: unknown;
        try { body = await request.json(); } catch { body = null; }
        const setting = body as { enabled?: unknown; allowOverage?: unknown } | null;
        if (!setting || (typeof setting.enabled !== 'boolean' && typeof setting.allowOverage !== 'boolean')) response = json({ error: '잘못된 설정입니다.' }, 400);
        else response = await voiceGate(env).fetch('https://voice.internal/state', { method: 'PUT', body: JSON.stringify(body) });
      }
    } else if (url.pathname === '/api/admin/chat' && ['GET', 'PUT'].includes(request.method)) {
      if (!env.VOICE_ADMIN_PASSWORD || env.VOICE_ADMIN_PASSWORD.length < 16) response = json({ error: '관리자 암호를 먼저 설정해 주세요.' }, 503);
      else if (!await adminAuthorized(request, env)) response = json({ error: '관리자 암호가 올바르지 않습니다.' }, 401);
      else if (request.method === 'GET') response = await voiceGate(env).fetch('https://voice.internal/chat-state');
      else {
        let body: unknown;
        try { body = await request.json(); } catch { body = null; }
        if (!body || typeof body !== 'object' || typeof (body as { enabled?: unknown }).enabled !== 'boolean') response = json({ error: '잘못된 설정입니다.' }, 400);
        else response = await voiceGate(env).fetch('https://voice.internal/chat-state', { method: 'PUT', body: JSON.stringify(body) });
      }
    } else if (url.pathname === '/api/rooms' && request.method === 'POST') {
      let body: { turnstileToken?: unknown; securityPass?: unknown; roomToken?: unknown } = {};
      try { body = await request.json() as typeof body; } catch { /* Optional when Turnstile is disabled. */ }
      if (!await verifySecurityPass(env, body.securityPass) && !await verifyTurnstile(env, body.turnstileToken, request.headers.get('CF-Connecting-IP') || undefined)) {
        response = json({ error: '보안 확인을 완료해 주세요.' }, 403);
      } else if (turnstileEnabled(env) && (typeof body.roomToken !== 'string' || !/^[a-f0-9]{64}$/.test(body.roomToken))) {
        response = json({ error: '요청을 다시 시도해 주세요.' }, 400);
      } else {
      response = json({ error: '빈 방 코드를 찾지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 503);
      for (let attempt = 0; attempt < 32; attempt++) {
        const code = String(1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000));
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const result = await stub.fetch(new Request('https://room.internal/init', { method: 'POST', body: JSON.stringify({ roomToken: body.roomToken }) }));
        if (result.status === 409) continue;
        if (!result.ok) throw new Error('ROOM_INIT_FAILED');
        response = json({ code }, 201);
        break;
      }
      }
    } else {
      const voice = url.pathname.match(/^\/api\/rooms\/(\d{4})\/voice$/);
      const match = url.pathname.match(/^\/api\/rooms\/(\d{4})\/socket$/);
      if (voice && request.method === 'POST') response = await env.ROOMS.get(env.ROOMS.idFromName(voice[1])).fetch(request);
      else if (!match || !ROOM_PATTERN.test(match[1]) || request.method !== 'GET') response = json({ error: '주소를 찾을 수 없습니다.' }, 404);
      else if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') response = json({ error: 'WebSocket 연결이 필요합니다.' }, 426);
      else return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
    }
    const headers = new Headers(response.headers);
    Object.entries(cors).forEach(([key, value]) => headers.set(key, value));
    return new Response(response.body, { status: response.status, headers });
  },
};

export class VoiceGate extends DurableObject<Env> {
  private disconnecting?: Promise<number>;
  private officialSyncing?: Promise<OfficialVoiceUsageSync | undefined>;
  private async enabled() { return await this.ctx.storage.get<boolean>('enabled') ?? false; }
  private async rooms() { return await this.ctx.storage.get<string[]>('rooms') ?? []; }
  private limitMinutes() {
    const configured = Number(this.env.VOICE_MONTHLY_LIMIT_MINUTES);
    return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_VOICE_MONTHLY_LIMIT_MINUTES;
  }
  private extendedLimitMinutes() {
    const minimum = this.limitMinutes();
    const configured = Number(this.env.VOICE_MONTHLY_EXTENDED_LIMIT_MINUTES);
    return Number.isFinite(configured) && configured > minimum ? configured : Math.max(DEFAULT_VOICE_MONTHLY_EXTENDED_LIMIT_MINUTES, minimum);
  }
  private async usage(now = Date.now()) {
    const stored = await this.ctx.storage.get<VoiceUsageState>('voiceUsage');
    const current = !stored || stored.month !== emptyVoiceUsage(now).month ? emptyVoiceUsage(now) : stored;
    if (current !== stored) await this.ctx.storage.put('voiceUsage', current);
    return current;
  }
  private async officialUsage(usage: VoiceUsageState, refresh: boolean, now = Date.now()) {
    const stored = await this.ctx.storage.get<OfficialVoiceUsageSync>('officialVoiceUsage');
    const current = stored?.month === usage.month ? stored : undefined;
    if (!refresh || (current && now - current.syncedAt < 15 * 60_000)) return current;
    const { RTK_ACCOUNT_ID: account, RTK_APP_ID: app, RTK_API_TOKEN: token } = this.env;
    if (!account || !app || !token) return current;
    this.officialSyncing ||= (async () => {
      const month = usageMonth(now);
      const startDate = `${month}-01`;
      const endDate = new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/realtime/kit/${encodeURIComponent(app)}/analytics/daywise`);
      url.searchParams.set('start_date', startDate);
      url.searchParams.set('end_date', endDate);
      try {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
        const result = await response.json() as { success?: boolean; data?: { session_stats?: { sessions_minutes_consumed?: number } }; errors?: unknown };
        const minutes = result.data?.session_stats?.sessions_minutes_consumed;
        if (!response.ok || !result.success || typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) {
          console.error('RealtimeKit usage sync failed', { status: response.status, errors: result.errors });
          return current;
        }
        // Cloudflare analytics can arrive a little late. Preserve usage accumulated after the
        // previous official snapshot so the management counter never moves backwards.
        const effectiveMinutes = current ? Math.max(minutes, reconciledVoiceMinutes(usage, current)) : minutes;
        const sync: OfficialVoiceUsageSync = { month, minutes: effectiveMinutes, localParticipantMs: usage.participantMs, syncedAt: now };
        await this.ctx.storage.put('officialVoiceUsage', sync);
        return sync;
      } catch (error) {
        console.error('RealtimeKit usage sync failed', error);
        return current;
      }
    })().finally(() => { this.officialSyncing = undefined; });
    return this.officialSyncing;
  }

  private async stateResponse(refreshOfficial = false) {
    const usage = await this.usage();
    const official = await this.officialUsage(usage, refreshOfficial);
    const usedMinutes = reconciledVoiceMinutes(usage, official);
    const estimatedMinutes = usedVoiceMinutes(usage);
    const softLimitMinutes = this.limitMinutes();
    const hardLimitMinutes = this.extendedLimitMinutes();
    const overageAllowed = await this.ctx.storage.get<string>('overageMonth') === usage.month;
    const { limitMinutes, limitReached } = voiceLimitPolicy(usedMinutes, softLimitMinutes, hardLimitMinutes, overageAllowed);
    return {
      enabled: await this.enabled() && !limitReached,
      usedMinutes,
      estimatedMinutes,
      usageSource: official ? 'cloudflare' : 'estimated',
      usageSyncedAt: official?.syncedAt,
      limitMinutes,
      softLimitMinutes,
      hardLimitMinutes,
      overageAllowed,
      limitReached,
    };
  }

  private async disconnectRooms(): Promise<number> {
    this.disconnecting ||= this.closeRegisteredRooms().finally(() => { this.disconnecting = undefined; });
    return this.disconnecting;
  }

  private async closeRegisteredRooms() {
    const codes = await this.rooms();
    const failed: string[] = [];
    for (let i = 0; i < codes.length; i += 20) {
      await Promise.all(codes.slice(i, i + 20).map(async code => {
        try {
          const response = await this.env.ROOMS.get(this.env.ROOMS.idFromName(code)).fetch('https://room.internal/voice-off', { method: 'POST' });
          if (!response.ok) failed.push(code);
        } catch { failed.push(code); }
      }));
    }
    const completed = new Set(codes.filter(code => !failed.includes(code)));
    const remaining = await this.ctx.storage.transaction(async tx => {
      const current = await tx.get<string[]>('rooms') ?? [];
      const next = current.filter(code => !completed.has(code));
      await tx.put('rooms', next);
      return next.length;
    });
    if (remaining) await this.ctx.storage.setAlarm(Date.now() + 5_000);
    return remaining;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/chat-state' && request.method === 'GET') return json({ enabled: await this.ctx.storage.get<boolean>('chatEnabled') ?? true });
    if (path === '/chat-state' && request.method === 'PUT') {
      const { enabled } = await request.json() as { enabled?: boolean };
      if (typeof enabled !== 'boolean') return json({ error: 'INVALID_STATE' }, 400);
      await this.ctx.storage.put('chatEnabled', enabled);
      return json({ enabled });
    }
    if (path === '/state' && request.method === 'GET') return json(await this.stateResponse(url.searchParams.get('official') === '1'));
    if (path === '/register' && request.method === 'POST') {
      const { code, participants } = await request.json() as { code?: string; participants?: number };
      if (!code || !ROOM_PATTERN.test(code)) return json({ error: 'INVALID_ROOM' }, 400);
      if (!Number.isInteger(participants) || participants! < 0 || participants! > MAX_PARTICIPANTS) return json({ error: 'INVALID_PARTICIPANTS' }, 400);
      await this.ctx.storage.transaction(async tx => {
        const rooms = await tx.get<string[]>('rooms') ?? [];
        if (!rooms.includes(code)) await tx.put('rooms', [...rooms, code]);
        const current = tx.get<VoiceUsageState>('voiceUsage');
        const usage = recordVoiceUsage(await current, code, participants!, Date.now());
        await tx.put('voiceUsage', usage);
      });
      const state = await this.stateResponse();
      if (state.limitReached && await this.enabled()) {
        await this.ctx.storage.put('enabled', false);
        await this.ctx.storage.setAlarm(Date.now() + 1);
        state.enabled = false;
      }
      return json(state);
    }
    if (path === '/state' && request.method === 'PUT') {
      const { enabled, allowOverage } = await request.json() as { enabled?: boolean; allowOverage?: boolean };
      if (typeof allowOverage === 'boolean') {
        const usage = await this.usage();
        const usedMinutes = reconciledVoiceMinutes(usage, await this.officialUsage(usage, false));
        if (allowOverage) {
          const hardLimitMinutes = this.extendedLimitMinutes();
          if (usedMinutes >= hardLimitMinutes) return json({ ...await this.stateResponse(), error: '30,000분의 최대 음성 사용 한도에 도달했습니다.' }, 409);
          await this.ctx.storage.put('overageMonth', usage.month);
          await this.ctx.storage.put('enabled', true);
          return json(await this.stateResponse());
        }
        await this.ctx.storage.delete('overageMonth');
        if (usedMinutes >= this.limitMinutes()) {
          await this.ctx.storage.put('enabled', false);
          const failed = await this.disconnectRooms();
          if (failed) return json({ ...await this.stateResponse(), error: `${failed}개 방의 음성 종료를 재시도 중입니다.` }, 502);
        }
        return json(await this.stateResponse());
      }
      if (typeof enabled !== 'boolean') return json({ error: 'INVALID_STATE' }, 400);
      if (enabled) {
        const state = await this.stateResponse();
        if (state.limitReached) return json({ ...state, error: state.overageAllowed ? '30,000분의 최대 음성 사용 한도에 도달했습니다.' : '7,500분을 초과하려면 관리자 화면에서 초과 사용을 허용해 주세요.' }, 409);
        if (!await this.enabled() && (await this.rooms()).length && await this.disconnectRooms())
          return json({ error: '진행 중인 음성을 모두 종료하지 못했습니다. 잠시 후 다시 시도해 주세요.', enabled: false }, 502);
        await this.ctx.storage.put('enabled', true);
        return json({ enabled: true });
      }
      await this.ctx.storage.put('enabled', false);
      const failed = await this.disconnectRooms();
      return failed ? json({ error: `${failed}개 방의 음성 종료를 재시도 중입니다.`, enabled: false }, 502) : json({ enabled: false });
    }
    return json({ error: 'NOT_FOUND' }, 404);
  }

  async alarm() {
    if (!await this.enabled()) await this.disconnectRooms();
  }
}

export class Room extends DurableObject<Env> {
  private room?: RoomState;
  private voiceCreating?: Promise<string>;
  private voiceSyncing?: Promise<boolean>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { this.room = await ctx.storage.get<RoomState>('room'); });
  }

  private attachment(ws: WebSocket): Attachment { return ws.deserializeAttachment() as Attachment; }
  private activeSockets() {
    return this.ctx.getWebSockets().filter(ws => ws.readyState === 1 && this.attachment(ws).lastSeen > Date.now() - HEARTBEAT_TIMEOUT);
  }
  private activeVoiceParticipantCount() {
    if (!this.room) return 0;
    const activeMemberIds = new Set(this.activeSockets().map(ws => this.attachment(ws).memberId).filter((id): id is string => !!id));
    return this.room.members.filter(member => activeMemberIds.has(member.id) && member.voiceJoined).length;
  }
  private send(ws: WebSocket, message: ServerMessage) {
    try { ws.send(JSON.stringify(message)); } catch { /* Closed sockets are cleaned by the alarm. */ }
  }
  private fail(ws: WebSocket, code: string, message: string, close = false) {
    this.send(ws, { type: 'error', code, message });
    if (close) ws.close(4000, code);
  }
  private async save() { await this.ctx.storage.put('room', this.room!); }
  private async refreshPresence(now = Date.now()) {
    if (!this.room) return false;
    const previous = [...this.room.members];
    const onlineIds = new Set(this.activeSockets().map(ws => this.attachment(ws).memberId).filter((id): id is string => !!id));
    if (!reconcilePresence(this.room, onlineIds, now)) return false;
    if (this.room.voiceMeetingId) {
      const remaining = new Set(this.room.members.map(m => m.id));
      for (const member of previous) if (!remaining.has(member.id) && member.voice) {
        this.ctx.waitUntil(this.removeVoiceParticipant(this.room.voiceMeetingId!, member.voice.id).catch(() => {}));
      }
    }
    await this.save();
    return true;
  }
  private async schedule() {
    const hasActiveMembers = this.activeSockets().some(ws => !!this.attachment(ws).memberId);
    let next = hasActiveMembers ? Date.now() + CHECK_INTERVAL : (this.room?.emptySince || Date.now()) + EMPTY_ROOM_EXPIRY_MS;
    const eviction = this.room && nextOfflineEviction(this.room);
    if (eviction !== null && eviction !== undefined) next = Math.min(next, eviction);
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, next));
  }
  private broadcast() {
    if (!this.room) return;
    const sockets = this.activeSockets();
    const online = new Set(sockets.map(ws => this.attachment(ws).memberId));
    const members = this.room.members.map(({ id, slot, choice, name, voiceJoined, voiceMuted, voiceReconnecting }) => ({ id, slot, choice, name, online: online.has(id), voiceJoined: online.has(id) && !!voiceJoined, voiceMuted: !!voiceMuted, voiceReconnecting: online.has(id) && !!voiceReconnecting }));
    for (const ws of sockets) {
      const selfId = this.attachment(ws).memberId;
      if (selfId) this.send(ws, { type: 'snapshot', selfId, members, messages: this.room.messages || [], revision: this.room.revision });
    }
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/voice-off' && request.method === 'POST') return this.forceVoiceOff();
    if (path.endsWith('/voice') && request.method === 'POST') return this.voiceToken(request);
    if (path === '/init' && request.method === 'POST') {
      if (this.room) return json({ error: 'ROOM_EXISTS' }, 409);
      let body: { roomToken?: unknown } = {};
      try { body = await request.json() as typeof body; } catch { /* Optional when Turnstile is disabled. */ }
      this.room = emptyRoom();
      if (turnstileEnabled(this.env) && typeof body.roomToken === 'string' && /^[a-f0-9]{64}$/.test(body.roomToken)) {
        this.room.accessGrants = { [body.roomToken]: Date.now() + 5 * 60_000 };
      }
      await this.save(); await this.schedule();
      return json({ ok: true });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ lastSeen: Date.now(), visible: true, remoteIp: request.headers.get('CF-Connecting-IP') || undefined } satisfies Attachment);
    if (!this.room) this.fail(server, 'ROOM_NOT_FOUND', '방을 찾을 수 없거나 만료되었습니다.', true);
    else if (this.ctx.getWebSockets().length > MAX_PARTICIPANTS * 3) this.fail(server, 'TOO_MANY_CONNECTIONS', '잠시 후 다시 연결해 주세요.', true);
    await this.schedule();
    return new Response(null, { status: 101, webSocket: client });
  }

  private async realtime(path: string, body: unknown) {
    const { RTK_ACCOUNT_ID: account, RTK_APP_ID: app, RTK_API_TOKEN: token } = this.env;
    if (!account || !app || !token) throw new Error('VOICE_NOT_CONFIGURED');
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/realtime/kit/${encodeURIComponent(app)}${path}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as { success?: boolean; data?: Record<string, unknown>; errors?: Array<{ code?: number }> };
    if (!response.ok || !result.success || !result.data) {
      const operation = path === '/meetings' ? '회의 생성' : '참여자 등록';
      const code = result.errors?.[0]?.code;
      console.error('RealtimeKit API failed', { operation, status: response.status, code });
      throw new Error(`${operation} 실패: HTTP ${response.status}${code ? `, 코드 ${code}` : ''}`);
    }
    return result.data;
  }

  private async removeVoiceParticipant(meetingId: string, participantId: string) {
    const { RTK_ACCOUNT_ID: account, RTK_APP_ID: app, RTK_API_TOKEN: token } = this.env;
    if (!account || !app || !token) return;
    await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/realtime/kit/${encodeURIComponent(app)}/meetings/${encodeURIComponent(meetingId)}/participants/${encodeURIComponent(participantId)}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000),
    });
  }

  private async voiceAllowed(register = false) {
    const response = await voiceGate(this.env).fetch(`https://voice.internal${register ? '/register' : '/state'}`, register
      ? { method: 'POST', body: JSON.stringify({ code: this.ctx.id.name, participants: this.activeVoiceParticipantCount() }) } : undefined);
    if (!response.ok) throw new Error('VOICE_POLICY_UNAVAILABLE');
    const data = await response.json() as { enabled: boolean };
    return data.enabled;
  }

  private async chatAllowed() {
    const response = await voiceGate(this.env).fetch('https://voice.internal/chat-state');
    if (!response.ok) return false;
    return (await response.json() as { enabled?: boolean }).enabled === true;
  }

  private async syncVoicePolicy(ws?: WebSocket) {
    this.voiceSyncing ||= (async () => {
      const enabled = await this.voiceAllowed(!!this.room?.voiceMeetingId);
      if (!enabled && this.room?.voiceMeetingId) await this.forceVoiceOff();
      return enabled;
    })().finally(() => { this.voiceSyncing = undefined; });
    const enabled = await this.voiceSyncing;
    if (ws) this.send(ws, { type: 'voicePolicy', enabled });
    return enabled;
  }

  private async forceVoiceOff(): Promise<Response> {
    if (!this.room) return json({ ok: true });
    for (const ws of this.activeSockets()) this.send(ws, { type: 'voicePolicy', enabled: false });
    for (const member of this.room.members) { member.voiceJoined = false; member.voiceMuted = true; member.voiceReconnecting = false; }
    this.room.revision++;
    await this.save();
    this.ctx.waitUntil(this.voiceAllowed(true).catch(() => false));
    this.broadcast();
    const meetingId = this.room.voiceMeetingId;
    if (!meetingId) return json({ ok: true });
    const { RTK_ACCOUNT_ID: account, RTK_APP_ID: app, RTK_API_TOKEN: token } = this.env;
    if (!account || !app || !token) return json({ error: 'VOICE_NOT_CONFIGURED' }, 503);
    try {
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/realtime/kit/${encodeURIComponent(app)}/meetings/${encodeURIComponent(meetingId)}`, {
        method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'INACTIVE' }), signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
      if (response.ok && !(await response.json() as { success?: boolean }).success) throw new Error('RealtimeKit rejected meeting termination');
      if (this.room.voiceMeetingId === meetingId) {
        delete this.room.voiceMeetingId;
        for (const member of this.room.members) delete member.voice;
        await this.save();
      }
      return json({ ok: true });
    } catch (error) {
      console.error('RealtimeKit meeting termination failed', error);
      return json({ error: 'VOICE_TERMINATION_FAILED' }, 502);
    }
  }

  private async voiceToken(request: Request): Promise<Response> {
    if (!this.room) return json({ error: '방이 만료되었습니다.' }, 404);
    const token = request.headers.get('X-Room-Token');
    const member = this.room.members.find(m => m.token === token);
    const online = this.activeSockets().some(ws => this.attachment(ws).memberId === member?.id);
    if (!member || !online) return json({ error: '먼저 방에 연결해 주세요.' }, 403);
    if (!await this.voiceAllowed(!!this.room.voiceMeetingId)) return json({ error: '관리자가 음성 대화를 껐습니다.' }, 403);
    if (!this.env.RTK_VOICE_PRESET || !this.env.RTK_API_TOKEN || !this.env.RTK_APP_ID || !this.env.RTK_ACCOUNT_ID)
      return json({ error: '음성 서비스 설정이 아직 완료되지 않았습니다.' }, 503);
    if (member.voice && member.voice.expiresAt > Date.now() + 60_000) {
      if (!await this.voiceAllowed(true)) return json({ error: '관리자가 음성 대화를 껐습니다.' }, 403);
      return json({ authToken: member.voice.token });
    }
    try {
      if (!this.room.voiceMeetingId) {
        this.voiceCreating ||= this.realtime('/meetings', { title: 'YES/NO voice room' }).then(async data => {
          if (typeof data.id !== 'string') throw new Error('VOICE_SERVICE_FAILED');
          this.room!.voiceMeetingId = data.id;
          await this.save();
          return data.id;
        }).finally(() => { this.voiceCreating = undefined; });
        await this.voiceCreating;
      }
      if (!await this.voiceAllowed(true)) { await this.forceVoiceOff(); return json({ error: '관리자가 음성 대화를 껐습니다.' }, 403); }
      if (member.voice) {
        this.ctx.waitUntil(this.removeVoiceParticipant(this.room.voiceMeetingId!, member.voice.id).catch(() => {}));
        delete member.voice;
      }
      const expiresAt = Date.now() + 2 * 60 * 60 * 1000;
      const data = await this.realtime(`/meetings/${encodeURIComponent(this.room.voiceMeetingId!)}/participants`, {
        name: member.name || `Participant ${member.slot}`, preset_name: this.env.RTK_VOICE_PRESET,
        custom_participant_id: member.id,
        token: { expires_on: new Date(expiresAt).toISOString() },
      });
      const authToken = data.token ?? data.authToken;
      if (typeof authToken !== 'string' || typeof data.id !== 'string') throw new Error('VOICE_SERVICE_FAILED');
      member.voice = { id: data.id, token: authToken, expiresAt };
      await this.save();
      if (!await this.voiceAllowed(true)) { await this.forceVoiceOff(); return json({ error: '관리자가 음성 대화를 껐습니다.' }, 403); }
      return json({ authToken });
    } catch (cause) {
      console.error('Voice token preparation failed', cause);
      return json({ error: '음성 연결을 준비하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 502);
    }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string' || raw.length > 4096) return this.fail(ws, 'BAD_MESSAGE', '요청이 올바르지 않습니다.', true);
    let data: Record<string, unknown>;
    try { data = JSON.parse(raw); if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(); }
    catch { return this.fail(ws, 'BAD_MESSAGE', '요청이 올바르지 않습니다.', true); }
    if (!this.room) return this.fail(ws, 'ROOM_NOT_FOUND', '방이 만료되었습니다.', true);
    const attachment = this.attachment(ws);
    attachment.lastSeen = Date.now();
    ws.serializeAttachment(attachment);

    if (data.type === 'hello') {
      if (attachment.memberId) return;
      if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) return this.fail(ws, 'BAD_TOKEN', '다시 접속해 주세요.', true);
      const existingMember = this.room.members.some(member => member.token === data.token);
      if (turnstileEnabled(this.env) && !existingMember) {
        const granted = (this.room.accessGrants?.[data.token] || 0) >= Date.now();
        if (!granted && !await verifySecurityPass(this.env, data.securityPass) && !await verifyTurnstile(this.env, data.turnstileToken, attachment.remoteIp)) {
          return this.fail(ws, 'TURNSTILE_REQUIRED', '보안 확인을 완료한 뒤 다시 참여해 주세요.', true);
        }
        if (this.room.accessGrants) delete this.room.accessGrants[data.token];
      }
      if (await this.refreshPresence()) this.broadcast();
      let member: Member;
      try { member = joinRoom(this.room, data.token); }
      catch { return this.fail(ws, 'ROOM_FULL', `방이 가득 찼습니다. (${MAX_PARTICIPANTS}/${MAX_PARTICIPANTS})`, true); }
      // Detach superseded sockets first so their later close events cannot hide the new connection.
      for (const other of this.ctx.getWebSockets()) {
        if (other !== ws && this.attachment(other).memberId === member.id) {
          other.serializeAttachment({ lastSeen: 0, visible: false });
          other.close(4001, 'REPLACED');
        }
      }
      ws.serializeAttachment({ memberId: member.id, lastSeen: Date.now(), visible: data.visible !== false } satisfies Attachment);
      delete this.room.emptySince;
      member.voiceJoined = false;
      member.voiceMuted = true;
      member.voiceReconnecting = false;
      this.room.lastActivity = Date.now();
      reconcilePresence(this.room, new Set(this.activeSockets().map(socket => this.attachment(socket).memberId).filter((id): id is string => !!id)), Date.now());
      await this.save();
      this.broadcast();
      try { await this.syncVoicePolicy(ws); } catch { this.send(ws, { type: 'voicePolicy', enabled: false }); }
      await this.schedule();
      return;
    }

    const member = this.room.members.find(m => m.id === attachment.memberId);
    if (!member) return this.fail(ws, 'UNAUTHORIZED', '먼저 방에 접속해 주세요.', true);
    if (data.type === 'ping' || data.type === 'visibility') {
      if (typeof data.visible === 'boolean') attachment.visible = data.visible;
      ws.serializeAttachment(attachment);
      this.send(ws, { type: 'pong' });
      if (this.room.voiceMeetingId) this.ctx.waitUntil(this.syncVoicePolicy(ws).catch(() => {}));
    } else if (data.type === 'voice' && typeof data.joined === 'boolean' && typeof data.muted === 'boolean') {
      if (data.joined && !await this.voiceAllowed(true)) return this.fail(ws, 'VOICE_DISABLED', '관리자가 음성 대화를 껐습니다.');
      if (data.joined && !member.voice) return this.fail(ws, 'VOICE_UNAUTHORIZED', '음성 참여 자격을 확인할 수 없습니다.');
      member.voiceJoined = data.joined;
      member.voiceMuted = data.muted;
      member.voiceReconnecting = data.reconnecting === true && !data.joined;
      await this.save();
      this.broadcast();
      this.ctx.waitUntil(this.syncVoicePolicy(ws).catch(() => {}));
    } else if (data.type === 'rename') {
      try {
        if (setName(this.room, member.id, data.name)) { await this.save(); this.broadcast(); }
      } catch (error) {
        this.fail(ws, 'INVALID_NAME', error instanceof Error && error.message === 'NAME_TAKEN' ? '이미 사용 중인 이름입니다.' : '이름은 16자 이내로 입력해 주세요.');
      }
    } else if (data.type === 'chat') {
      if (!await this.chatAllowed()) return this.fail(ws, 'CHAT_DISABLED', '관리자가 전체 채팅을 잠갔습니다.');
      if (Date.now() - (attachment.lastChat || 0) < 700) return this.fail(ws, 'RATE_LIMITED', '메시지는 잠시 후 다시 보내 주세요.');
      try {
        addChatMessage(this.room, member.id, data.text);
        attachment.lastChat = Date.now();
        ws.serializeAttachment(attachment);
        await this.save();
        this.broadcast();
      } catch {
        this.fail(ws, 'INVALID_CHAT', '메시지는 1자 이상 200자 이내로 입력해 주세요.');
      }
    } else if (data.type === 'deleteChat') {
      try {
        if (deleteChatMessage(this.room, member.id, data.messageId)) { await this.save(); this.broadcast(); }
      } catch (error) {
        this.fail(ws, error instanceof Error && error.message === 'FORBIDDEN' ? 'FORBIDDEN' : 'INVALID_CHAT', '자신이 보낸 메시지만 삭제할 수 있습니다.');
      }
    } else if (data.type === 'choice') {
      if (data.choice !== 'YES' && data.choice !== 'NO') return this.fail(ws, 'INVALID_CHOICE', 'YES 또는 NO를 선택해 주세요.');
      if (Date.now() - (attachment.lastChange || 0) < 150) return this.fail(ws, 'RATE_LIMITED', '잠시 후 다시 선택해 주세요.');
      if (!setChoice(this.room, member.id, data.choice)) { this.broadcast(); return; }
      attachment.lastChange = Date.now();
      ws.serializeAttachment(attachment);
      await this.save();
      this.broadcast();
      const eventId = `${this.room.revision}-${crypto.randomUUID()}`;
      for (const other of this.activeSockets()) {
        if (this.attachment(other).memberId !== member.id) this.send(other, { type: 'changed', memberId: member.id, choice: data.choice, eventId });
      }
      this.ctx.waitUntil(this.notifyOthers(member, eventId));
    } else if (data.type === 'subscribe') {
      if (!pushEnabled(this.env)) return this.fail(ws, 'PUSH_UNAVAILABLE', '현재 화면 안 알림을 사용할 수 있습니다.');
      if (!validPushSubscription(data.subscription) || typeof data.appUrl !== 'string' || !this.validAppUrl(data.appUrl)) {
        return this.fail(ws, 'BAD_SUBSCRIPTION', '알림 등록에 실패했습니다. 다시 시도해 주세요.');
      }
      member.push = data.subscription;
      member.appUrl = data.appUrl;
      await this.save();
      this.send(ws, { type: 'subscribed', enabled: true });
    } else if (data.type === 'unsubscribe') {
      delete member.push;
      delete member.appUrl;
      await this.save();
      this.send(ws, { type: 'subscribed', enabled: false });
    } else if (data.type === 'leave') {
      if (member.voice && this.room.voiceMeetingId) {
        this.ctx.waitUntil(this.removeVoiceParticipant(this.room.voiceMeetingId, member.voice.id).catch(() => {}));
      }
      this.room.members = this.room.members.filter(m => m.id !== member.id);
      this.room.lastActivity = Date.now();
      this.room.revision++;
      ws.serializeAttachment({ lastSeen: 0, visible: false });
      updateEmptySince(this.room, this.activeSockets().some(socket => !!this.attachment(socket).memberId), Date.now());
      await this.save();
      ws.close(1000, 'LEFT');
      this.broadcast();
      if (this.room.voiceMeetingId) this.ctx.waitUntil(this.voiceAllowed(true).catch(() => false));
      await this.schedule();
    }
  }

  private validAppUrl(value: string) {
    try { const url = new URL(value); return value.length < 1000 && origins(this.env).includes(url.origin); } catch { return false; }
  }

  private async notifyOthers(sender: Member, eventId: string) {
    if (!this.room || !pushEnabled(this.env)) return;
    const visible = new Set(this.activeSockets().filter(ws => this.attachment(ws).visible).map(ws => this.attachment(ws).memberId));
    const members = [...this.room.members];
    await Promise.allSettled(members.filter(m => m.id !== sender.id && m.push && !visible.has(m.id)).map(async recipient => {
      const subscription = recipient.push!;
      const label = currentMemberLabel(members, sender.id, '상대방');
      const payload = await buildPushPayload({ data: JSON.stringify({ title: 'YES / NO', body: `${label}의 상태가 변경되었습니다.`, eventId, url: recipient.appUrl }), options: { ttl: 60 } }, subscription, {
        subject: this.env.VAPID_SUBJECT!, publicKey: this.env.VAPID_PUBLIC_KEY!, privateKey: this.env.VAPID_PRIVATE_KEY!,
      });
      const result = await fetch(subscription.endpoint, { ...payload, redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (result.status === 404 || result.status === 410) {
        // Do not overwrite a newer subscription installed while the request was in flight.
        if (recipient.push?.endpoint === subscription.endpoint && this.room?.members.includes(recipient)) {
          delete recipient.push;
          await this.save();
        }
      }
    }));
  }

  async webSocketClose(ws: WebSocket, code: number) {
    ws.close(code >= 1000 && code <= 4999 && ![1004, 1005, 1006, 1015].includes(code) ? code : 1000);
    ws.serializeAttachment({ lastSeen: 0, visible: false });
    if (this.room) {
      this.room.lastActivity = Date.now();
      if (!await this.refreshPresence()) await this.save();
      if (updateEmptySince(this.room, this.activeSockets().some(socket => !!this.attachment(socket).memberId), Date.now())) await this.save();
      if (this.room.voiceMeetingId) this.ctx.waitUntil(this.voiceAllowed(true).catch(() => false));
    }
    this.broadcast();
    await this.schedule();
  }
  async webSocketError(ws: WebSocket) { await this.webSocketClose(ws, 1011); }

  async alarm() {
    const sockets = this.ctx.getWebSockets();
    let expiredSocket = false;
    for (const ws of sockets) {
      if (this.attachment(ws).lastSeen < Date.now() - HEARTBEAT_TIMEOUT) {
        ws.serializeAttachment({ lastSeen: 0, visible: false });
        ws.close(4002, 'HEARTBEAT_TIMEOUT');
        expiredSocket = true;
      }
    }
    if (expiredSocket && this.room) this.room.lastActivity = Date.now();
    const changed = await this.refreshPresence();
    if (expiredSocket && this.room && !changed) await this.save();
    if (expiredSocket || changed) this.broadcast();
    if ((expiredSocket || changed) && this.room?.voiceMeetingId) this.ctx.waitUntil(this.voiceAllowed(true).catch(() => false));
    const hasActiveMembers = this.activeSockets().some(ws => !!this.attachment(ws).memberId);
    if (this.room && updateEmptySince(this.room, hasActiveMembers, Date.now())) await this.save();
    if (!hasActiveMembers && this.room?.emptySince !== undefined && Date.now() - this.room.emptySince >= EMPTY_ROOM_EXPIRY_MS) {
      if (this.room.voiceMeetingId) await this.forceVoiceOff();
      this.room = undefined;
      await this.ctx.storage.deleteAll();
      return;
    }
    if (!this.room) { await this.ctx.storage.deleteAlarm(); return; }
    await this.schedule();
  }
}
