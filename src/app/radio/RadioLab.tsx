'use client';

import { useEffect, useRef, useState } from 'react';
import {
  chase, defaults, lines, loadPoliceBank, megaphone, mix, radio, rate, readSettings, storage, units, voices,
  type Call, type Line, type Settings,
} from '@/audio/policeRadio';
import { asset } from '@/config/basePath';
import { download, fill, Icon, num, Waveform } from '../voices/LabTools';
import s from '../voices/VoiceConsole.module.css';
import css from './PoliceRadio.module.css';

const labels = {
  filter: 'Band limiting', drive: 'Overdrive', static: 'Static', squelch: 'Squelch',
  chirp: 'Radio beep', dropout: 'Dropouts', resonance: 'Horn resonance',
  echo: 'Street echo', distance: 'Distance', decay: 'Echo decay',
};
const names = { joe: 'Joe', bryce: 'Bryce', kristin: 'Kristin', kathleen: 'Kathleen' };
type Track = ReturnType<typeof mix>;
const first: Call = { line: 'spotted', voice: 'joe', unit: units[0], gap: 0 };

export default function RadioLab() {
  const [track, setTrack] = useState<Track>();
  const [crew, setCrew] = useState(voices);
  const [index, setIndex] = useState(0);
  const [volume, setVolume] = useState(70);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState(false);
  const [settings, setSettings] = useState(defaults);
  const [saved, setSaved] = useState(true);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const bank = useRef<Promise<Float32Array> | null>(null);
  const output = useRef<GainNode | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const request = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const looping = useRef(false);
  const cue = track?.cues[index];
  const call = cue?.call ?? first;
  const { line, voice, unit } = call;
  const pa = megaphone.includes(line);
  const channel = pa ? 'megaphone' : 'radio';
  const options = pa ? megaphone : radio;
  const chasing = (track?.cues.length ?? 0) > 1;
  const status = !playing ? 'STANDBY' : !chasing ? 'PLAYING' : pa ? 'ON SCENE' : 'IN PURSUIT';

  function stop() {
    request.current++;
    window.clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    if (source.current) {
      source.current.onended = null;
      source.current.stop();
      source.current.disconnect();
      source.current = null;
    }
    setPlaying(false);
  }

  async function render(calls: Call[], patch: Settings, play = true, resumeAt = 0) {
    stop();
    const id = request.current;
    setError(false);
    try {
      if (play) {
        if (!ctx.current) {
          ctx.current = new AudioContext();
          output.current = ctx.current.createGain();
          output.current.connect(ctx.current.destination);
          output.current.gain.value = volume / 100;
        }
        setPlaying(true);
        if (ctx.current.state !== 'running') await ctx.current.resume();
      }
      const speech = await (bank.current ??= loadPoliceBank());
      if (id !== request.current) return;
      const next = mix(speech, calls, patch);
      if (calls.length > 1) {
        setCrew(units.map(unit => calls.find(c => c.unit === unit)!.voice));
      }
      setTrack(next);
      setIndex(resumeAt);
      if (!play) return;
      const audio = ctx.current!;
      const src = audio.createBufferSource();
      src.buffer = audio.createBuffer(1, next.pcm.length, rate);
      src.buffer.getChannelData(0).set(next.pcm);
      src.connect(output.current!);
      source.current = src;
      const offset = next.cues[resumeAt].start / rate;
      const start = audio.currentTime - offset;
      let current = resumeAt;
      function tick() {
        const pos = (audio.currentTime - start) * rate;
        while (current + 1 < next.cues.length && pos >= next.cues[current + 1].start) {
          setIndex(++current);
        }
        const active = next.cues[current];
        if (cursor.current) cursor.current.style.left = Math.min(1, (pos - active.start) / active.samples.length) * 100 + '%';
        frame.current = requestAnimationFrame(tick);
      }
      src.onended = () => {
        if (id !== request.current) return;
        if (looping.current) void render(calls.length > 1 ? chase() : calls, patch);
        else stop();
      };
      src.start(0, offset);
      tick();
    } catch {
      if (id !== request.current) return;
      bank.current = null;
      stop();
      setError(true);
    }
  }

  useEffect(() => {
    let initial = defaults;
    try { initial = readSettings(); } catch { setSaved(false); }
    setSettings(initial);
    void render([first], initial, false);
    return () => {
      stop();
      void ctx.current?.close();
      ctx.current = null;
    };
  }, []);

  useEffect(() => {
    const box = list.current;
    const button = box?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (!box || !button) return;
    const y = button.offsetTop;
    if (y < box.scrollTop || y + button.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = y - box.clientHeight / 2 + button.offsetHeight / 2;
    }
  }, [line]);

  function single(id: Line, speaker = voice) {
    void render([{ line: id, voice: speaker, unit: units[crew.indexOf(speaker)], gap: 0 }], settings);
  }
  function step(delta: number) {
    single(options[(options.indexOf(line) + delta + options.length) % options.length]);
  }
  function startChase() {
    if (playing && chasing) stop();
    else void render(chase(), settings);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.code !== 'Space' || e.target instanceof HTMLButtonElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      if (e.repeat) return;
      if (playing) stop();
      else if (chasing) startChase();
      else single(line);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  function tune(next: Settings) {
    setSettings(next);
    setCopy('idle');
    try { localStorage.setItem(storage, JSON.stringify(next)); setSaved(true); }
    catch { setSaved(false); }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (playing && chasing && track) void render(track.cues.map(c => c.call), next, true, index);
      else void render([{ ...call, gap: 0 }], next);
    }, 140);
  }

  const text = JSON.stringify(settings, null, 2);
  async function copySettings() {
    try { await navigator.clipboard.writeText(text); setCopy('copied'); }
    catch { setCopy('manual'); }
  }

  return <main className={s.lab} lang="en">
    <div className={s.inner}>
      <div className={s.bar + ' ' + css.bar}>
        <div className={s.logo} aria-hidden><i/><i/><i/></div>
        <h1>RADIO LAB</h1>
        <span className={s.brand}>OMNI RIDER</span>
        <label className={s.volume}><Icon name="volume"/><input type="range" min="0" max="100" aria-label="Monitor volume"
          value={volume} style={fill(volume)} onChange={e => {
            const n = +e.target.value;
            setVolume(n);
            if (output.current) output.current.gain.value = n / 100;
          }}/>{volume}%</label>
        <button className={s.export} disabled={!track} title={chasing ? 'Export full chase' : 'Export line'}
          onClick={() => track && download(track.pcm, chasing ? 'police-chase' : 'police-' + voice + '-' + line, rate)}>
          <Icon name="download"/><span>Export {chasing ? 'chase' : ''}</span> WAV
        </button>
      </div>
      <div className={s.deck}>
        <section className={s.profile} aria-label="Police patrol">
          <div className={css.car}/>
          <div className={css.officer}><small>Police patrol</small><h2>Unit {unit}</h2>
            <span>{names[voice]} · {voice === 'joe' || voice === 'bryce' ? 'Male' : 'Female'}</span>
          </div>
          <div className={css.crew} role="group" aria-label="Voice">
            {voices.map(v => <button key={v} aria-pressed={v === voice} onClick={() => single(line, v)}>{names[v]}</button>)}
          </div>
        </section>
        <section className={s.monitor} aria-label="Monitor">
          <div className={s.display}>
            <div className={s.readout}>
              <span><i/> {status}</span>
              <span>{pa ? 'MEGAPHONE' : 'POLICE RADIO'} / {num(options.indexOf(line))}</span>
            </div>
            <h2 className={css.caption} aria-live="polite">{lines[line]}</h2>
            <div className={s.wave}>
              <Waveform samples={error ? null : cue?.samples ?? null}/>
              <div ref={cursor} hidden={!playing}/>
              {error && <span role="alert">Audio unavailable. Press play to retry.</span>}
            </div>
            <div className={s.time}><span>0.00 s</span><i/><span>{((cue?.samples.length ?? 0) / rate).toFixed(2)} s</span></div>
          </div>
          <div className={s.transport + ' ' + css.transport}>
            <button onClick={startChase} className={s.play}><Icon name={playing && chasing ? 'stop' : 'play'}/>
              {playing && chasing ? 'Stop chase' : 'Play chase'}</button>
            <button onClick={() => playing && !chasing ? stop() : single(line)}>
              <Icon name={playing && !chasing ? 'stop' : 'play'}/>{playing && !chasing ? 'Stop' : 'Line'}</button>
            <button aria-label="Previous line" onClick={() => step(-1)}><Icon name="prev"/></button>
            <button aria-label="Next line" onClick={() => step(1)}><Icon name="next"/></button>
            <button aria-pressed={loop} onClick={() => {
              looping.current = !loop;
              setLoop(!loop);
              if (!playing && !loop) {
                if (chasing) startChase();
                else single(line);
              }
            }}><Icon name="loop"/>Loop</button>
            <small>{chasing ? num(index) + ' / ' + track!.cues.length : '4 UNITS'}</small>
          </div>
        </section>
        <section className={s.library} aria-label="Voice lines">
          <div className={s.heading}><Icon name="list"/>
            <div className={s.presets} role="group" aria-label="Channel">
              <button aria-pressed={!pa} onClick={() => single(radio[0])}>Radio</button>
              <button aria-pressed={pa} onClick={() => single(megaphone[0])}>Megaphone</button>
            </div>
            <small>{options.length}</small>
          </div>
          <div ref={list} className={s.scroll + ' ' + css.list}>
            {options.map((id, i) => <button key={id} aria-pressed={line === id} onClick={() => single(id)}>
              <span>{num(i)}</span><b>{lines[id]}</b><Icon name="play"/>
            </button>)}
          </div>
        </section>
        <section className={s.synth}>
          <div className={s.heading}><Icon name="sliders"/>{pa ? 'Megaphone' : 'Radio'} effects
            <button onClick={() => tune({ ...settings, [channel]: defaults[channel] })}><Icon name="reset"/>Reset</button>
          </div>
          <div className={s.controls}>
            {Object.entries(settings[channel]).map(([key, n]) => {
              const label = labels[key as keyof typeof labels];
              return <label key={key}>{label}<output>{n}%</output>
                <input type="range" min="0" max="100" value={n} aria-label={label} style={fill(n)}
                  onChange={e => tune({ ...settings, [channel]: { ...settings[channel], [key]: +e.target.value } })}/>
              </label>;
            })}
          </div>
          <div className={s.notes}>
            <span>{saved ? 'Saved locally' : 'Local storage unavailable'}</span>
            <button onClick={copySettings}><Icon name="copy"/>{copy === 'copied' ? 'Copied' : 'Copy settings'}</button>
            <a href={asset('/voices')}>Voice Lab</a>
            <a href={asset('/sfx/voices/credits.txt')}>Credits</a>
          </div>
          {copy === 'manual' && <textarea className={s.manual} readOnly aria-label="Settings to copy"
            autoFocus onFocus={e => e.target.select()} value={text}/>}
        </section>
      </div>
    </div>
  </main>;
}
