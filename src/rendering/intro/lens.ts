import type { PerspectiveCamera, Vector2, Vector3, Vector4 } from 'three';
import { atPose, SIGNAL_LOSS, SNAP, SPIDER_CUT, STILL, type Frame } from './timeline.ts';
import { ease, randomSequence } from './geometry.ts';

/** Project a direction, independent of the camera's translation. The
 * viewfinder has a softer coating and loses the glare before the whip. */
export function sunAt(f: Frame, camera: PerspectiveCamera, sun: Vector3, out: Vector4) {
  // The aerial view looks down. Only the edge of the light spills over
  // the top of the frame. A zero radius denotes an offscreen source.
  if (f.shot === 'street') return out.set(.21 - .055 * f.u, 1.03, 0, .84 - .32 * f.u);
  const strength = f.shot === 'park' ? .48 * (1 - ease(f.t, 6.02, 6.53)) : 0;
  if (!strength) return out.set(0, 0, 0, 0);
  out.set(sun.x, sun.y, sun.z, 0).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  if (out.w <= 0) return out.set(0, 0, 0, 0);
  const x = .5 + .5 * out.x / out.w, y = .5 + .5 * out.y / out.w;
  const radius = .0125 * camera.projectionMatrix.elements[5] * sun.length() / out.w;
  return out.set(x, y, radius, strength * ease(Math.min(x, y, 1 - x, 1 - y), 0, radius));
}

/** Far edge of the sharp field in metres and the blur radius at infinity
 * in a 1080p frame. Leave room for the whole subject, including the wings. */
export function focusAt(f: Frame, camera: PerspectiveCamera, distance: number, out: Vector2) {
  let sharp = distance + 14, radius = 3.8;
  if (f.shot === 'park') {
    const pan = ease(f.t, 6.53, 7.12);
    sharp = 16 + 62 * pan;
    radius = 5.5 - 2.5 * pan;
  } else if (f.chapter === 1) {
    sharp = 63 - 38 * f.progress;
  } else if (f.chapter === 2) {
    radius = 4.7 - 2.1 * ease(f.t, 18.5, 20.1);
  } else if (f.chapter === 3) {
    sharp = 125;
  } else if (f.shot === 'runway' || f.shot === 'warning' || f.shot === 'crossfire') {
    const reveal = ease(f.elapsed, 1.5, 5);
    sharp = 68 + 152 * reveal;
    radius = 5.3 - 2.7 * reveal;
  } else if (f.shot === 'rescue') {
    radius = 4.8;
  } else if (f.chapter === 5) {
    // Keep the storm soft behind the horns. Open up the depth of field
    // as we pass the army so the entire frozen volley reads clearly.
    sharp = 94 + 246 * f.pull;
    radius = 12 - 10 * ease(f.pull, .035, .36);
  }
  const { near, far } = camera;
  out.set((far - near) * sharp / (near * (far - sharp)), radius / 1080);
}

// Travel during the exposure, in fractions of the frame and radians of roll.
// The derivative of the camera's smoothstep falls to zero at both ends of a move.
function speed(t: number, start: number, end: number) {
  const u = (t - start) / (end - start);
  return Math.max(0, 4 * u * (1 - u));
}

export function shutterAt(f: Frame, out: Vector4) {
  out.set(0, 0, 0, 0);
  if (f.shot === 'park') {
    const pan = speed(f.t, 6.53, 7.07) - .22 * speed(f.t, 7.08, 7.51);
    out.set(pan * .019, pan * .0016, 0, pan * .003);
  } else if (f.chapter === 2) {
    const s = f.elapsed * FLIGHT_RATE;
    const pass = speed(s, .76, 1.99), roll = speed(s, 2.67, 4.26);
    const dive = speed(s, 5.34, (atPose(20.32) - SPIDER_CUT) * FLIGHT_RATE);
    const streak = speed(s, .08, 5.48) * .023 + .025 * dive + .009 * pass;
    out.set(.017 * pass, -.003 * pass, streak, .024 * roll - .005 * pass);
  } else if (f.shot === 'runway' || f.shot === 'warning') {
    const arc = speed(f.elapsed, 1.4, 5.41);
    out.set(.005 * arc, .001 * arc, -.004 * arc, 0);
  } else if (f.shot === 'bite' && f.time > SNAP) {
    // Smear the edges while we move between the frozen actors, then
    // resolve every trail sharply as soon as the lens comes to rest.
    const rush = speed(f.time, SNAP, STILL);
    out.set(0, 0, -.018 * rush, 0);
  }
}

export const FLIGHT_RATE = 5.34 / (atPose(18.8) - SPIDER_CUT);

