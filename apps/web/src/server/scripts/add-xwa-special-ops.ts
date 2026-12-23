/**
 * One-off: adds the X-Wing Alliance "Special Operatives Reinforcements Pack" (effective 20 Dec 2026)
 * to the xwa ruleset. Without --apply it only reports, over a read-only connection.
 *
 * - Adds the ships the pack introduces: Sheathipede I-class Shuttle (Separatist), Omicron-class Attack
 *   Shuttle (Republic and Scum), First Order TIE/rb Heavy and Resistance Racer.
 * - Adds the pilots. Cost, loadout, slots, keywords and format flags come from the 50P22 points files, everything else
 *   from the pack. The Hodo and Jojo stubs from add-xwa-new-cards.ts are filled in.
 * - Fills in the upgrade stubs from add-xwa-new-cards.ts (text, charges, grants, restrictions), and lets the
 *   existing MGK-300 configurations fit the First Order TIE/rb Heavy too.
 * - New rows get manifest entries above every ID in use, and the same number as Ffg.
 *
 * Usage (from apps/web):
 *   bun run src/server/scripts/add-xwa-special-ops.ts --points ~/Downloads/50P22 --out special-ops-report.md [--apply [--rollback]]
 *
 * --rollback runs every statement of --apply and then undoes them, to check the writes without changing anything.
 */

import fs from 'fs';
import postgres from 'postgres';
import { v4 } from 'uuid';

const RULESET = 'xwa';

type Json = Record<string, any>;
type Charges = { value: number; recovers: number };

const argument = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const orNull = (list: unknown[] | undefined) => (list && list.length > 0 ? list : null);
const yes = (value: unknown) => value === true || value === 'Yes';
const normalizeSlots = (slots: string[] | undefined) => orNull(slots?.map(slot => (slot === 'Payload' ? 'Device' : slot)));

const white = (type: string, linked?: Json): Json => ({ type, difficulty: 'White', ...(linked ? { linked } : {}) });
const red = (type: string): Json => ({ type, difficulty: 'Red' });
const charges = (value: number, recurring: boolean): Charges => ({ value, recovers: recurring ? 1 : 0 });
const ability = (...paragraphs: string[]) => paragraphs.join('\n\n');

const FACTION_KEYS: Record<string, string> = {
  'Separatist Alliance': 'separatistalliance',
  'Galactic Republic': 'galacticrepublic',
  'Scum and Villainy': 'scumandvillainy',
  'First Order': 'firstorder',
  'Galactic Empire': 'galacticempire',
  Resistance: 'resistance',
  'Rebel Alliance': 'rebelalliance',
};

const ICON_BASE = 'https://infinitearenas.com/xw2/images/shipicons';

// Same dials as the Sheathipede-class Shuttle, TIE/rb Heavy and Fireball, which share the dial codes printed on the pack.
const SHEATHIPEDE_DIAL = ['1SR', '1BW', '1FB', '1NW', '2TW', '2BB', '2FB', '2NB', '2YW', '3TR', '3BW', '3FB', '3NW', '3YR', '3KR', '4FR'];
const TIE_RB_DIAL = ['1TR', '1BW', '1FB', '1NW', '1YR', '2TW', '2BB', '2FB', '2NB', '2YW', '3ER', '3TR', '3BW', '3FW', '3NW', '3YR', '3RR', '4FW'];
const RACER_DIAL = ['1TW', '1BB', '1FB', '1NB', '1YW', '2TW', '2BW', '2FB', '2NW', '2YW', '3ER', '3TR', '3BW', '3FW', '3NW', '3YR', '3RR', '4FR'];
const OMICRON_DIAL = ['1BB', '1FB', '1NB', '2TW', '2BW', '2FB', '2NW', '2YW', '3TR', '3BR', '3FW', '3NR', '3YR', '4FR', '4KR'];

const POWERED_UP = {
  name: 'Powered Up',
  text: 'While you defend, if you are shielded, you may roll 1 additional defense die.',
};
const AUTOMATED_CANNONS = {
  name: 'Automated Cannons',
  text: ability(
    'After you perform an action, you may perform a red [Rotate Arc] action.',
    'You can only rotate your [Single Turret Arc] indicator to your [Front Arc] or [Rear Arc]. You must treat the [Front Arc] requirement of your equipped [Cannon] upgrades as [Single Turret Arc].',
  ),
};

type ShipSpec = {
  faction: string;
  xws: string;
  name: string;
  size: string;
  dial: string[];
  dialCodes: string[];
  stats: Json[];
  actions: Json[];
  ability: Json | null;
  icon: string | null;
};

