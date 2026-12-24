/** Small tools of the plane that a tile asks for a million times over. */

const PAIR = new Float64Array(2), BITS = new Int32Array(PAIR.buffer);

/**
 * Numbers places: the same coordinates always get the same number, 0, 1, 2… in the order they
 * first come. Whatever belongs to a place then lies in an array by that number. Maps with
 * `${x},${y}` for a key did this, and much of the work on a street was making those strings.
 */
export class PointIndex {
  size = 0;
  /** x and y of every place, by its number. */
  places: Float64Array;
  /** Open addressing: the number of a place plus one, 0 where nothing is. At most half full. */
  private slots: Int32Array;

  constructor(expected = 32) {
    let room = 32;
    while (room < expected) room *= 2;
    this.places = new Float64Array(room * 2);
    this.slots = new Int32Array(room * 2);
  }

  /** The slot of this place, or the empty one where it would go. */
  private slot(x: number, y: number) {
    // (adding 0 makes -0 the same place as 0)
    PAIR[0] = x + 0;
    PAIR[1] = y + 0;
    let hash = Math.imul(BITS[0] ^ Math.imul(BITS[1], 0x9e3779b1), 0x85ebca77);
    hash = Math.imul(hash ^ hash >>> 15 ^ BITS[2] ^ Math.imul(BITS[3], 0xc2b2ae3d), 0x27d4eb2f);
    const { slots, places } = this, mask = slots.length - 1;
    let at = (hash ^ hash >>> 15) & mask;
    for (let held = slots[at]; held && (places[held * 2 - 2] !== x || places[held * 2 - 1] !== y); held = slots[at]) at = (at + 1) & mask;
    return at;
  }

  /** The number of this place, a new one if it has not come before. */
  add(x: number, y: number) {
    let at = this.slot(x, y);
    const held = this.slots[at];
    if (held) return held - 1;
    if (this.size * 2 === this.places.length) {
      this.grow();
      at = this.slot(x, y);
    }
    this.places[this.size * 2] = x;
    this.places[this.size * 2 + 1] = y;
    this.slots[at] = ++this.size;
    return this.size - 1;
  }

  /** The number of this place, or -1 if it has not come. */
  find(x: number, y: number) { return this.slots[this.slot(x, y)] - 1; }

  private grow() {
    const { places, size } = this;
    this.places = new Float64Array(size * 4);
    this.places.set(places);
    this.slots = new Int32Array(size * 4);
    for (let i = 0; i < size; i++) this.slots[this.slot(places[i * 2], places[i * 2 + 1])] = i + 1;
  }
}

/** How many times each place has come: twice for the end of two streets, say. */
export class PointCounts {
  private index = new PointIndex();
  private counts: number[] = [];

  add(x: number, y: number, by = 1) {
    const at = this.index.add(x, y);
    if (at === this.counts.length) this.counts.push(by); else this.counts[at] += by;
  }

  /** Every point of a line once. */
  addLine(line: readonly { x: number; y: number }[]) { for (const { x, y } of line) this.add(x, y); }

  at(x: number, y: number) {
    const at = this.index.find(x, y);
    return at < 0 ? 0 : this.counts[at];
  }

  /** The places that have come this many times or more. */
  atLeast(times: number) {
    const { places } = this.index, found: { x: number; y: number }[] = [];
    this.counts.forEach((count, i) => { if (count >= times) found.push({ x: places[i * 2], y: places[i * 2 + 1] }); });
    return found;
  }
}
