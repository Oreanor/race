/**
 * How many frames the graphics card still owes us. The page hands it frames without waiting:
 * when each takes the card longer than the page needs for the next (the city from above over a
 * dense downtown, the first moments of a drive, a flight on a laptop), they pile up, and the
 * browser then stops the page until the whole queue has gone through. That stop is a freeze of
 * 0.15-0.3 s with nothing to do on either side.
 *
 * So the game starts no new frame while three are still on their way. Not two: the page looks at
 * them only once a refresh of the screen, so with two the page and the card came to work by turns
 * instead of side by side. A street came out at 45 frames a second instead of 51, and
 * FlightResolution, which goes by the time between frames, takes that for a slower card and
 * draws fewer pixels.
 *
 * A really slow card (under nineteen frames a second) gets two. It always has the next one
 * ready by then, and a third would only make the picture older by one more of its long frames.
 */
const ENOUGH = 3, ENOUGH_SLOW = 2;
/**
 * The usual time between two frames, ms: over the first the card is a slow one, under the second
 * no longer. The first lies above the pace of a paused game, twenty a second. The second lies
 * above what a card good for thirty a second comes to with two: two refreshes and three by turns.
 */
const SLOW_MS = 54, QUICK_MS = 45;
/** ...over about this many frames: a limit that changed from frame to frame would shake the motion */
const USUAL_FRAMES = 40;
/** a longer gap is a pause (the map draws when something changes), not the card's pace */
const PAUSE_MS = 250;
/** a card that has not answered for so long will not be waited for (a driver starting over) */
const GIVE_UP_MS = 1000;
/** drawn past the limit (the benchmark): no more marks than this are kept */
const KEPT = 8;
/** the card keeps up when so many frames on end take it no longer (ms) than this each */
const STEADY_FRAMES = 3, STEADY_MS = 45;

type Marks = Pick<WebGL2RenderingContext, 'fenceSync' | 'clientWaitSync' | 'deleteSync' | 'SYNC_GPU_COMMANDS_COMPLETE' | 'TIMEOUT_EXPIRED'>;

export class FramesAhead {
  private sent: { mark: WebGLSync; at: number }[] = [];
  /** ms between two frames as a rule; taken for slow until the card has shown better */
  private usual = SLOW_MS;
  private limit = ENOUGH_SLOW;
  private last = -Infinity;
  /** the last frames done: when each was given, and how long (ms) the card was at it once the one before was out of its way */
  private took: { at: number; ms: number }[] = [];
  private doneAt = 0;

  /** A frame's commands are all given: call at its end. */
  add(gl: Marks, now: number) {
    const gap = now - this.last;
    this.last = now;
    if (gap < PAUSE_MS) {
      this.usual += (gap - this.usual) / USUAL_FRAMES;
      if (this.usual < QUICK_MS) this.limit = ENOUGH;
      else if (this.usual > SLOW_MS) this.limit = ENOUGH_SLOW;
    }
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!mark) return;
    this.sent.push({ mark, at: now });
    while (this.sent.length > KEPT) gl.deleteSync(this.sent.shift()!.mark);
  }

  /**
   * Whether another frame would only stand in the queue. Never waits. The browser looks at a mark
   * once a task, so all who ask within one animation frame get the same answer.
   */
  full(gl: Marks, now: number) {
    while (this.sent.length) {
      const { mark, at } = this.sent[0];
      if (gl.clientWaitSync(mark, 0, 0) === gl.TIMEOUT_EXPIRED && now - at < GIVE_UP_MS) break;
      gl.deleteSync(mark);
      this.sent.shift();
      this.took.push({ at, ms: now - Math.max(at, this.doneAt) });
      if (this.took.length > STEADY_FRAMES) this.took.shift();
      this.doneAt = now;
    }
    return this.sent.length >= this.limit;
  }

  /**
   * Whether the card is through its slow start: the last few frames given since then (ms) took it no
   * longer than a drive's will. After a rest it has slowed its clock, and the first frames cost it
   * several times as much. (Taken together: a frame's end is seen only at the page's next turn.)
   */
  keepsUp(since: number) {
    const { took } = this;
    return took.length === STEADY_FRAMES && took[0].at >= since
      && took.reduce((sum, frame) => sum + frame.ms, 0) <= STEADY_FRAMES * STEADY_MS;
  }

  /** The context is lost, and its marks with it. */
  forget() { this.sent = []; this.took = []; }
}
