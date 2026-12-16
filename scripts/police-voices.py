"""Rebuild the English police speech sprite. Effects run in the browser.

Python 3.12 with numpy, piper-tts 1.9.1 and lameenc 1.9.0.
Pass the folder containing en_US-<voice>-medium.onnx and .onnx.json from
https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US
"""
import json
import sys
from pathlib import Path

import lameenc
import numpy as np
from piper_tts import PiperVoice, SynthesisConfig

root = Path(__file__).resolve().parents[1]
src = root / 'src/audio'
groups = json.loads((src / 'policeLines.json').read_text(encoding='utf-8'))
rate = 22050
silence = np.zeros(round(rate * .10))
parts = []
index = {}
offset = 0

for name, pace in [('joe', .89), ('bryce', .86), ('kristin', .87), ('kathleen', .92)]:
    voice = PiperVoice.load(Path(sys.argv[1]) / f'en_US-{name}-medium.onnx')
    assert voice.config.sample_rate == rate
    index[name] = {}
    for channel, lines in groups.items():
        pa = channel == 'megaphone'
        config = SynthesisConfig(length_scale=pace + (.10 if pa else 0),
                                 noise_scale=.52, noise_w_scale=.38)
        for key, text in lines.items():
            phrases = []
            for chunk in voice.synthesize(text, config):
                samples = chunk.audio_float_array
                first, last = np.flatnonzero(abs(samples) > .005)[[0, -1]]
                if phrases:
                    phrases.append(np.zeros(round(rate * (.19 if pa else .09))))
                phrases.append(samples[max(first - 350, 0):last + 600])
            clip = np.concatenate(phrases)
            print(name, key, round(len(clip) / rate, 2), flush=True)
            # One quiet margin on either side also accommodates MP3 encoder delay.
            parts.extend([silence, clip, silence])
            length = len(clip) + 2 * len(silence)
            index[name][key] = [offset, offset + length]
            offset += length

encoder = lameenc.Encoder()
encoder.set_bit_rate(64)
encoder.set_in_sample_rate(rate)
encoder.set_channels(1)
encoder.set_quality(2)
pcm = np.round(np.concatenate(parts) * 29500).astype('<i2')
mp3 = encoder.encode(pcm.tobytes()) + encoder.flush()
(root / 'public/sfx/voices/police.mp3').write_bytes(mp3)
(src / 'policeClips.json').write_text(json.dumps(index, indent=2) + '\n')
