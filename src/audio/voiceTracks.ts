import { asset } from '../config/basePath.ts';
import clips from './voiceClips.json' with { type: 'json' };
import { activePreset, defaultPatch, readPatch, voiceBuffer, type Line, type Patch, type Voice } from './robotVoice.ts';
import type { VoiceRender } from './voice.worker.ts';

type Track = { buffer: AudioBuffer; cuts: Partial<Record<Line, number[]>> };

/** Reuse the decoded MP3, including in-flight loads. Only a change in Voice Lab needs a new track. */
export class VoiceTracks {
  private tracks = new Map<Voice, { tuning: string; track: Promise<Track> }>();
  private workers = new Set<Worker>();

  get(ctx: AudioContext, voice: Voice) {
    const preset = activePreset(voice);
    const patch = readPatch(voice, preset);
    const tuning = JSON.stringify(patch);
    const cached = this.tracks.get(voice);
    if (cached?.tuning === tuning) return cached.track;

    const name = preset === 'abyss' ? voice : voice === 'dragon' ? 'dragon-standard' : 'atlas-standard';
    const recording = async (): Promise<Track> => {
      const response = await fetch(asset(`/sfx/voices/${name}.mp3`));
      if (!response.ok) throw Error('Missing voice recording');
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      return { buffer, cuts: clips[name] };
    };
    // the Standard recording is the walker's: the Hunter has its own words and its radio, so its Standard is rendered
    const ownRecording = preset === 'abyss' || voice !== 'hunter';
    const track = ownRecording && tuning === JSON.stringify(defaultPatch(voice, preset))
      ? recording()
      : this.custom(ctx, voice, patch).catch(recording);
    this.tracks.set(voice, { tuning, track });
    void track.catch(() => {
      if (this.tracks.get(voice)?.track === track) this.tracks.delete(voice);
    });
    return track;
  }

  /** Saved custom mixes have no MP3. Render once off the game thread, then retire the worker. */
  private async custom(ctx: AudioContext, voice: Voice, patch: Patch): Promise<Track> {
    const worker = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' });
    this.workers.add(worker);
    try {
      const { samples, cuts } = await new Promise<VoiceRender>((resolve, reject) => {
        worker.onmessage = ({ data }) => data ? resolve(data) : reject(Error('Voice unavailable'));
        worker.onerror = worker.onmessageerror = reject;
        worker.postMessage({ voice, patch });
      });
      return { buffer: voiceBuffer(ctx, samples), cuts };
    } finally {
      worker.terminate();
      this.workers.delete(worker);
    }
  }

  dispose() {
    for (const worker of this.workers) worker.terminate();
    this.workers.clear();
    this.tracks.clear();
  }
}
