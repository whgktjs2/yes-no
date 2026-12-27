import { test, expect } from '@playwright/test';

test('voice recovery respects membership, mute, cancellation and retry limits', async ({ page }) => {
  let tokens = 0;
  let fail = false;
  await page.route('**/api/rooms/1234/voice', route => {
    tokens++;
    return route.fulfill({ status: fail ? 503 : 200, json: fail ? {} : { authToken: 'mock' } });
  });
  await page.route('**/src/voice.tsx*', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/import .*? from "[^"]*realtimekit[^"]*";/, `
      const RealtimeKitClient = { init: async () => {
        const events = new EventTarget();
        const emitter = { on: events.addEventListener.bind(events), off: events.removeEventListener.bind(events) };
        window.dropVoice = () => events.dispatchEvent(Object.assign(new Event('socketConnectionUpdate'), {state:'failed'}));
        const joinedEvents = new EventTarget();
        const peers = [];
        window.publishRemote = () => {
          const context = new AudioContext();
          const track = context.createMediaStreamDestination().stream.getAudioTracks()[0];
          peers.push({id:'remote',audioTrack:track});
          joinedEvents.dispatchEvent(new Event('audioUpdate'));
        };
        return {meta: emitter, participants: {active:{toArray:()=>[]}, joined:{on:joinedEvents.addEventListener.bind(joinedEvents),off:joinedEvents.removeEventListener.bind(joinedEvents),toArray:()=>peers}},
          self: {...emitter, audioEnabled:false, enableAudio(){this.audioEnabled=true; events.dispatchEvent(Object.assign(new Event('audioUpdate'),{audioEnabled:true}))}, disableAudio(){this.audioEnabled=false}},
          async join(){}, async leave(){} };
      }};
    `);
    await route.fulfill({ response, body });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const load = (url: string) => import(/* @vite-ignore */ url);
    const React = (await load('/node_modules/.vite/deps/react.js')).default;
    const { createRoot } = (await load('/node_modules/.vite/deps/react-dom_client.js')).default;
    const { VoiceControls } = await load('/src/voice.tsx');
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    Object.assign(window, { renderCall: (connected: boolean, enabled: boolean) =>
      root.render(React.createElement(VoiceControls, { room:'1234', connected, enabled,
        selfId:'me', members:[], send:()=>true, onSpeakingChange:()=>{} })) });
  });
  const render = (online = true, enabled = true) => page.evaluate(([a,b]) => (window as any).renderCall(a,b), [online,enabled]);
  const drop = () => page.evaluate(() => (window as any).dropVoice());
  const mic = page.locator('.mic-button');
  const join = page.locator('.join-voice');
  await render();
  await join.click();
  await mic.waitFor();
  await page.evaluate(() => {
    let first = true;
    HTMLMediaElement.prototype.play = async function () {
      if (first) { first = false; throw new DOMException('Blocked', 'NotAllowedError'); }
      this.dispatchEvent(new Event('playing'));
    };
    (window as any).publishRemote();
  });
  const playback = page.getByRole('button', { name: '상대방 소리 켜기' });
  await playback.click();
  await expect(playback).toHaveCount(0);
  await expect(mic).toHaveAttribute('aria-pressed','false');
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed','true');
  await render(false);
  await expect(join).toBeDisabled();
  await render();
  await expect(mic).toHaveAttribute('aria-pressed','false');
  expect(tokens).toBe(2);
  await drop();
  await page.getByText('재연결 취소').click();
  await render(false);
  await expect(join).toBeDisabled();
  await render();
  await expect(join).toBeEnabled();
  await join.click();
  await mic.waitFor();
  await drop();
  await render(true,false);
  await expect(page.locator('.voice-disabled')).toBeVisible();
  await render();
  await expect(join).toBeEnabled();
  await join.click();
  await mic.waitFor();
  fail = true;
  await drop();
  await expect(join).toHaveText('음성 다시 연결');
  expect(tokens).toBe(7);
  fail = false;
  await join.click();
  await mic.waitFor();
  await page.locator('.leave-voice').click();
  await expect(join).toBeEnabled();
  await render(false);
  await expect(join).toBeDisabled();
  await render();
  await expect(join).toBeEnabled();
  expect(tokens).toBe(8);
});
