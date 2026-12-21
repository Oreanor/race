/**
 * Mission and outcome kinds. One list so raid / ride / result unions stay subsets, not copies.
 */
export const MISSION_KINDS = [
  'arena', 'race', 'delivery', 'collect', 'invasion', 'ufo', 'battle', 'future', 'dragon', 'purgatory',
] as const;
export type MissionKind = (typeof MISSION_KINDS)[number];

/** Ground raids on the map (story swarms count as invasion). */
export type RaidMissionKind = Extract<MissionKind, 'invasion' | 'future' | 'dragon' | 'purgatory'>;

/** Confirm-before-run jobs that share the same three kinds on the offer and the result. */
export type RideKind = 'taxi' | 'bus' | 'ambulance';

export type EventResultKind =
  | MissionKind
  | RideKind
  | 'arrest' | 'heist' | 'hijack' | 'fire' | 'impound' | 'bounty' | 'wreck';