const omicron = (faction: string): ShipSpec => ({
  faction,
  xws: 'omicronclassattackshuttle',
  name: 'Omicron-class Attack Shuttle',
  size: 'Medium',
  dial: OMICRON_DIAL,
  dialCodes: ['Omi'],
  stats: [
    { arc: 'Front Arc', type: 'attack', value: 3 },
    { arc: 'Rear Arc', type: 'attack', value: 2 },
    { type: 'agility', value: 1 },
    { type: 'hull', value: 6 },
    { type: 'shields', value: 4 },
  ],
  actions: [white('Focus'), white('Lock'), red('Barrel Roll'), white('Reinforce')],
  ability: POWERED_UP,
  icon: null,
});

const SHIPS: ShipSpec[] = [
  {
    faction: 'Separatist Alliance',
    xws: 'sheathipedeiclassshuttle',
    name: 'Sheathipede I-class Shuttle',
    size: 'Small',
    dial: SHEATHIPEDE_DIAL,
    dialCodes: ['ShS'],
    stats: [
      { arc: 'Front Arc', type: 'attack', value: 2 },
      { arc: 'Rear Arc', type: 'attack', value: 2 },
      { type: 'agility', value: 2 },
      { type: 'hull', value: 4 },
      { type: 'shields', value: 1 },
    ],
    actions: [white('Focus'), white('Coordinate')],
    ability: null,
    icon: `${ICON_BASE}/rebel-alliance/I_Sheathipede.png`,
  },
  omicron('Galactic Republic'),
  omicron('Scum and Villainy'),
  {
    faction: 'First Order',
    xws: 'firstordertierbheavy',
    name: 'First Order TIE/rb Heavy',
    size: 'Medium',
    dial: TIE_RB_DIAL,
    dialCodes: ['Trb'],
    stats: [
      { arc: 'Single Turret Arc', type: 'attack', value: 2 },
      { type: 'agility', value: 1 },
      { type: 'hull', value: 6 },
      { type: 'shields', value: 2 },
    ],
    actions: [white('Focus'), white('Reinforce'), white('Lock'), red('Barrel Roll')],
    ability: AUTOMATED_CANNONS,
    icon: `${ICON_BASE}/galactic-empire/I_TIE_Brute.png`,
  },
  {
    faction: 'Resistance',
    xws: 'resistanceracer',
    name: 'Resistance Racer',
    size: 'Small',
    dial: RACER_DIAL,
    dialCodes: ['FB'],
    stats: [
      { arc: 'Front Arc', type: 'attack', value: 2 },
      { type: 'agility', value: 2 },
      { type: 'hull', value: 6 },
    ],
    actions: [white('Focus'), white('Evade'), white('Barrel Roll'), white('SLAM')],
    ability: null,
    icon: null,
  },
];

type PilotSpec = {
  faction: string;
  pointsXws: string;
  xws?: string;
  shipXws: string;
  caption?: string;
  initiative: number;
  ability?: string;
  text?: string;
  charges?: Charges;
  shipAbility?: Json;
  shipActions?: Json[];
};

