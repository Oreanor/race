"""Build compact vocoder envelopes. No speech engine is needed at runtime.
Python 3.12, numpy, espeakng-loader 0.2.4.
"""
import ctypes as c
import json
import struct
import wave
from pathlib import Path

import espeakng_loader
import numpy as np

root = Path(__file__).resolve().parents[1]
lines = json.loads((root / 'src/audio/robotLines.json').read_text(encoding='utf-8'))
lines.update(json.loads((root / 'src/audio/dragonLines.json').read_text(encoding='utf-8')))
out = root / 'public/sfx/voices'
out.mkdir(exist_ok=True)
engine = espeakng_loader.load_library()
rate = engine.espeak_Initialize(2, 0, espeakng_loader.get_data_path().encode(), 0)
chunks = []


@c.CFUNCTYPE(c.c_int, c.POINTER(c.c_short), c.c_int, c.c_void_p)
def collect(samples, size, _):
    if samples and size:
        chunks.append(np.ctypeslib.as_array(samples, shape=(size,)).copy())
    return 0


engine.espeak_SetSynthCallback(collect)


def speech(key, text):
    # Non-rhotic "order" and the dragon's older English lines.
    voice = b'en-gb-x-rp' if key in {'order', 'die', 'kneel', 'doom', 'begone', 'dust'} else b'en-us'
    if engine.espeak_SetVoiceByName(voice):
        raise ValueError(f'Missing voice {voice}')
    engine.espeak_SetParameter(1, 128 if key == 'return' else 150, 0)  # words per minute
    engine.espeak_SetParameter(4, 10, 0)   # narrow pitch range
    chunks.clear()
    data = text.encode('utf-8')
    if engine.espeak_Synth(data, c.c_size_t(len(data)+1), 0, 1, 0, 1, None, None):
        raise ValueError(text)
    return np.concatenate(chunks), rate


def analyze(samples, hz):
    # 32 ms Hann windows, one spectrum every 8 ms. Triangular bands widen
    # toward the sibilants. Discard pitch and phase, keep articulation.
    x = samples.astype(float)
    x /= np.max(np.abs(x))
    start, end = np.flatnonzero(np.abs(x) > .006)[[0, -1]]
    hop = round(.008 * hz)
    x = np.pad(x[start:end+1], 5 * hop)
    frames = np.lib.stride_tricks.sliding_window_view(x, 4*hop)[::hop]
    power = np.abs(np.fft.rfft(frames * np.hanning(4*hop)))**2
    freq = np.fft.rfftfreq(4*hop, 1/hz)
    scale = np.log1p(freq/1500) / np.log(1 + 9000/1500) * 41
    weights = np.maximum(0, 1 - np.abs(scale[:, None] - np.arange(1, 41)))
    amplitude = np.sqrt(power @ weights)
    # Square-root companding keeps quiet consonants above quantization noise.
    return np.rint(255 * np.sqrt(amplitude / amplitude.max())).astype('uint8').tobytes()


def dragon_growl():
    # Keep four seconds of the low register after the attack of the landing roar.
    with wave.open(str(root / 'art/sfx/dragon-roar.wav'), 'rb') as roar:
        hz = roar.getframerate()
        assert roar.getsampwidth() == 2
        roar.setpos(round(1.13 * hz))
        samples = np.frombuffer(roar.readframes(4 * hz), dtype='<i2').reshape(-1, roar.getnchannels()).mean(axis=1)
    freq = np.fft.rfftfreq(len(samples), 1 / hz)
    spectrum = np.fft.rfft(samples)
    spectrum *= np.clip((freq - 20) / 15, 0, 1) * np.clip((1350 - freq) / 500, 0, 1)
    # 3 kHz signed PCM, interpolated back to 24 kHz with the speech.
    low = np.fft.irfft(spectrum, n=4 * 3000)
    return np.rint(127 * low / np.max(np.abs(low))).astype('int8').tobytes()


with (out / 'en.bin').open('wb') as bank:
    for key, text in lines.items():
        clip = analyze(*speech(key, text))
        if key == 'return':
            # Hold the vowel in "back" for another 120 ms. Preserve both consonants.
            frames = np.frombuffer(clip, dtype='uint8').reshape(-1, 40)
            vowel = frames[68:98]
            stretched = np.stack([np.interp(np.linspace(0, 29, 45), np.arange(30), band)
                                  for band in vowel.T], axis=1)
            clip = np.vstack((frames[:68], stretched, frames[98:])).round().astype('uint8').tobytes()
        print(key, len(clip)/5000)
        bank.write(struct.pack('<I', len(clip)))
        bank.write(clip)
    bank.write(dragon_growl())
