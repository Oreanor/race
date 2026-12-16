/// <reference lib="webworker" />
import { loadVoice, renderVoiceTrack, type Patch, type Voice } from './robotVoice.ts';

export type VoiceRender = ReturnType<typeof renderVoiceTrack>;
const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async ({ data }: MessageEvent<{ voice: Voice; patch: Patch }>) => {
  try {
    const track = renderVoiceTrack(await loadVoice(), data.voice, data.patch);
    scope.postMessage(track, [track.samples.buffer]);
  } catch {
    scope.postMessage(null);
  }
};