const PILOTS: PilotSpec[] = [
  // Sheathipede I-class Shuttle
  {
    faction: 'Separatist Alliance',
    pointsXws: 'runehaako-specialoperatives',
    shipXws: 'sheathipedeiclassshuttle',
    caption: 'Settlement Officer',
    initiative: 1,
    ability:
      'At the start of the Engagement Phase, you may choose an enemy ship at range 1-2 in your firing arc. That ship may transfer all its green tokens to you. If you do not gain any green tokens this way, you may coordinate.',
  },
  {
    faction: 'Separatist Alliance',
    pointsXws: 'nuvovindi-specialoperatives',
    shipXws: 'sheathipedeiclassshuttle',
    caption: 'Genetic Engineer',
    initiative: 3,
    ability:
      "Setup: After placing forces, choose up to 3 friendly Droid ships. Each chosen Droid ship is equipped with a Deadman's Switch upgrade.",
  },
  {
    faction: 'Separatist Alliance',
    pointsXws: 'nutegunray-specialoperatives',
    shipXws: 'sheathipedeiclassshuttle',
    caption: 'Separatist Senator',
    initiative: 3,
    ability: ability(
      'While you defend or perform an attack, if there are 2 or more friendly calculating ships at range 0-1 of you, you may roll 1 additional die.',
      'While you defend, if there are no friendly calculating ships in the attack arc, you cannot modify your dice.',
    ),
  },
  {
    faction: 'Separatist Alliance',
    pointsXws: 'kalani-specialoperatives',
    shipXws: 'sheathipedeiclassshuttle',
    caption: 'Cold Logic',
    initiative: 1,
    ability:
      'Action: Spend 1 [Charge] and gain 1 stress token to choose an obstacle at range 0-3. Place 1 DRK-1 Probe Droid at range 1 of the chosen obstacle, without overlapping any objects.',
    charges: charges(2, false),
    shipAbility: {
      name: 'Network Crash',
      text: 'After you are destroyed, all friendly ships with Networked Calculations at range 0-2 gain 1 stress token.',
    },
    shipActions: [white('Calculate'), white('Coordinate')],
  },
  {
    faction: 'Separatist Alliance',
    pointsXws: 'generalgrievous-specialoperatives',
    shipXws: 'sheathipedeiclassshuttle',
    caption: 'Ruthless General',
    initiative: 4,
    ability:
      'While you defend or perform an attack, if there is a friendly Droid ship at range 0-1 of the defender, that ship may suffer 1 [Hit]. If it does, you may add 1 [Hit] or 1 [Evade] result.',
  },

  // Omicron-class Attack Shuttle
  {
    faction: 'Galactic Republic',
    pointsXws: 'wrecker-specialoperatives-galacticrepublic',
    shipXws: 'omicronclassattackshuttle',
    caption: 'CT-9903',
    initiative: 2,
    ability:
      'While you defend or perform an attack, if the attack range is 1, the attacker may gain 1 strain token to change 1 of their [Hit] results to a [Critical Hit] result.',
  },
  {
    faction: 'Galactic Republic',
    pointsXws: 'tech-specialoperatives-galacticrepublic',
    shipXws: 'omicronclassattackshuttle',
    caption: 'CT-9902',
    initiative: 4,
    ability:
      'At the start of the End Phase, if you are not shielded, you may spend 2 [Charge]. If you do, gain 1 strain token and recover 1 shield.',
    charges: charges(2, true),
  },
  {
    faction: 'Scum and Villainy',
    pointsXws: 'omega-specialoperatives',
    shipXws: 'omicronclassattackshuttle',
    caption: 'Curious Mind',
    initiative: 1,
    ability:
      'After you reveal a speed 3 turn ([Turn Left] or [Turn Right]) maneuver, you may spend 2 [Charge] and gain 1 deplete token to perform it as a white Tallon Roll ([Tallon Roll Left] or [Tallon Roll Right]) in the same direction.',
    charges: charges(2, true),
  },
  {
    faction: 'Galactic Republic',
    pointsXws: 'hunter-specialoperatives-galacticrepublic',
    shipXws: 'omicronclassattackshuttle',
    caption: 'CT-9901',
    initiative: 3,
    ability: ability(
      'After you fully execute a maneuver, you may spend 3 [Charge]. If you do, you may perform a [Boost] action.',
      'While you have at least 1 inactive [Charge], you may ignore range restrictions while acquiring locks.',
    ),
    charges: charges(3, true),
  },

  // First Order TIE/rb Heavy
  {
    faction: 'First Order',
    pointsXws: 'iotasquadronpilot-specialoperatives',
    shipXws: 'firstordertierbheavy',
    initiative: 2,
    text: 'Led by both General Hux and Supreme Leader Kylo Ren, Iota Squadron participated in the conquest of Corellia by the First Order.',
  },
  {
    faction: 'First Order',
    pointsXws: 'disruptor-specialoperatives',
    shipXws: 'firstordertierbheavy',
    caption: 'Frequency Jammer',
    initiative: 4,
    ability: ability(
      'During the System Phase, you may spend 3 [Charge].',
      'While all your [Charge] are inactive, ships at range 0-1 of you cannot be coordinated or gain jam tokens, and ships cannot acquire locks on them.',
    ),
    charges: charges(3, true),
  },
  {
    faction: 'First Order',
    pointsXws: 'pulse-specialoperatives',
    shipXws: 'firstordertierbheavy',
    caption: 'Fierce Opportunist',
    initiative: 3,
    ability: 'Before you engage, you may spend 1 reinforce token. If you do, you may perform an action from your action bar.',
  },
  {
    faction: 'First Order',
    pointsXws: 'screech-specialoperatives',
    shipXws: 'firstordertierbheavy',
    caption: 'IK-0016',
    initiative: 1,
    ability: 'After an enemy ship overlaps you, you may gain 1 strain token. If you do, that ship gains 1 strain token.',
  },
  {
    faction: 'First Order',
    pointsXws: 'tormentor-specialoperatives',
    shipXws: 'firstordertierbheavy',
    caption: 'Skillful Marksman',
    initiative: 5,
    ability:
      'While you perform a [Cannon] attack, you may treat the [Bullseye Arc] requirement as [Single Turret Arc] for that attack. If you do, treat the range requirement as 2.',
  },
  {
    faction: 'First Order',
    pointsXws: 'thunderclap-specialoperatives',
    shipXws: 'firstordertierbheavy',
    caption: 'Overloaded Fury',
    initiative: 2,
    ability: 'After you perform a [Cannon] attack, you may gain 1 ion token to perform a bonus primary attack against the same target.',
  },

  // TIE/rb Heavy. The points file has a doubled "spe" in the xws, which would leave a wrong ID in saved lists.
  {
    faction: 'Galactic Empire',
    pointsXws: 'hansolo-spespecialoperatives',
    xws: 'hansolo-specialoperatives',
    shipXws: 'tierbheavy',
    caption: 'Imperial Cadet',
    initiative: 4,
    ability:
      'After you fully execute a maneuver or perform a [Barrel Roll] action, if you are at range 0-1 of an obstacle, you may spend 1 [Charge] to perform an action.',
    charges: charges(1, true),
  },

  // Resistance Racer
  {
    faction: 'Resistance',
    pointsXws: 'torradoza-specialoperatives',
    shipXws: 'resistanceracer',
    caption: 'Blue Ace',
    initiative: 5,
    ability:
      'While you defend or perform a primary attack, if the speed of your revealed maneuver is 3-4, you may roll 1 additional die.',
    shipAbility: {
      name: 'Made for Speed',
      text: 'After you perform a [SLAM] action, if you fully executed the maneuver, you may perform a red [Boost] or red [Barrel Roll] action.',
    },
  },
  {
    faction: 'Resistance',
    pointsXws: 'hypefazon-specialoperatives',
    shipXws: 'resistanceracer',
    caption: 'Green Ace',
    initiative: 6,
    ability: ability(
      'After you perform a [Boost] or [Barrel Roll] action, you must spend 1 [Charge], if able.',
      'During the Engagement Phase, if your [Charge] is active, treat your initiative value as 3.',
    ),
    charges: charges(1, true),
    shipAbility: {
      name: 'Made for Applause',
      text: ability(
        'After you fully execute a blue maneuver, you may perform a [Boost] action.',
        'After you fully execute a white maneuver, you may perform a [Barrel Roll] action.',
      ),
    },
  },
  {
    faction: 'Resistance',
    pointsXws: 'griffhalloran-specialoperatives',
    shipXws: 'resistanceracer',
    caption: 'Black Ace',
    initiative: 4,
    ability:
      'While you defend or perform a primary attack, if the attack range is 0-1 and the enemy ship is in your [Front Arc], you may add an [Evade] or [Hit] result.',
    shipAbility: {
      name: 'Modified Ailerons',
      text: 'Before you reveal your dial, if you are not stressed, you may boost or barrel roll.',
    },
  },
  {
    faction: 'Resistance',
    pointsXws: 'freyafenris-specialoperatives',
    shipXws: 'resistanceracer',
    caption: 'Red Ace',
    initiative: 4,
    ability:
      'At the start of the Engagement Phase, if you are stressed, you may spend 1 [Charge]. If you do, you may remove 1 stress token to perform a [Barrel Roll] action.',
    charges: charges(2, false),
    shipAbility: {
      name: 'Vectored Thrusters',
      text: 'After you perform an action, you may perform a red [Boost] action.',
    },
  },
  {
    faction: 'Resistance',
    pointsXws: 'bokeevil-specialoperatives',
    shipXws: 'resistanceracer',
    caption: 'Yellow Ace',
    initiative: 4,
    ability: 'After you fully execute a maneuver, if there is an enemy ship at range 1, you may remove 1 disarm token.',
    charges: charges(2, true),
    shipAbility: {
      name: 'Stunt Flyer',
      text: 'After you reveal a turn ([Turn Left] or [Turn Right]) maneuver, you may spend 2 [Charge] to perform that maneuver as a sideslip.',
    },
  },

  // BTL-S8 K-wing, stubs from add-xwa-new-cards.ts
  {
    faction: 'Rebel Alliance',
    pointsXws: 'hodo-specialoperatives',
    shipXws: 'btls8kwing',
    caption: 'Black Flight Leader',
    initiative: 3,
    ability:
      'While you perform a [Torpedo] or [Missile] attack, you must treat the [Front Arc] requirement as [Single Turret Arc] for that attack.',
  },
  {
    faction: 'Rebel Alliance',
    pointsXws: 'jojo-specialoperatives',
    shipXws: 'btls8kwing',
    caption: 'Valiant Sacrifice',
    initiative: 2,
    ability: 'Before you would perform a [SLAM] action, if you have not dropped or launched a device this round, you may drop 1 bomb.',
  },
];

