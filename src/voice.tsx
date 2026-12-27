import { useCallback, useEffect, useRef, useState } from 'react';
import RealtimeKitClient from '@cloudflare/realtimekit';
import { API_URL, tokenFor } from './connection';

type Meeting = Awaited<ReturnType<typeof RealtimeKitClient.init>>;
type RemoteTrack = { memberId: string; track: MediaStreamTrack };
type MicrophoneMediaSession = Omit<MediaSession, 'setActionHandler'> & {
  setActionHandler(action: 'togglemicrophone', handler: (() => void) | null): void;
};

function RemoteParticipantAudio({ track, onBlocked }: { track: MediaStreamTrack; onBlocked: (audio: HTMLAudioElement, blocked: boolean) => void }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    let current = true;
    const play = () => {
      void audio.play().catch(error => {
        if (current && error.name === 'NotAllowedError') {
          onBlocked(audio, true);
        }
      });
    };
    const clearBlocked = () => {
      onBlocked(audio, false);
    };
    audio.addEventListener('playing', clearBlocked);
    track.addEventListener('unmute', play);
    audio.srcObject = new MediaStream([track]);
    play();
    return () => {
      current = false;
      audio.removeEventListener('playing', clearBlocked);
      track.removeEventListener('unmute', play);
      clearBlocked();
      audio.pause();
      audio.srcObject = null;
    };
  }, [track, onBlocked]);
  return <audio ref={ref} className="remote-participant-audio" playsInline />;
}