/** A small transparent viewfinder layer shared by the movie and the filmed copy. */
export function viewfinder(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  let last = -1;
  const grad = (value: number) => Math.min(1, Math.max(0, value));
  function record(t: number, w: number, h: number) {
    ctx.fillStyle = 'rgba(255,215,132,.055)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(19,31,53,.075)';
    for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
    const falloff = ctx.createRadialGradient(w / 2, h / 2, .24 * h, w / 2, h / 2, .56 * w);
    falloff.addColorStop(0, 'rgba(10,19,32,0)');
    falloff.addColorStop(1, 'rgba(10,19,32,.34)');
    ctx.fillStyle = falloff;
    ctx.fillRect(0, 0, w, h);
    const l = Math.round(.046 * w), r = w - l;
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#10151e';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    ctx.lineWidth = 3;
    ctx.fillStyle = ctx.strokeStyle = '#fff';
    ctx.strokeRect(r - 57, 48, 53, 24);
    ctx.fillRect(r - 3, 54, 4, 12);
    for (let i = 0; i < 3; i++) ctx.fillRect(r - 53 + i * 12, 52, 9, 16);
    ctx.font = 'bold 31px Arial';
    ctx.fillText('REC', l + 36, 71);
    if (t % 1 < .67) {
      ctx.beginPath();
      ctx.arc(l + 13, 60, 11, 0, Math.PI * 2);
      ctx.fillStyle = '#ff1c24';
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 26px Consolas, monospace';
    ctx.fillText('00:00:' + String(Math.floor(t)).padStart(2, '0'), l, h - 48);
    ctx.globalAlpha = .68;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const a = w / 2 + x * 68, b = h / 2 + y * 44;
      ctx.moveTo(a - x * 17, b);
      ctx.lineTo(a, b);
      ctx.lineTo(a, b - y * 14);
    }
    ctx.stroke();
  }
  let tape: HTMLCanvasElement | undefined, snow: HTMLCanvasElement | undefined;
  function dropout(scene: HTMLCanvasElement, t: number, w: number) {
    // Sample both the picture and the recorder display in the same pass.
    // As soon as the picture breaks up completely, stop sampling the scene.
    if (!tape || tape.width !== w) {
      tape = document.createElement('canvas');
      tape.width = w;
      tape.height = 720;
    }
    if (!snow) {
      snow = document.createElement('canvas');
      snow.width = 384;
      snow.height = 240;
      const noise = snow.getContext('2d')!, data = noise.createImageData(384, 240);
      const rnd = randomSequence(941);
      for (let i = 0; i < data.data.length; i += 4) {
        const n = 7 + 211 * rnd() ** 2;
        data.data.set([n, n + 4, n + 10, 255], i);
      }
      noise.putImageData(data, 0, 0);
    }
    const snowOnly = t >= .34;
    if (!snowOnly) {
      const copy = tape.getContext('2d')!;
      copy.drawImage(scene, 0, 0, w, 720);
      copy.drawImage(canvas, 0, 0);
    }
    const rnd = randomSequence(7039 + 177 * Math.floor(t * 30));
    const broken = grad(t / .23);
    ctx.fillStyle = '#09111b';
    ctx.fillRect(0, 0, w, 720);
    ctx.imageSmoothingEnabled = false;
    for (let y = 0; y < 720;) {
      const h = Math.min(720 - y, 3 + Math.floor(rnd() ** 2 * (90 - 59 * broken)));
      const slip = rnd() < .18 + .44 * broken;
      const dx = (rnd() - .5) * w * (slip ? .37 : .017) * (.35 + broken);
      const dy = Math.min(720 - h, Math.max(0, Math.round(y + 86 * broken + (slip ? 59 * rnd() - 34 : 0))));
      if (snowOnly) {
        // A rolling loss of contrast gives the hiss a little motion across the cut.
        const band = Math.abs(y / 720 - (t - .37) * 2.2);
        ctx.globalAlpha = .86 + .14 * rnd() - .46 * grad(1 - band * 9);
      } else {
        ctx.globalAlpha = 1;
        ctx.drawImage(tape, 0, dy, w, h, dx, y, w, h);
        ctx.globalAlpha = grad(.025 + .14 * broken + (slip ? .48 : 0) + (t - .19) * 7);
      }
      ctx.drawImage(snow, 51 * rnd(), 160 * rnd(), 329, Math.ceil(h / 2), 0, y, w, h);
      y += h;
    }
  }
  return (f: Frame, scene: HTMLCanvasElement) => {
    const delta = f.time - SPIDER_CUT;
    const park = f.shot === 'park';
    const flash = delta > -.19 && delta < .59;
    if (!park && !flash && !f.dropout) {
      if (!canvas.hidden) canvas.hidden = true;
      last = -1;
      return;
    }
    if (canvas.hidden) canvas.hidden = false;
    const w = Math.round(720 * scene.width / scene.height);
    const tick = Math.floor(f.elapsed * 3);
    if (park && !f.dropout && last === tick && canvas.width === w) return;
    last = park ? tick : -1;
    if (canvas.width !== w || canvas.height !== 720) {
      canvas.width = w;
      canvas.height = 720;
    }
    ctx.clearRect(0, 0, w, 720);
    ctx.save();
    if (park && (!f.dropout || f.time - SIGNAL_LOSS < .34)) {
      ctx.save();
      record(f.elapsed, w, 720);
      ctx.restore();
    }
    if (f.dropout) dropout(scene, f.time - SIGNAL_LOSS, w);
    else if (flash) {
      // One overexposed frame straddles the edit. The warm halo clears into the sunset.
      const rise = grad((delta + .19) / .126);
      const strength = rise * (1 - grad((delta - .04) / .55)) ** 2;
      const glow = ctx.createRadialGradient(w / 2, 360, 0, w / 2, 360, w * (.12 + 1.4 * rise ** 3));
      glow.addColorStop(0, '#fff');
      glow.addColorStop(.41, '#fffee9');
      glow.addColorStop(.68, '#ffb030dc');
      glow.addColorStop(1, '#ff400000');
      ctx.globalAlpha = strength;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, 720);
    }
    ctx.restore();
  };
}