const BAD_BATCH_OR_REPUBLIC = [{ factions: ['galacticrepublic'], keywordsInSquad: ['Bad Batch'] }];
const SEPARATIST = [{ factions: ['separatistalliance'] }];
const KWING = [{ chassis: ['btls8kwing'] }];

type UpgradeSpec = {
  restrictions: Json[];
  ability: string | string[];
  charges?: Charges;
  grants?: Json[];
  actions?: Json[];
  sides?: Json[];
};

const marauderAction = white('Focus', red('Reinforce'));

// Keys are the xws of the stubs from add-xwa-new-cards.ts.
const UPGRADES: Record<string, UpgradeSpec> = {
  'sarnath-specialoperatives': {
    restrictions: [{ factions: ['separatistalliance'] }, { solitary: true }],
    ability:
      'After a friendly ship at range 0-3 with [Calculate] on its action bar performs an attack, if the attack missed, you may spend 1 [Charge]. If you do, a friendly ship at range 0-1 of the attacker may gain a calculate token.',
    charges: charges(3, true),
  },
  'runehaako-specialoperatives': {
    restrictions: SEPARATIST,
    ability:
      'Before you engage, if your revealed maneuver is white or red, you may choose a friendly ship inside your firing arc and transfer any number of their green tokens to you. For each green token transferred, that ship may remove 1 non-lock red token.',
  },
  'pogglethelesser-specialoperatives': {
    restrictions: SEPARATIST,
    ability:
      'While a friendly Droid or Nantex-class Starfighter performs a primary attack against an enemy in your [Front Arc], if the attacker is not stressed, they may change 1 [Hit] result to a [Critical Hit] result.',
  },
  'nutegunray-specialoperatives': {
    restrictions: SEPARATIST,
    ability:
      'While you defend or perform an attack, you may spend 1 calculate token from a friendly ship at range 0-1 without the Independent Calculations ship ability to change 1 of your [Focus] results to an [Evade] or [Hit] result. After you defend, if there are no calculating friendly ships in the attack arc, gain 1 strain token.',
  },
  'admiraltrench-specialoperatives': {
    restrictions: SEPARATIST,
    ability:
      "After a friendly ship at range 0-2 defends, if the attacker was not in the defender's firing arc, you may spend 1 [Charge]. If you do, that friendly ship may perform a [Barrel Roll] or [Boost] action on its action bar.",
    charges: charges(2, true),
  },
  'lapizcutter-specialoperatives': {
    restrictions: [{ factions: ['separatistalliance'] }, { chassis: ['sheathipedeiclassshuttle'] }],
    ability: 'Add [Crew] slot. Remove [Tactical Relay] slot.',
    grants: [
      { slot: 'Crew', value: 1 },
      { slot: 'Tactical Relay', value: -1 },
    ],
  },
  'wattambor-specialoperatives': {
    restrictions: SEPARATIST,
    ability:
      'After a friendly Droid ship at range 1-2 is destroyed, before it is removed, you may spend 1 [Charge]. If you do, that ship may perform a bonus attack.',
    charges: charges(2, false),
  },
  'echo-specialoperatives': {
    restrictions: BAD_BATCH_OR_REPUBLIC,
    ability: [
      'During the System Phase, you may spend 2 [Charge].',
      'At the start of the Engagement Phase, if all your [Charge] are inactive, you may gain 1 strain token to jam an enemy ship at range 1 of you, or an enemy ship at range 1-3 of you that you have locked.',
    ],
    charges: charges(2, true),
  },
  'hunter-specialoperatives': {
    restrictions: BAD_BATCH_OR_REPUBLIC,
    ability: 'While you perform a [Lock] action, you may gain 1 strain token to ignore range restrictions.',
  },
  gonky: {
    restrictions: [{ keywordsInSquad: ['Bad Batch'] }],
    ability:
      'After you perform a [Reinforce] action, if you are not shielded, you may spend 2 [Charge] and gain 1 strain token to recover 1 shield.',
    charges: charges(2, true),
  },
  'tech-specialoperatives': {
    restrictions: BAD_BATCH_OR_REPUBLIC,
    ability:
      'After you perform a [Reinforce] action, you may gain 1 deplete token to repair a faceup damage card. If you do, and that card has the Ship trait, repair that card again.',
  },
  'wrecker-specialoperatives': {
    restrictions: BAD_BATCH_OR_REPUBLIC,
    ability:
      'After an enemy ship at range 0-1 defends, if it spent at least 1 green token and you are not strained, you may gain 1 strain token to assign that ship 1 strain token.',
  },
  'marauder-specialoperatives': {
    restrictions: [{ chassis: ['omicronclassattackshuttle'] }],
    ability:
      'You are not considered depleted or strained unless you have 2 or more deplete or strain tokens, respectively. (You still remove 1 deplete and 1 strain token after you execute a blue maneuver.)',
    grants: [{ value: 1, action: marauderAction }],
    actions: [marauderAction],
  },
  'omega-specialoperatives': {
    restrictions: [{ keywordsInSquad: ['Bad Batch'] }],
    ability: [
      'After you activate, you may spend 2 [Charge] to remove 1 non-lock red token.',
      'At the end of the End Phase, you may transfer 1 non-lock red token from a friendly ship at range 1-2 to you. If you do, recover 1 [Charge].',
    ],
    charges: charges(2, false),
  },
  'crosshair-specialoperatives': {
    restrictions: [{ factions: ['galacticempire', 'galacticrepublic'] }],
    ability: [
      'While you perform a primary attack against a ship you have locked, before rolling dice, you may spend 2 [Charge].',
      'While you perform a primary attack, if all of your [Charge] are inactive, before the Neutralize Results step, you may gain 1 strain token to cancel 1 [Evade] result.',
    ],
    charges: charges(2, true),
  },
  'defenceassistmgk300-specialoperatives': {
    restrictions: [{ chassis: ['tierbheavy', 'firstordertierbheavy'] }],
    ability:
      "While you defend, during the Neutralize Results step, if you are reinforced and the attacker is in the [Full Front Arc] or [Full Rear Arc] matching your reinforce token, you may change 1 of the attacker's [Critical Hit] results to a [Hit] result.",
    grants: [{ value: 1, action: white('Calculate') }, { value: 1, action: white('Reinforce', white('Calculate')) }],
  },
  heavytwinlaserturret: {
    restrictions: KWING,
    ability:
      'While you perform a primary attack at range 2-3, you may roll 1 additional die. If you do and the attack hits, the defender suffers 1 [Hit] damage, then cancel all dice results; if the attack misses, you may perform the same attack as a bonus attack against the same target.',
  },
  'powerdiverted-specialoperatives': {
    restrictions: KWING,
    ability: '',
    sides: [
      {
        title: 'Power Diverted: Turrets',
        ability: ability(
          'While you have exactly 1 disarm token, you can still perform primary attacks at range 1.',
          'After you gain a disarm token, you may flip this card.',
        ),
      },
      {
        title: 'Power Diverted: Ordnance',
        ability: ability(
          'While you have exactly 1 disarm token, you can still perform [Torpedo] and [Missile] attacks against enemies you have locked. If you do, during the Modify Dice step, you can only modify your dice by spending your lock.',
          'After you gain a disarm token, you may flip this card.',
        ),
      },
    ],
  },
};