export function VoiceIcon({ name }: { name: 'mic' | 'speaking' | 'micOff' | 'leave' | 'headset' }) {
  const paths = {
    speaking: <><rect x="4" y="3" width="6" height="11" rx="3" /><path d="M1 11a6 6 0 0 0 12 0M7 17v4M4 21h6M16 7q3 4 0 8M20 4q5 7 0 14" /></>,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" /></>,
    micOff: <><path d="m4 4 16 16M9.2 5.2A3 3 0 0 1 15 6v5c0 .5-.1 1-.3 1.4M6 11a6 6 0 0 0 10.5 4M12 18v3M9 21h6" /></>,
    leave: <><path d="M10 5H5v14h5M15 8l4 4-4 4M19 12H9" /></>,
    headset: <><path d="M4 13v-2a8 8 0 0 1 16 0v2M4 13h3v6H5a1 1 0 0 1-1-1v-5ZM20 13h-3v6h2a1 1 0 0 0 1-1v-5Z" /></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

export function VoiceControls({ room, connected, enabled, selfId, send, onSpeakingChange }: {
  room: string; connected: boolean; enabled: boolean; selfId: string | null;
  send: (message: unknown) => boolean; onSpeakingChange: (ids: Set<string>) => void;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [status, setStatus] = useState<'idle' | 'joining' | 'joined' | 'error'>('idle');
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState('');
  const [reconnecting, setReconnecting] = useState(false);
  const [remoteTracks, setRemoteTracks] = useState<RemoteTrack[]>([]);
  const blockedAudio = useRef(new Set<HTMLAudioElement>());
  const [needsPlayback, setNeedsPlayback] = useState(false);
  const onBlocked = useCallback((audio: HTMLAudioElement, blocked: boolean) => {
    if (blocked) blockedAudio.current.add(audio);
    else blockedAudio.current.delete(audio);
    setNeedsPlayback(blockedAudio.current.size > 0);
  }, []);
  const meetingRef = useRef<Meeting | null>(null);

  const audioContextRef = useRef<AudioContext | null>(null);
  const remoteAudioContextRef = useRef<AudioContext | null>(null);
  const resumeVoice = useRef(false);
  const recoveryAttempts = useRef(0);
  const operation = useRef<AbortController | null>(null);
  const serial = useRef(Promise.resolve());
  const remoteSpeakers = useRef(new Set<string>());
  const localSpeaking = useRef(false);


  useEffect(() => {
    if (!meeting) { setRemoteTracks([]); return; }
    const participants = meeting.participants.joined;
    const sync = () => {
      const tracks = participants.toArray()
        .filter(p => p.id !== meeting.self.id && p.audioTrack && p.audioTrack.readyState !== 'ended')
        .map(p => ({ memberId: p.id, track: p.audioTrack! }));
      setRemoteTracks(previous => previous.length === tracks.length &&
        tracks.every((item, i) => previous[i].memberId === item.memberId && previous[i].track === item.track)
        ? previous : tracks);
    };
    const events = ['audioUpdate', 'participantsUpdate', 'participantJoined', 'participantLeft', 'participantsCleared'] as const;
    for (const event of events) participants.on(event, sync);
    sync();
    return () => {
      for (const event of events) participants.off(event, sync);
      setRemoteTracks([]);
    };
  }, [meeting, selfId]);

  const updateSpeaking = () => {
    const ids = new Set(remoteSpeakers.current);
    if (localSpeaking.current && selfId) ids.add(selfId);
    onSpeakingChange(ids);
  };

  const disconnect = () => {
    operation.current?.abort();
    operation.current = null;
    setReconnecting(false);
    setError('');
    remoteSpeakers.current.clear();
    localSpeaking.current = false;
    onSpeakingChange(new Set());
    send({ type: 'voice', joined: false, muted: true, reconnecting: false });
    const current = meetingRef.current;
    meetingRef.current = null;
    setMeeting(null);
    setMuted(true);
    setStatus('idle');
    if (current) serial.current = serial.current.then(() => current.leave()).catch(() => {});
  };

  const leave = () => {
    resumeVoice.current = false;
    recoveryAttempts.current = 0;
    disconnect();
  };

  useEffect(() => {
    if (!enabled) leave();
    else if (!connected) disconnect();
    else if (resumeVoice.current && !meetingRef.current) join(true);
  }, [connected, enabled, room]);

  useEffect(() => () => {
    operation.current?.abort();
    resumeVoice.current = false;
    const current = meetingRef.current;
    meetingRef.current = null;
    if (current) void current.leave().catch(() => {});
  }, [room]);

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

  const join = (automatic = false) => {
    if (!connected || !enabled || operation.current || meetingRef.current) return;
    if (!automatic) recoveryAttempts.current = 0;
    const controller = new AbortController();
    const { signal } = controller;
    operation.current = controller;
    setReconnecting(automatic);
    setStatus('joining');
    setError('');
    if (automatic) send({ type: 'voice', joined: false, muted: true, reconnecting: true });

    // Wait for previous SDK operations, including a cancelled join, to finish leaving.
    serial.current = serial.current.then(async () => {
      while (!signal.aborted && recoveryAttempts.current < 3) {
        if (automatic || recoveryAttempts.current > 0) {
          const delay = 400 * 2 ** recoveryAttempts.current + Math.random() * 1600;
          await new Promise<void>(resolve => {
            const done = () => {
              clearTimeout(timer);
              signal.removeEventListener('abort', done);
              resolve();
            };
            const timer = window.setTimeout(done, delay);
            signal.addEventListener('abort', done, { once: true });
          });
          if (signal.aborted) return;
        }
        let client: Meeting | null = null;
        const controllerForToken = new AbortController();
        const timeout = window.setTimeout(() => controllerForToken.abort(), 15000);
        const cancel = () => controllerForToken.abort();
        signal.addEventListener('abort', cancel, { once: true });
        try {
          const response = await fetch(`${API_URL}/api/rooms/${room}/voice`, {
            method: 'POST', headers: { 'X-Room-Token': tokenFor(room) }, signal: controllerForToken.signal,
          });
          const data = await response.json() as { authToken?: string; error?: string };
          if (signal.aborted) return;
          if (!response.ok || !data.authToken) throw new Error(data.error || '음성 참여 실패');
          client = await RealtimeKitClient.init({ authToken: data.authToken,
            defaults: { audio: false, video: false, autoSwitchAudioDevice: true } });
          if (signal.aborted) return;
          await client.join();
          if (signal.aborted) return;
          await client.self.disableAudio();
          if (signal.aborted) return;
          meetingRef.current = client;
          resumeVoice.current = true;
          recoveryAttempts.current = 0;
          setMeeting(client);
          setMuted(true);
          setStatus('joined');
          send({ type: 'voice', joined: true, muted: true, reconnecting: false });
          return;
        } catch (cause) {
          if (signal.aborted) return;
          if (++recoveryAttempts.current === 3) {
            resumeVoice.current = false;
            setStatus('error');
            setError(cause instanceof Error ? cause.message : '3회 연결 실패');
            send({ type: 'voice', joined: false, muted: true, reconnecting: false });
          }
        } finally {
          clearTimeout(timeout);
          signal.removeEventListener('abort', cancel);
          if (client && meetingRef.current !== client) await client.leave().catch(() => {});
        }
      }
    }).finally(() => {
      if (operation.current === controller) {
        operation.current = null;
        setReconnecting(false);
      }
    });
  };

  useEffect(() => {
    if (!meeting) return;
    const recover = () => {
      if (meetingRef.current !== meeting || !resumeVoice.current || !connected || !enabled) return;
      disconnect();
      join(true);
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
    const reportMic = (value: boolean) => {
      try {
        void Promise.resolve(mediaSession?.setMicrophoneActive?.(value)).catch(() => {});
      } catch { /* Optional headset integration. */ }
    };
    reportMic(nextMicActive);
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
      reportMic(client.self.audioEnabled);
      setError('');
    } catch {
      if (client !== meetingRef.current) return;
      reportMic(!nextMicActive);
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


  return <div className={`voice-controls ${status === 'joined' ? 'voice-controls-joined' : ''}`} aria-label="음성 대화">
    {remoteTracks.map(({ memberId, track }) => <RemoteParticipantAudio key={`${memberId}:${track.id}`} track={track} onBlocked={onBlocked} />)}
    {!enabled ? <span className="voice-state voice-disabled"><i />음성 사용 중지</span> : status === 'joined' ? <>
      <div className="mode-switch">{[false,true].map(hold => <button type="button" key={String(hold)} aria-label={hold ? 'Hold · 누르고 말하기' : 'Always · 계속 말하기'} title={hold ? '누르고 말하기' : '계속 말하기'} aria-pressed={holdMode === hold} onClick={() => { if (hold !== holdMode) { void setMic(false); setHoldMode(hold); } }}>{hold ? 'Hold' : 'Always'}</button>)}</div>
      <button className={`voice-button mic-button ${muted ? '' : 'mic-active'}`} type="button" onClick={() => { if (!holdMode) void setMic(!meetingRef.current?.self.audioEnabled); }}
        onPointerDown={e => { if (holdMode && e.isPrimary && e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); void setMic(true); } }}
        onPointerMove={e => { if (holdMode && desired.current && !e.currentTarget.contains(document.elementFromPoint(e.clientX,e.clientY))) void setMic(false); }}
        onLostPointerCapture={() => { if (holdMode && desired.current) void setMic(false); }}
        onKeyDown={e => { if (holdMode && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); if (!e.repeat) void setMic(true); } }}
        onKeyUp={e => { if (holdMode && [' ', 'Enter'].includes(e.key)) void setMic(false); }}
        onBlur={() => { if (holdMode && desired.current) void setMic(false); }} aria-label={holdMode ? "누르고 말하기" : muted ? "마이크 켜기" : "마이크 끄기"} aria-pressed={!muted}>
        <VoiceIcon name={muted ? 'micOff' : 'mic'} /><span>{holdMode ? (muted ? '꾹 눌러 말하기' : '송신 중') : muted ? '켜기' : '끄기'}</span>
      </button>
      <button aria-label="음성 나가기" title="음성 나가기" className="voice-button leave-voice" type="button" onClick={() => leave()}>
        <VoiceIcon name="leave" /><span>나가기</span>
      </button>
    </> : <button className="voice-button join-voice" type="button" onClick={() => void join(false)} disabled={!connected || status === 'joining'}>
      <VoiceIcon name="headset" /><span>{status === 'joining' ? (reconnecting ? '재연결 중…' : '연결 중…') : status === 'error' ? '음성 다시 연결' : '음성 참여'}</span>
    </button>}
    {needsPlayback && meeting && <button type="button" className="voice-button" onClick={() => {
      for (const audio of blockedAudio.current) void audio.play().catch(() => {});
    }}>상대방 소리 켜기</button>}
    {reconnecting && <button type="button" className="voice-button" onClick={leave}>재연결 취소</button>}
    {error && <span className="voice-error" role="alert"><strong>음성 연결 오류</strong>{error}</span>}
  </div>;
}
