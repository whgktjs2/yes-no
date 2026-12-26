import { useEffect, useRef, useState } from 'react';
import RealtimeKitClient from '@cloudflare/realtimekit';
import { API_URL, storageGet, storageSet, tokenFor } from './connection';
import { currentMemberLabel, type MemberView } from '../shared/protocol';

type Meeting = Awaited<ReturnType<typeof RealtimeKitClient.init>>;
type AudioSetting = { volume: number; muted: boolean };
type RemoteTrack = { memberId: string; track: MediaStreamTrack };
type MicrophoneMediaSession = Omit<MediaSession, 'setActionHandler'> & {
  setActionHandler(action: 'togglemicrophone', handler: (() => void) | null): void;
};

const defaultAudioSetting: AudioSetting = { volume: 1, muted: false };

function loadAudioSettings(room: string): Record<string, AudioSetting> {
  try {
    const parsed = JSON.parse(storageGet(`yn:voice-mix:${room}`) || '{}') as Record<string, Partial<AudioSetting>>;
    return Object.fromEntries(Object.entries(parsed).map(([id, setting]) => [id, {
      volume: Math.min(1, Math.max(0, Number(setting.volume ?? 1))), muted: setting.muted === true,
    }]));
  } catch { return {}; }
}

function RemoteParticipantAudio({ track, setting }: { track: MediaStreamTrack; setting: AudioSetting }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.srcObject = new MediaStream([track]);
    void audio.play().catch(() => {});
    return () => { audio.pause(); audio.srcObject = null; };
  }, [track]);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.volume = setting.volume;
    ref.current.muted = setting.muted;
  }, [setting.volume, setting.muted]);
  return <audio ref={ref} className="remote-participant-audio" autoPlay playsInline />;
}

