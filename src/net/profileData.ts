// Display names belong to the save. The private sign-in name never goes to multiplayer.
export const PROGRESS_KEYS = [
  'cityRider.name', 'cityRider.nameNumber', 'cityRider.save', 'cityRider.bounty', 'cityRider.mech',
  'cityRider.paint', 'cityRider.decals', 'cityRider.stance', 'cityRider.pose', 'cityRider.insignia',
] as const;
export type Progress = Partial<Record<typeof PROGRESS_KEYS[number], string>>;
export type Profile = { id: string; login: string; revision: number; progress: Progress };

export function validProgress(value: unknown): value is Progress {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([key, data]) => (PROGRESS_KEYS as readonly string[]).includes(key) && typeof data === 'string');
}