// Existing configurations the card says also fit the First Order TIE/rb Heavy.
const EXTEND_TO_FIRST_ORDER = ['targetassistmgk300', 'maneuverassistmgk300'];

const main = async () => {
  const points = argument('points');
  const out = argument('out');
  const shouldApply = process.argv.includes('--apply');
  const shouldRollback = process.argv.includes('--rollback');
  if (!points || !out) throw new Error('Usage: --points <dir> --out <report.md> [--apply]');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

  const sql = postgres(process.env.DATABASE_URL, {
    max: 1,
    ...(shouldApply ? {} : { connection: { default_transaction_read_only: true } }),
  });
  if (!shouldApply) {
    const [{ transaction_read_only }] = await sql`show transaction_read_only`;
    if (transaction_read_only !== 'on') throw new Error('Connection is not read-only, aborting');
  }

  const filePilots = new Map<string, Json>();
  for (const key of new Set(PILOTS.map(pilot => FACTION_KEYS[pilot.faction]))) {
    for (const group of Object.values<Record<string, Json>>(readJson(`${points}/${key}.json`))) {
      for (const [xws, data] of Object.entries(group)) filePilots.set(`${key}/${xws}`, data);
    }
  }
  const fileUpgrades = readJson(`${points}/upgrades.json`) as Record<string, Json>;

  const liveShips = await sql`select "Id", "Faction", "Xws", "Ffg" from "Ships" where "Ruleset" = ${RULESET}`;
  const livePilots = await sql`
    select p."Id", p."Xws", s."Faction" from "Pilots" p join "Ships" s on p."ShipId" = s."Id" where s."Ruleset" = ${RULESET}`;
  const liveUpgrades = await sql`select "Id", "Xws", "Slot", "Sides", "Restrictions" from "GameUpgrades" where "Ruleset" = ${RULESET}`;
  const manifestShips = await sql`
    select "XwsKey", "NumericId" from "ManifestEntries" where "Ruleset" = ${RULESET} and "EntityType" = 'ship'`;

  const shipKey = (faction: string, xws: string) => `${faction}/${xws}`;
  const shipIds = new Map<string, string>(liveShips.map(row => [shipKey(row.Faction, row.Xws), row.Id as string]));
  const pilotIds = new Map<string, string>(livePilots.map(row => [`${row.Faction}/${row.Xws}`, row.Id as string]));
  const upgradeRows = new Map(liveUpgrades.map(row => [row.Xws as string, row]));

  const newShips = SHIPS.filter(ship => !shipIds.has(shipKey(ship.faction, ship.xws)));
  const pilotXws = (pilot: PilotSpec) => pilot.xws ?? pilot.pointsXws;
  const newPilots = PILOTS.filter(pilot => !pilotIds.has(`${pilot.faction}/${pilotXws(pilot)}`));
  const updatedPilots = PILOTS.filter(pilot => pilotIds.has(`${pilot.faction}/${pilotXws(pilot)}`));

  for (const pilot of PILOTS) {
    if (!filePilots.has(`${FACTION_KEYS[pilot.faction]}/${pilot.pointsXws}`)) {
      throw new Error(`${pilot.pointsXws} is not in the ${pilot.faction} points file`);
    }
    const known = shipIds.has(shipKey(pilot.faction, pilot.shipXws)) || SHIPS.some(ship => ship.faction === pilot.faction && ship.xws === pilot.shipXws);
    if (!known) throw new Error(`No ship ${pilot.shipXws} for ${pilot.pointsXws}`);
  }
  for (const xws of [...Object.keys(UPGRADES), ...EXTEND_TO_FIRST_ORDER]) {
    if (!upgradeRows.has(xws)) throw new Error(`Upgrade ${xws} is not in the database`);
  }

  const pilotRow = (pilot: PilotSpec) => {
    const data = filePilots.get(`${FACTION_KEYS[pilot.faction]}/${pilot.pointsXws}`)!;
    return {
      Name: data.name as string,
      Caption: pilot.caption ?? null,
      Cost: data.cost as number,
      Loadout: data.loadout as number,
      Initiative: pilot.initiative,
      Limited: data.limited as number,
      Ability: pilot.ability ?? null,
      Text: pilot.text ?? null,
      Slots: normalizeSlots(data.slots),
      ShipActions: pilot.shipActions ?? null,
      ShipAbility: pilot.shipAbility ?? null,
      Charges: pilot.charges ?? null,
      Standard: yes(data.standard),
      Extended: yes(data.extended),
      Epic: yes(data.epic),
      Keywords: orNull(data.keywords),
      Restricted: data.restricted > 0 ? (data.restricted as number) : null,
    };
  };

  const upgradeSides = (xws: string, spec: UpgradeSpec) => {
    const live = upgradeRows.get(xws)!;
    const points = fileUpgrades[xws];
    const type = (live.Sides as Json[])[0].type as string;
    const ffg = (live.Sides as Json[])[0].ffg as number | undefined;
    const slots = points.slots as string[];
    const base = (side: Json, index: number) => ({
      ...(index === 0 && ffg !== undefined ? { ffg } : {}),
      type,
      slots,
      title: side.title,
      ability: side.ability,
      ...(spec.grants && index === 0 ? { grants: spec.grants } : {}),
      ...(spec.actions && index === 0 ? { actions: spec.actions } : {}),
      ...(spec.charges && index === 0 ? { charges: spec.charges } : {}),
    });
    if (spec.sides) return spec.sides.map(base);
    const text = Array.isArray(spec.ability) ? ability(...spec.ability) : spec.ability;
    return [base({ title: (live.Sides as Json[])[0].title, ability: text }, 0)];
  };

  const lines = [
    `# XWA Special Operatives pack, ${shouldApply ? 'applied' : 'dry run'}`,
    `## New ships (${newShips.length})\n\n${newShips.map(s => `- ${s.faction}: ${s.name} (${s.xws})`).join('\n') || 'None'}`,
    `## New pilots (${newPilots.length})\n\n${newPilots.map(p => `- ${p.faction}/${pilotXws(p)} on ${p.shipXws}, cost ${pilotRow(p).Cost}, I${p.initiative}`).join('\n') || 'None'}`,
    `## Filled in pilot stubs (${updatedPilots.length})\n\n${updatedPilots.map(p => `- ${p.faction}/${pilotXws(p)}`).join('\n') || 'None'}`,
    `## Filled in upgrade stubs (${Object.keys(UPGRADES).length})\n\n${Object.keys(UPGRADES).map(xws => `- ${xws}`).join('\n')}`,
    `## Restrictions extended to the First Order TIE/rb Heavy\n\n${EXTEND_TO_FIRST_ORDER.map(xws => `- ${xws}`).join('\n')}`,
  ];
  fs.writeFileSync(out, `${lines.join('\n\n')}\n`);
  console.log(
    `Report written to ${out}: ${newShips.length} ships, ${newPilots.length} new pilots, ${updatedPilots.length} pilot stubs, ${Object.keys(UPGRADES).length} upgrades.`,
  );

  if (shouldApply) {
    const now = new Date().toISOString();
    await sql.begin(async tx => {
      const json = (value: unknown) => (value == null ? null : tx.json(value as any));
      // Above every ID in use, including the fallback manifest bundled with the apps.
      const [{ highest }] = await tx`
        select greatest(
          (select max("NumericId") from "ManifestEntries" where "Ruleset" = ${RULESET}),
          (select max(p."Ffg") from "Pilots" p join "Ships" s on p."ShipId" = s."Id" where s."Ruleset" = ${RULESET}),
          (select max((side->>'ffg')::int) from "GameUpgrades" u, jsonb_array_elements(u."Sides") side
            where u."Ruleset" = ${RULESET})
        ) as highest`;
      let next = highest + 1;

      // One manifest entry per ship xws, shared by the factions that fly it.
      const shipManifest = new Map<string, number>(manifestShips.map(row => [row.XwsKey as string, row.NumericId as number]));
      for (const ship of newShips) {
        let id = shipManifest.get(ship.xws);
        if (id === undefined) {
          id = next++;
          shipManifest.set(ship.xws, id);
          await tx`
            insert into "ManifestEntries" ("Id", "Ruleset", "NumericId", "XwsKey", "EntityType")
            values (${v4()}, ${RULESET}, ${id}, ${ship.xws}, ${'ship'})`;
        }
        const shipId = v4();
        shipIds.set(shipKey(ship.faction, ship.xws), shipId);
        await tx`
          insert into "Ships" ${tx({
            Id: shipId,
            Ruleset: RULESET,
            Faction: ship.faction,
            Xws: ship.xws,
            Name: ship.name,
            Size: ship.size,
            Dial: json(ship.dial),
            DialCodes: json(ship.dialCodes),
            Stats: json(ship.stats),
            Actions: json(ship.actions),
            Ability: json(ship.ability),
            Ffg: id,
            Icon: ship.icon,
            UpdatedAt: now,
          })}`;
      }

      for (const pilot of newPilots) {
        const id = next++;
        const row = pilotRow(pilot);
        await tx`
          insert into "Pilots" ${tx({
            Id: v4(),
            ShipId: shipIds.get(shipKey(pilot.faction, pilot.shipXws))!,
            Xws: pilotXws(pilot),
            Name: row.Name,
            Caption: row.Caption,
            Cost: row.Cost,
            Loadout: row.Loadout,
            Initiative: row.Initiative,
            Limited: row.Limited,
            Ability: row.Ability,
            Text: row.Text,
            Slots: json(row.Slots),
            Conditions: null,
            ShipActions: json(row.ShipActions),
            ShipAbility: json(row.ShipAbility),
            Force: null,
            Charges: json(row.Charges),
            Standard: row.Standard,
            Extended: row.Extended,
            Epic: row.Epic,
            Keywords: json(row.Keywords),
            Image: null,
            Artwork: null,
            StandardLoadout: null,
            PilotStats: null,
            Ffg: id,
            Engagement: null,
            Restricted: row.Restricted,
            UpdatedAt: now,
          })}`;
        await tx`
          insert into "ManifestEntries" ("Id", "Ruleset", "NumericId", "XwsKey", "EntityType")
          values (${v4()}, ${RULESET}, ${id}, ${pilotXws(pilot)}, ${'pilot'})`;
      }

      for (const pilot of updatedPilots) {
        const row = pilotRow(pilot);
        await tx`
          update "Pilots" set
            "Caption" = ${row.Caption},
            "Initiative" = ${row.Initiative},
            "Ability" = ${row.Ability},
            "Text" = ${row.Text},
            "Slots" = ${json(row.Slots)},
            "ShipActions" = ${json(row.ShipActions)},
            "ShipAbility" = ${json(row.ShipAbility)},
            "Charges" = ${json(row.Charges)},
            "UpdatedAt" = ${now}
          where "Id" = ${pilotIds.get(`${pilot.faction}/${pilotXws(pilot)}`)!}`;
      }

      for (const [xws, spec] of Object.entries(UPGRADES)) {
        await tx`
          update "GameUpgrades" set
            "Sides" = ${json(upgradeSides(xws, spec))},
            "Restrictions" = ${json(spec.restrictions)},
            "UpdatedAt" = ${now}
          where "Ruleset" = ${RULESET} and "Xws" = ${xws}`;
      }

      for (const xws of EXTEND_TO_FIRST_ORDER) {
        const live = upgradeRows.get(xws)!;
        const restrictions = (live.Restrictions as Json[]).map(restriction =>
          restriction.chassis?.includes('tierbheavy') && !restriction.chassis.includes('firstordertierbheavy')
            ? { ...restriction, chassis: [...restriction.chassis, 'firstordertierbheavy'] }
            : restriction,
        );
        await tx`
          update "GameUpgrades" set "Restrictions" = ${json(restrictions)}, "UpdatedAt" = ${now}
          where "Ruleset" = ${RULESET} and "Xws" = ${xws}`;
      }
      if (shouldRollback) throw new Error('rollback');
    }).catch(error => {
      if (!(shouldRollback && error.message === 'rollback')) throw error;
    });

    if (shouldRollback) {
      console.log('All statements ran, then were rolled back');
    } else {
      console.log('Applied');
      const { computeAndUpdateVersion } = await import('../helpers/versionHash');
      console.log(`${RULESET} version hash: ${await computeAndUpdateVersion(RULESET)}`);
    }
  }

  await sql.end();
  process.exit(0);
};

main().catch(error => {
  console.error(error);
  process.exit(1);
});
