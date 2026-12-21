'use client';

import { useEffect, useRef, useState } from 'react';
import { activePreset, controls, defaultPatch, linesFor, lines, loadVoice, radioVoice, radioVoices, rate, readPatch, savePatch, synthesizeLine, voiceBuffer, type Line, type Patch, type Preset, type Voice } from '@/audio/robotVoice';
import { asset } from '@/config/basePath';
import { download, fill, Icon, num, Waveform } from './LabTools';
import styles from './VoiceConsole.module.css';

const keys = Object.keys(controls) as (keyof Patch)[];
type Preview = { src: AudioBufferSourceNode; fade: GainNode; start: number };

export default function VoiceLab() {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [index, setIndex] = useState(0);
  const [voice, setVoice] = useState<Voice>('mech');
  const [patch, setPatch] = useState<Patch>(() => defaultPatch('mech', 'abyss'));
  const [preset, setPreset] = useState<Preset>('abyss');
  const [volume, setVolume] = useState(70);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(true);
  const [samples, setSamples] = useState<Float32Array | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const output = useRef<GainNode | null>(null);
  const source = useRef<Preview | null>(null);
  const lastBassRender = useRef(0);
  const cursor = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const request = useRef(0);
  const looping = useRef(false);
  const voiceRef = useRef<Voice>('mech');
  voiceRef.current = voice;
  const timer = useRef<number | undefined>(undefined);
  const lineIds = linesFor(voice);
  const line = lineIds[index];
  const name = voice === 'dragon' ? 'Dragon' : voice === 'hunter' ? 'Hunter' : 'Atlas';

  function stop() {
    request.current++;
    window.clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    if (source.current) {
      source.current.src.stop();
      source.current.fade.disconnect();
      source.current = null;
    }
    if (cursor.current) cursor.current.style.left = '0%';
    setPlaying(false);
  }

  async function render(idLine: Line, p: Patch, play: boolean, live = false) {
    if (!live) stop();
    const id = ++request.current;
    setError('');
    if (!live) setSamples(null);
    try {
      if (play) {
        if (!ctx.current) {
          ctx.current = new AudioContext();
          output.current = ctx.current.createGain();
          output.current.connect(ctx.current.destination);
        }
        output.current!.gain.value = volume / 100;
        setPlaying(true);
        if (ctx.current.state !== 'running') await ctx.current.resume();
      }
      const bank = await loadVoice();
      if (id !== request.current) return;
      // a radio voice is heard as the game plays it: through the handset (renderVoiceTrack does the same)
      const said = synthesizeLine(bank, idLine, p);
      const pcm = radioVoices.has(voiceRef.current) ? radioVoice(said) : said;
      setSamples(pcm);
      if (!play) return;
      const audio = ctx.current!;
      const src = audio.createBufferSource();
      const fade = audio.createGain();
      src.buffer = voiceBuffer(audio, pcm);
      src.connect(fade).connect(output.current!);
      src.loop = looping.current;
      const duration = src.buffer.duration;
      const previous = source.current;
      const now = audio.currentTime;
      let offset = 0;
      if (previous) {
        // Bass changes keep the same syllable and phase. If only the reverb
        // tail remains in a single play, preview the new setting from the start.
        offset = (now - previous.start) % duration;
        const tail = p.hall ? .94 : p.echo ? .462 : 0;
        if (!src.loop && offset >= duration - tail - .1) offset = 0;
        previous.fade.gain.setValueAtTime(1, now);
        previous.fade.gain.linearRampToValueAtTime(0, now + .012);
        previous.src.stop(now + .012);
        fade.gain.setValueAtTime(0, now);
        fade.gain.linearRampToValueAtTime(1, now + .012);
      }
      const start = now - offset;
      source.current = { src, fade, start };
      src.onended = () => {
        src.disconnect();
        fade.disconnect();
        if (source.current?.src !== src) return;
        source.current = null;
        cancelAnimationFrame(frame.current);
        setPlaying(false);
      };
      src.start(now, offset);
      cancelAnimationFrame(frame.current);
      function tick() {
        if (cursor.current) cursor.current.style.left = ((audio.currentTime - start) / duration % 1) * 100 + '%';
        frame.current = requestAnimationFrame(tick);
      }
      tick();
    } catch {
      if (id === request.current) {
        stop();
        setError('Audio unavailable. Press play to retry.');
      }
    }
  }

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('voice');
    const unit = requested === 'dragon' || requested === 'tank' || requested === 'hunter' ? requested : 'mech';
    const mode = activePreset(unit);
    const initial = readPatch(unit, mode);
    voiceRef.current = unit;
    setVoice(unit);
    setPreset(mode);
    setPatch(initial);
    void render(linesFor(unit)[0], initial, false);
    return () => {
      stop();
      void ctx.current?.close();
      ctx.current = null;
    };
  }, []);

  const choose = (i: number) => {
    const next = (i + lineIds.length) % lineIds.length;
    setIndex(next);
    void render(lineIds[next], patch, true);
  };
  const toggle = () => playing ? stop() : choose(index);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      if (!e.repeat) toggle();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  function tune(p: Patch, liveBass = false) {
    setPatch(p);
    setCopyStatus('idle');
    setSaved(savePatch(voice, p, preset));
    window.clearTimeout(timer.current);
    if (liveBass) {
      // Throttle renders during a drag instead of waiting for the drag to end.
      const update = () => {
        lastBassRender.current = performance.now();
        void render(line, p, true, true);
      };
      const wait = lastBassRender.current + 50 - performance.now();
      if (wait > 0) timer.current = window.setTimeout(update, wait);
      else update();
    } else {
      timer.current = window.setTimeout(() => void render(line, p, true), 160);
    }
  }

  function select(unit: Voice, mode = activePreset(unit)) {
    const p = readPatch(unit, mode);
    const nextLines = linesFor(unit);
    const next = nextLines.includes(line) ? index : 0;
    setIndex(next);
    setSaved(savePatch(unit, p, mode));
    setCopyStatus('idle');
    voiceRef.current = unit;
    setVoice(unit);
    setPreset(mode);
    setPatch(p);
    void render(nextLines[next], p, true);
  }

  const settings = name + ' EN / ' + voice + ' / ' + preset + '\n' + keys.map(key =>
    controls[key][0] + ' ' + patch[key] + controls[key][3]).join(', ');

  async function copySettings() {
    try {
      await navigator.clipboard.writeText(settings);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('manual');
    }
  }

  return <main className={styles.lab} lang="en">
    <div className={styles.inner}>
      <div className={styles.bar}>
        <div className={styles.logo} aria-hidden><i/><i/><i/></div>
        <h1>VOICE LAB</h1>
        <span className={styles.brand}>OMNI RIDER</span>
        <label className={styles.volume}><Icon name="volume"/><input type="range" min="0" max="100" aria-label="Monitor volume" value={volume} style={fill(volume)} onChange={e => {
          const n = +e.target.value;
          setVolume(n);
          if (output.current) output.current.gain.value = n / 100;
        }}/>{volume}%</label>
        <button className={styles.export} disabled={!samples} onClick={() => samples && download(samples, 'en-' + voice + '-' + line + '-' + preset, rate)}><Icon name="download"/> <span>Export</span> WAV</button>
      </div>
      <div className={styles.deck}>
        <section className={styles.profile} aria-label="Voice profile">
          <div className={styles.face} data-voice={voice} />
          <div><small>Player + bots</small><h2>{name}</h2><span>English</span></div>
          <div className={styles.vehicles} role="group" aria-label="Vehicle">
            <button aria-pressed={voice === 'mech'} onClick={() => select('mech')}>Mech</button>
            <button aria-pressed={voice === 'tank'} onClick={() => select('tank')}>Heavy tank</button>
            <button aria-pressed={voice === 'hunter'} onClick={() => select('hunter')}>Hunter</button>
            <button aria-pressed={voice === 'dragon'} onClick={() => select('dragon')}>Dragon</button>
          </div>
        </section>
        <section className={styles.monitor}>
          <div className={styles.display}>
            <div className={styles.readout}><span><i/> {playing ? 'PLAYING' : 'STANDBY'}</span><span>EN / {num(index)}</span></div>
            <h2>{lines[line]}</h2>
            <div className={styles.wave}>
              <Waveform samples={samples}/>
              <div ref={cursor} hidden={!playing} />
              {error && <span role="alert">{error}</span>}
            </div>
            <div className={styles.time}><span>0.00 s</span><i/><span>{((samples?.length ?? 0) / rate).toFixed(2)} s</span></div>
          </div>
          <div className={styles.transport}>
            <button onClick={toggle} className={styles.play}><Icon name={playing ? 'stop' : 'play'}/> {playing ? 'Stop' : 'Play'}</button>
            <button aria-label="Previous line" onClick={() => choose(index-1)}><Icon name="prev"/></button>
            <button aria-label="Next line" onClick={() => choose(index+1)}><Icon name="next"/></button>
            <button aria-pressed={loop} onClick={() => {
              looping.current = !loop;
              setLoop(!loop);
              if (source.current) source.current.src.loop = !loop;
              else if (!loop) choose(index);
            }}><Icon name="loop"/> Loop</button>
            <small>40 BAND VOCODER</small>
          </div>
        </section>
        <section className={styles.library}>
          <div className={styles.heading}><Icon name="list"/> Voice lines <small>{lineIds.length}</small></div>
          <div className={styles.scroll} key={name}>
            {lineIds.map((id, i) => <button key={id} aria-pressed={i === index} onClick={() => choose(i)}>
              <span>{num(i)}</span><b>{lines[id]}</b><Icon name="play"/>
            </button>)}
          </div>
        </section>
        <section className={styles.synth}>
          <div className={styles.heading}><Icon name="sliders"/> <span className={styles.tuning}>Voice tuning</span>
            <div className={styles.presets} role="group" aria-label="Voice preset">
              <button aria-pressed={preset === 'standard'} onClick={() => select(voice, 'standard')}>Standard</button>
              <button aria-pressed={preset === 'abyss'} onClick={() => select(voice, 'abyss')}>Abyss</button>
            </div>
            <button onClick={() => tune(defaultPatch(voice, preset))}><Icon name="reset"/> Reset</button>
          </div>
          <div className={styles.controls}>
            {keys.map(key => {
              const [name, min, max, unit] = controls[key];
              return <label key={key}>{name}<output>{patch[key]}{unit}</output>
                <input type="range" min={min} max={max} value={patch[key]} aria-label={name} style={fill(100*(patch[key]-min)/(max-min))}
                  onChange={e => tune({...patch, [key]: +e.target.value}, key === 'bass')}/>
              </label>;
            })}
          </div>
          <div className={styles.notes}>
            <span>{saved ? 'Saved locally' : 'Local storage unavailable'}</span>
            <button onClick={copySettings}><Icon name="copy"/>{copyStatus === 'copied' ? 'Copied' : 'Copy settings'}</button>
            <a href={asset('/radio')}>Police radio</a>
            <a href={asset('/sfx/voices/credits.txt')}>Credits</a>
          </div>
          {copyStatus === 'manual' && <textarea className={styles.manual} readOnly aria-label="Settings to copy"
            autoFocus onFocus={e => e.target.select()} value={settings} />}
        </section>
      </div>
    </div>
  </main>;
}
