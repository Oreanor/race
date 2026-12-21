import fs from 'node:fs';
import path from 'node:path';
import { SHARED_MISSION_ID } from '../src/net/protocol.ts';

function read(file: string) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Existing JSON snapshot plus a short journal. Acknowledged changes must
 * survive termination, even before a snapshot is due. Only one relay writes. */
export class MissionStore {
  readonly taken = new Set<string>();
  private snapshot: string;
  private journal: string;
  private count = 0;
  private failed = false;

  constructor(directory: string) {
    this.snapshot = path.join(directory, 'missions-taken.json');
    this.journal = path.join(directory, 'missions-taken.log');
    const ids: unknown = JSON.parse(read(this.snapshot) ?? '[]');
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !SHARED_MISSION_ID.test(id))) {
      throw new Error('Invalid mission history in ' + this.snapshot);
    }
    for (const id of ids) this.taken.add(id);
    const log = read(this.journal) ?? '';
    for (const line of log.split('\n')) {
      if (!line) continue;
      const id = line.slice(1);
      if (!SHARED_MISSION_ID.test(id) || !['+', '-'].includes(line[0])) {
        throw new Error('Invalid mission history in ' + this.journal);
      }
      if (line[0] === '+') this.taken.add(id);
      else this.taken.delete(id);
      this.count++;
    }
    if (log && !log.endsWith('\n')) throw new Error('Incomplete mission journal in ' + this.journal);
  }

  change(id: string, take: boolean) {
    if (this.failed || !SHARED_MISSION_ID.test(id) || this.taken.has(id) === take) return false;
    try {
      if (!this.count) fs.mkdirSync(path.dirname(this.journal), { recursive: true });
      fs.appendFileSync(this.journal, (take ? '+' : '-') + id + '\n', { flush: true });
    } catch (error) {
      // A partial append needs attention. Do not write past it or announce success.
      this.failed = true;
      console.error('[mp] mission store unavailable', error);
      return false;
    }
    if (take) this.taken.add(id);
    else this.taken.delete(id);
    if (++this.count >= 512) {
      try {
        fs.writeFileSync(this.snapshot + '.tmp', JSON.stringify([...this.taken]), { flush: true });
        fs.renameSync(this.snapshot + '.tmp', this.snapshot);
        // Replaying the same +/- operations after a crash here is idempotent.
        fs.writeFileSync(this.journal, '', { flush: true });
        this.count = 0;
      } catch (error) {
        this.failed = true;
        console.error('[mp] mission snapshot failed', error);
      }
    }
    return true;
  }
}