export function VoiceIcon({ name }: { name: 'mic' | 'speaking' | 'micOff' | 'leave' | 'headset' }) {
  const paths = {
    speaking: <><rect x="4" y="3" width="6" height="11" rx="3" /><path d="M1 11a6 6 0 0 0 12 0M7 17v4M4 21h6M16 7q3 4 0 8M20 4q5 7 0 14" /></>,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" /></>,
    micOff: <><path d="m4 4 16 16M9.2 5.2A3 3 0 0 1 15 6v5c0 .5-.1 1-.3 1.4M6 11a6 6 0 0 0 10.5 4M12 18v3M9 21h6" /></>,
    leave: <><path d="M14 5h5v14h-5M10 8l-4 4 4 4M6 12h10" /></>,
    headset: <><path d="M4 13v-2a8 8 0 0 1 16 0v2M4 13h3v6H5a1 1 0 0 1-1-1v-5ZM20 13h-3v6h2a1 1 0 0 0 1-1v-5Z" /></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

export function VoiceControls({ volumeTarget, closeTarget, room, connected, enabled, selfId, members, send, onSpeakingChange }: {
  volumeTarget: string | null; closeTarget: () => void;
  room: string; connected: boolean; enabled: boolean; selfId: string | null; members: MemberView[];
  send: (message: unknown) => boolean; onSpeakingChange: (ids: Set<string>) => void;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [status, setStatus] = useState<'idle' | 'joining' | 'joined' | 'error'>('idle');
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState('');
  const [reconnecting, setReconnecting] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [audioSettings, setAudioSettings] = useState<Record<string, AudioSetting>>(() => loadAudioSettings(room));
  const [remoteTracks, setRemoteTracks] = useState<RemoteTrack[]>([]);
  const meetingRef = useRef<Meeting | null>(null);

  const audioContextRef = useRef<AudioContext | null>(null);
  const remoteAudioContextRef = useRef<AudioContext | null>(null);
  const generation = useRef(0);
  const connectingRef = useRef(false);
  const manualLeaveRef = useRef(false);
  const recoveringRef = useRef(false);
  const remoteSpeakers = useRef(new Set<string>());
  const localSpeaking = useRef(false);

  useEffect(() => { setAudioSettings(loadAudioSettings(room)); setMixerOpen(false); }, [room]);
  useEffect(() => { storageSet(`yn:voice-mix:${room}`, JSON.stringify(audioSettings)); }, [room, audioSettings]);

  useEffect(() => {
    if (!meeting) { setRemoteTracks([]); return; }
    let signature = '';
    const sync = () => {
      const tracks = meeting.participants.active.toArray()
        .filter(participant => participant.audioTrack && participant.customParticipantId && participant.customParticipantId !== selfId)
        .map(participant => ({ memberId: participant.customParticipantId!, track: participant.audioTrack! }));
      const nextSignature = tracks.map(item => `${item.memberId}:${item.track.id}`).sort().join('|');
      if (nextSignature !== signature) { signature = nextSignature; setRemoteTracks(tracks); }
    };
    sync();
    const timer = window.setInterval(sync, 350);
    return () => { window.clearInterval(timer); setRemoteTracks([]); };
  }, [meeting, selfId]);

  const audioSettingFor = (memberId: string) => audioSettings[memberId] || defaultAudioSetting;
  const changeAudioSetting = (memberId: string, patch: Partial<AudioSetting>) => {
    setAudioSettings(current => ({ ...current, [memberId]: { ...(current[memberId] || defaultAudioSetting), ...patch } }));
  };

  const updateSpeaking = () => {
    const ids = new Set(remoteSpeakers.current);
    if (localSpeaking.current && selfId) ids.add(selfId);
    onSpeakingChange(ids);
  };

  const leave = (manual = true) => {
    manualLeaveRef.current = manual;
    connectingRef.current = false;
    recoveringRef.current = false;
    setReconnecting(false);
    setMixerOpen(false);
    closeTarget();
    remoteSpeakers.current.clear();
    localSpeaking.current = false;
    onSpeakingChange(new Set());
    send({ type: 'voice', joined: false, muted: true, reconnecting: false });
    generation.current++;
    const current = meetingRef.current;
    meetingRef.current = null;
    setMeeting(null);
    setMuted(true);
    setStatus('idle');
    if (current) void current.leave().catch(() => {});
  };

  useEffect(() => {
    if (!connected || !enabled) leave(false);
  }, [connected, enabled, room]);
  useEffect(() => () => { generation.current++; if (meetingRef.current) void meetingRef.current.leave().catch(() => {}); }, [room]);

  useEffect(() => {
    if (!meeting) return;
    const onAudioUpdate = ({ audioEnabled }: { audioEnabled: boolean }) => {
      setMuted(!audioEnabled);
      send({ type: 'voice', joined: true, muted: !audioEnabled, reconnecting: false });
    };
    meeting.self.on('audioUpdate', onAudioUpdate);
    return () => { meeting.self.off('audioUpdate', onAudioUpdate); };
  }, [meeting, send]);

  useEffect(() => {
    if (!meeting) return;
    const context = new AudioContext();
    remoteAudioContextRef.current = context;
    let sources: MediaStreamAudioSourceNode[] = [];
    let analysers: Array<{ id: string; analyser: AnalyserNode; samples: Float32Array<ArrayBuffer> }> = [];
    let signature = '';
    let frame = 0;
    let stopped = false;
    const lastSound = new Map<string, number>();

    const syncTracks = () => {
      const participants = meeting.participants.active.toArray()
        .filter(participant => participant.audioEnabled && participant.audioTrack && participant.customParticipantId !== selfId);
      const nextSignature = participants.map(participant => `${participant.id}:${participant.audioTrack?.id}`).sort().join('|');
      if (signature === nextSignature) return;
      signature = nextSignature;
      sources.forEach(source => source.disconnect());
      sources = [];
      analysers = participants.map(participant => {
        const source = context.createMediaStreamSource(new MediaStream([participant.audioTrack!]));
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        sources.push(source);
        return { id: participant.customParticipantId!, analyser, samples: new Float32Array(analyser.fftSize) };
      });
    };
    const measure = () => {
      syncTracks();
      const now = performance.now();
      for (const item of analysers) {
        item.analyser.getFloatTimeDomainData(item.samples);
        let power = 0;
        for (const sample of item.samples) power += sample * sample;
        if (Math.sqrt(power / item.samples.length) > 0.025) lastSound.set(item.id, now);
      }
      const speaking = new Set([...lastSound].filter(([, at]) => now - at < 450).map(([id]) => id));
      const changed = speaking.size !== remoteSpeakers.current.size || [...speaking].some(id => !remoteSpeakers.current.has(id));
      if (changed) { remoteSpeakers.current = speaking; updateSpeaking(); }
      frame = requestAnimationFrame(measure);
    };
    void context.resume().then(() => { if (!stopped) frame = requestAnimationFrame(measure); }).catch(() => {});
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      sources.forEach(source => source.disconnect());
      void context.close();
      if (remoteAudioContextRef.current === context) remoteAudioContextRef.current = null;
      remoteSpeakers.current.clear();
      updateSpeaking();
    };
  }, [meeting, selfId, onSpeakingChange]);

  useEffect(() => {
    if (!meeting || muted || !selfId || !meeting.self.audioTrack) {
      if (localSpeaking.current) { localSpeaking.current = false; updateSpeaking(); }
      return;
    }
    const context = audioContextRef.current || new AudioContext();
    audioContextRef.current = context;
    const source = context.createMediaStreamSource(new MediaStream([meeting.self.audioTrack]));
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let frame = 0;
    let lastSound = 0;
    let stopped = false;
    const measure = () => {
      analyser.getFloatTimeDomainData(samples);
      const level = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
      if (level > 0.035) lastSound = performance.now();
      const speaking = performance.now() - lastSound < 350;
      if (speaking !== localSpeaking.current) { localSpeaking.current = speaking; updateSpeaking(); }
      frame = requestAnimationFrame(measure);
    };
    void context.resume().then(() => { if (!stopped) frame = requestAnimationFrame(measure); }).catch(() => {});
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      source.disconnect();
      void context.close();
      if (audioContextRef.current === context) audioContextRef.current = null;
      if (localSpeaking.current) { localSpeaking.current = false; updateSpeaking(); }
    };
  }, [meeting, muted, selfId, onSpeakingChange]);

  const join = async (automatic = false) => {
    if (!connected || !enabled || connectingRef.current) return;
    connectingRef.current = true;
    manualLeaveRef.current = false;
    recoveringRef.current = automatic;
    setReconnecting(automatic);
    if (automatic) send({ type: 'voice', joined: false, muted: true, reconnecting: true });
    const currentGeneration = ++generation.current;
    setStatus('joining');
    setError('');
    for (let attempt = 1; attempt <= 3; attempt++) {
      let client: Meeting | null = null;
      try {
        if (attempt > 1) setError(`음성 자동 재연결 중 (${attempt}/3)`);
        const response = await fetch(`${API_URL}/api/rooms/${room}/voice`, {
          method: 'POST', headers: { 'X-Room-Token': tokenFor(room) }, signal: AbortSignal.timeout(15_000),
        });
        const data = await response.json() as { authToken?: string; error?: string };
        if (!response.ok || !data.authToken) throw new Error(data.error || '음성 참여 토큰을 받지 못했습니다.');
        client = await RealtimeKitClient.init({ authToken: data.authToken,
          defaults: { audio: false, video: false, autoSwitchAudioDevice: true } });
        if (generation.current !== currentGeneration) { await client.leave().catch(() => {}); return; }
        await client.join();
        if (generation.current !== currentGeneration) { await client.leave().catch(() => {}); return; }
        await client.self.disableAudio();
        meetingRef.current = client;
        setMeeting(client);
        setMuted(true);
        setStatus('joined');
        setError('');
        send({ type: 'voice', joined: true, muted: true, reconnecting: false });
        recoveringRef.current = false;
        setReconnecting(false);
        connectingRef.current = false;
        return;
      } catch (cause) {
        if (client) await client.leave().catch(() => {});
        if (generation.current !== currentGeneration) return;
        if (attempt < 3) {
          await new Promise(resolve => setTimeout(resolve, attempt * 1_000));
          continue;
        }
        setError(cause instanceof Error ? `${cause.message} 자동 재연결을 3회 시도했습니다.` : '음성 자동 재연결을 3회 시도했지만 실패했습니다.');
        setStatus('error');
        send({ type: 'voice', joined: false, muted: true, reconnecting: false });
      }
    }
    recoveringRef.current = false;
    setReconnecting(false);
    connectingRef.current = false;
  };

  useEffect(() => {
    if (!meeting) return;
    const recover = () => {
      if (manualLeaveRef.current || recoveringRef.current || connectingRef.current) return;
      recoveringRef.current = true;
      meetingRef.current = null;
      setMeeting(null);
      setMuted(true);
      send({ type: 'voice', joined: false, muted: true, reconnecting: true });
      void meeting.leave().catch(() => {});
      void join(true);
    };
    const onSocket = ({ state }: { state: string }) => { if (state === 'failed') recover(); };
    const onRoomLeft = ({ state }: { state: string }) => { if (state === 'disconnected' || state === 'failed') recover(); };
    meeting.meta.on('socketConnectionUpdate', onSocket);
    meeting.self.on('roomLeft', onRoomLeft);
    return () => {
      meeting.meta.off('socketConnectionUpdate', onSocket);
      meeting.self.off('roomLeft', onRoomLeft);
    };
  }, [meeting, connected, enabled, room]);

  const [holdMode, setHoldMode] = useState(false);
  const desired = useRef(false);
  const busyMic = useRef(false);
  const setMic = async (active: boolean) => {
    desired.current = active;
    if (busyMic.current) return;
    const client = meetingRef.current;
    if (!client) return;
    busyMic.current = true;
    const nextMicActive = active;
    const mediaSession = 'mediaSession' in navigator
      ? navigator.mediaSession as unknown as MicrophoneMediaSession
      : null;

    // Safari requires microphone activation while the screen/headset action
    // still has user activation. Do this before awaiting the RTC client.
    if (typeof mediaSession?.setMicrophoneActive === 'function') {
      void mediaSession.setMicrophoneActive(nextMicActive).catch(() => {});
    }
    try {
      if (nextMicActive && !audioContextRef.current) {
        audioContextRef.current = new AudioContext();
        void audioContextRef.current.resume().catch(() => {});
      }
      if (nextMicActive) await client.self.enableAudio();
      else await client.self.disableAudio();
      if (client !== meetingRef.current) return;
      setMuted(!client.self.audioEnabled);
      send({ type: 'voice', joined: true, muted: !client.self.audioEnabled, reconnecting: false });
      if (typeof mediaSession?.setMicrophoneActive === 'function') {
        void mediaSession.setMicrophoneActive(client.self.audioEnabled).catch(() => {});
      }
      setError('');
    } catch {
      if (client !== meetingRef.current) return;
      if (typeof mediaSession?.setMicrophoneActive === 'function') {
        void mediaSession.setMicrophoneActive(!nextMicActive).catch(() => {});
      }
      if (nextMicActive && audioContextRef.current) {
        void audioContextRef.current.close();
        audioContextRef.current = null;
      }
      setError('마이크를 사용할 수 없습니다. 브라우저 권한과 이어폰 연결을 확인해 주세요.');
    } finally {
      busyMic.current = false;
      if (client === meetingRef.current && desired.current !== nextMicActive) void setMic(desired.current);
    }
  };

  useEffect(() => {
    if (!holdMode || status !== 'joined') return;
    const release = () => { if (desired.current) void setMic(false); };
    const hide = () => { if (document.hidden) release(); };
    const keyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || document.querySelector('[role="dialog"]') ||
          (e.target instanceof Element && e.target.closest('input,textarea,button,select,[contenteditable=true]'))) return;
      e.preventDefault();
      void setMic(true);
    };
    const keyUp = (e: KeyboardEvent) => { if (e.code === 'Space') release(); };
    window.addEventListener('blur', release);
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', release);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      document.removeEventListener('visibilitychange', hide);
      release();
    };
  }, [holdMode, status]);
  useEffect(() => {
    if (!('mediaSession' in navigator) || status !== 'joined') return;
    const mediaSession = navigator.mediaSession as unknown as MicrophoneMediaSession;

    try {
      mediaSession.setActionHandler('togglemicrophone', holdMode ? null : () => { void setMic(!meetingRef.current?.self.audioEnabled); });
    } catch {
      return;
    }

    return () => {
      try { mediaSession.setActionHandler('togglemicrophone', null); } catch { /* unsupported browser */ }
    };
  }, [status, holdMode]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || status !== 'joined') return;
    const mediaSession = navigator.mediaSession as unknown as MicrophoneMediaSession;
    if (typeof mediaSession?.setMicrophoneActive === 'function') {
      try {
        void Promise.resolve(mediaSession.setMicrophoneActive(!muted)).catch(() => {});
      } catch { /* Headset state reporting is optional. */ }
    }
  }, [status, muted]);

  const remoteMembers = members.filter(member => member.id !== selfId && member.online && member.voiceJoined && (!volumeTarget || member.id === volumeTarget));

  return <div className={`voice-controls ${status === 'joined' ? 'voice-controls-joined' : ''}`} aria-label="음성 대화">
    {remoteTracks.map(({ memberId, track }) => <RemoteParticipantAudio key={`${memberId}:${track.id}`} track={track} setting={audioSettingFor(memberId)} />)}
    {!enabled ? <span className="voice-state voice-disabled"><i />음성 사용 중지</span> : status === 'joined' ? <>
      <span className="voice-state voice-connected"><i />음성 연결됨</span>
      <div className="mode-switch">{[false,true].map(hold => <button type="button" key={String(hold)} aria-pressed={holdMode === hold} onClick={() => { if (hold !== holdMode) { void setMic(false); setHoldMode(hold); } }}>{hold ? '누르고 말하기' : '계속 말하기'}</button>)}</div>
      <button className={`voice-button mic-button ${muted ? '' : 'mic-active'}`} type="button" onClick={() => { if (!holdMode) void setMic(!meetingRef.current?.self.audioEnabled); }}
        onPointerDown={e => { if (holdMode && e.isPrimary && e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); void setMic(true); } }}
        onPointerMove={e => { if (holdMode && desired.current && !e.currentTarget.contains(document.elementFromPoint(e.clientX,e.clientY))) void setMic(false); }}
        onLostPointerCapture={() => { if (holdMode && desired.current) void setMic(false); }}
        onKeyDown={e => { if (holdMode && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); if (!e.repeat) void setMic(true); } }}
        onKeyUp={e => { if (holdMode && [' ', 'Enter'].includes(e.key)) void setMic(false); }}
        onBlur={() => { if (holdMode && desired.current) void setMic(false); }} aria-pressed={!muted}>
        <VoiceIcon name={muted ? 'micOff' : 'mic'} /><span>{holdMode ? (muted ? '눌러서 말하기' : '송신 중') : muted ? '마이크 켜기' : '마이크 끄기'}</span>
      </button>
      <button aria-label="음성 나가기" title="음성 나가기" className="voice-button leave-voice" type="button" onClick={() => leave(true)}>
        <VoiceIcon name="leave" /><span>나가기</span>
      </button>
      <button className="voice-button mixer-button" type="button" onClick={() => setMixerOpen(open => !open)} aria-expanded={mixerOpen}>
        <VoiceIcon name="headset" /><span>개별 음량</span>
      </button>
    </> : <button className="voice-button join-voice" type="button" onClick={() => void join(false)} disabled={!connected || status === 'joining'}>
      <VoiceIcon name="headset" /><span>{status === 'joining' ? (reconnecting ? '재연결 중…' : '연결 중…') : status === 'error' ? '음성 다시 연결' : '음성 참여'}</span>
    </button>}
    {(volumeTarget || (mixerOpen && status === 'joined')) && <section className="voice-mixer" aria-label="사용자별 음량 설정">
      <header><div><strong>개별 음량</strong><small>이 기기에만 적용됩니다.</small></div><button type="button" onClick={() => { closeTarget(); setMixerOpen(false); }} aria-label="개별 음량 설정 닫기">×</button></header>
      {remoteMembers.length ? <div className="voice-mixer-list">{remoteMembers.map(member => {
        const setting = audioSettingFor(member.id);
        const label = currentMemberLabel(members, member.id, '상대방');
        return <div className="voice-mixer-row" key={member.id}>
          <span title={label}>{label}</span>
          <label><span className="sr-only">{label} 음량</span><input type="range" min="0" max="100" step="5" value={Math.round(setting.volume * 100)} onChange={event => changeAudioSetting(member.id, { volume: Number(event.target.value) / 100 })} /><output>{Math.round(setting.volume * 100)}%</output></label>
          <button type="button" className={setting.muted ? 'muted' : ''} onClick={() => changeAudioSetting(member.id, { muted: !setting.muted })} aria-pressed={setting.muted}>{setting.muted ? '소리 켜기' : '음소거'}</button>
        </div>;
      })}</div> : <p>현재 음성에 참여 중인 상대방이 없습니다.</p>}
    </section>}
    {error && <span className="voice-error" role="alert"><strong>음성 연결 오류</strong>{error}</span>}
  </div>;
}
