/**
 * One-off: adds the XWA cards that are in the 50P22 points files (and in upstream 4.0) but not in
 * the live database. Without --apply it only reports, over a read-only connection.
 *
 * - Pilots and conditions that exist in xwing-data2 4.0 are added with their full upstream data.
 * - Everything else only exists in the points files, which have no ability text, upgrade sides,
 *   images or initiative. Those are added as stubs for the admin UI to fill in: Initiative is 0,
 *   ability, text, image and artwork are empty, and an upgrade gets one side holding only its name.
 * - Pilots go on the ship their siblings in the points file are on, or the ship with the same name.
 *   Pilots without a ship, and misspelled xws in the points files, are reported and skipped.
 * - Cost and loadout always come from the points files. New rows get manifest entries above every
 *   ID in use, and the same number as Ffg, like add-legacy-3.12.0-rows.ts.
 *
 * Usage (from apps/web):
 *   bun run src/server/scripts/add-xwa-new-cards.ts --points ~/Downloads/50P22 --out new-cards-report.md [--apply]
 */

import fs from 'fs';
import postgres from 'postgres';
import { v4 } from 'uuid';
import { normalizeCondition, normalizePilot } from './sync/normalize';

const RULESET = 'xwa';
const REF = '4.0';
const BASE = `https://raw.githubusercontent.com/gregkash16/xwing-data2/${REF}/`;
const FACTIONS = [
  'firstorder',
  'galacticempire',
  'galacticrepublic',
  'rebelalliance',
  'resistance',
  'scumandvillainy',
  'separatistalliance',
];

/** Points file entries that look like misspelled xws, so adding them would leave a wrong ID in saved lists. */
const SUSPECT_XWS: Record<string, string> = {
  'rebelalliance/raymustantilles-epicsl-rebelalliance': 'live has raymusantilles-epicsl-rebelalliance',
  'galacticempire/hansolo-spespecialoperatives': 'probably hansolo-specialoperatives',
};

type NewPilot = {
  faction: string;
  xws: string;
  shipId: string;
  shipLabel: string;
  row: Record<string, any>;
  source: 'upstream' | 'stub';
};
type NewUpgrade = { xws: string; slot: string; row: Record<string, any> };

const argument = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const letters = (value: string) => value.toLowerCase().replace(/[^a-z]/g, '');
const orNull = (list: unknown[] | undefined) => (list && list.length > 0 ? list : null);
const yes = (value: unknown) => value === true || value === 'Yes';

const fetchJson = async (path: string) => {
  const response = await fetch(BASE + path);
  if (!response.ok) throw new Error(`${response.status} fetching ${path}`);
  return response.json() as Promise<any>;
};

const main = async () => {
  const points = argument('points');
  const out = argument('out');
  const shouldApply = process.argv.includes('--apply');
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

  const ships = await sql`select "Id", "Faction", "Xws", "Name" from "Ships" where "Ruleset" = ${RULESET}`;
  const livePilots = await sql`
    select p."Xws", s."Id" as "ShipId", s."Faction" from "Pilots" p join "Ships" s on p."ShipId" = s."Id"
    where s."Ruleset" = ${RULESET}`;
  const liveUpgrades = await sql`select "Xws", "Slot" from "GameUpgrades" where "Ruleset" = ${RULESET}`;
  const liveConditions = await sql`select "Xws" from "GameConditions" where "Ruleset" = ${RULESET}`;

  const livePilotKeys = new Set(livePilots.map(row => `${letters(row.Faction)}/${row.Xws}`));
  const liveUpgradeXws = new Set(liveUpgrades.map(row => row.Xws as string));
  const liveConditionXws = new Set(liveConditions.map(row => row.Xws as string));
  const knownSlots = new Set(liveUpgrades.map(row => row.Slot as string));
  const shipByXws = new Map(ships.map(row => [`${letters(row.Faction)}/${row.Xws}`, row]));
  const shipByName = new Map(ships.map(row => [`${letters(row.Faction)}/${letters(row.Name)}`, row]));
  const shipByPilot = new Map(livePilots.map(row => [`${letters(row.Faction)}/${row.Xws}`, row.ShipId as string]));
  const shipLabel = (shipId: string) => {
    const ship = ships.find(row => row.Id === shipId)!;
    return `${ship.Faction} ${ship.Name}`;
  };

  // Points files, with the ship group each pilot is listed under.
  const filePilots = new Map<string, { group: string; data: any }>();
  for (const faction of FACTIONS) {
    for (const [group, pilots] of Object.entries<Record<string, any>>(readJson(`${points}/${faction}.json`))) {
      for (const [xws, data] of Object.entries(pilots)) filePilots.set(`${faction}/${xws}`, { group, data });
    }
  }
  const fileUpgrades = readJson(`${points}/upgrades.json`) as Record<string, any>;

  // Upstream 4.0: what the live database doesn't have yet.
  const manifest = await fetchJson('data/manifest.json');
  const upstreamPilots = new Map<string, { shipXws: string; raw: any }>();
  for (const { faction, ships: files } of manifest.pilots) {
    const loaded: { url: string; ship: any }[] = [];
    for (const url of files) loaded.push({ url, ship: await fetchJson(url) });
    for (const { url, ship } of loaded) {
      const collides = loaded.filter(file => file.ship.xws === ship.xws).length > 1;
      const shipXws = collides ? url.split('/').pop()!.replace('.json', '').replaceAll('-', '') : ship.xws;
      for (const pilot of ship.pilots) upstreamPilots.set(`${faction}/${pilot.xws}`, { shipXws, raw: pilot });
    }
  }
  const upstreamConditions: any[] = [];
  for (const url of [manifest.conditions].flat()) upstreamConditions.push(...(await fetchJson(url)));

  const skipped: string[] = [];
  const newPilots: NewPilot[] = [];
  const wanted = new Set([
    ...[...filePilots.keys()].filter(key => !livePilotKeys.has(key)),
    ...[...upstreamPilots.keys()].filter(key => !livePilotKeys.has(key)),
  ]);

  for (const key of wanted) {
    const [faction, xws] = key.split('/');
    const file = filePilots.get(key);
    const upstream = upstreamPilots.get(key);
    if (SUSPECT_XWS[key]) {
      skipped.push(`pilot ${key}: ${SUSPECT_XWS[key]}`);
      continue;
    }

    let shipId: string | undefined = upstream ? shipByXws.get(`${faction}/${upstream.shipXws}`)?.Id : undefined;
    if (!shipId && file) {
      const sibling = [...filePilots].find(
        ([other, value]) => other.startsWith(`${faction}/`) && value.group === file.group && shipByPilot.has(other),
      );
      shipId = sibling ? shipByPilot.get(sibling[0]) : shipByName.get(`${faction}/${letters(file.group)}`)?.Id;
    }
    if (!shipId) {
      skipped.push(`pilot ${key}: no ship for "${file?.group ?? upstream?.shipXws}"`);
      continue;
    }

    let row: Record<string, any>;
    if (upstream) {
      row = normalizePilot(upstream.raw);
      if (file) Object.assign(row, { Cost: file.data.cost, Loadout: file.data.loadout });
    } else {
      const data = file!.data;
      row = {
        Name: data.name,
        Caption: data.subtitle || null,
        Cost: data.cost,
        Loadout: data.loadout,
        Initiative: 0,
        Limited: data.limited,
        Ability: null,
        Text: null,
        Slots: orNull(data.slots),
        Conditions: null,
        ShipActions: null,
        ShipAbility: null,
        Force: null,
        Charges: null,
        Standard: yes(data.standard),
        Extended: yes(data.extended),
        Epic: yes(data.epic),
        Keywords: orNull(data.keywords),
        Image: null,
        Artwork: null,
        StandardLoadout: null,
        PilotStats: null,
        Engagement: null,
        Restricted: data.restricted > 0 ? data.restricted : null,
      };
    }
    newPilots.push({ faction, xws, shipId, shipLabel: shipLabel(shipId), row, source: upstream ? 'upstream' : 'stub' });
  }

  const newUpgrades: NewUpgrade[] = [];
  for (const [xws, data] of Object.entries<any>(fileUpgrades)) {
    if (liveUpgradeXws.has(xws)) continue;
    const slot = letters(data.slots?.[0] ?? '');
    if (!knownSlots.has(slot)) {
      skipped.push(`upgrade ${xws}: unknown slot "${data.slots?.[0]}"`);
      continue;
    }
    newUpgrades.push({
      xws,
      slot,
      row: {
        Limited: data.limited,
        Cost: { value: data.cost },
        Sides: [{ type: data.slots[0], slots: data.slots, title: data.name, ability: '' }],
        Restrictions: orNull(data.restrictions),
        Standard: yes(data.standard),
        Extended: yes(data.extended),
        Epic: yes(data.epic),
        Restricted: data.restricted > 0 ? data.restricted : null,
      },
    });
  }

  const newConditions = upstreamConditions.filter(condition => !liveConditionXws.has(condition.xws));

  const lines = [
    `# XWA new cards, ${shouldApply ? 'applied' : 'dry run'}`,
    `## Pilots (${newPilots.length})\n\n${newPilots.map(p => `- ${p.faction}/${p.xws} on ${p.shipLabel}, cost ${p.row.Cost}, loadout ${p.row.Loadout ?? 'none'} (${p.source === 'upstream' ? 'full upstream data' : 'stub, Initiative 0'})`).join('\n') || 'None'}`,
    `## Upgrades (${newUpgrades.length}, stubs)\n\n${newUpgrades.map(u => `- ${u.slot}/${u.xws}, cost ${u.row.Cost.value}`).join('\n') || 'None'}`,
    `## Conditions (${newConditions.length})\n\n${newConditions.map(c => `- ${c.xws}`).join('\n') || 'None'}`,
    `## Skipped\n\n${skipped.map(item => `- ${item}`).join('\n') || 'None'}`,
  ];
  fs.writeFileSync(out, `${lines.join('\n\n')}\n`);
  console.log(
    `Report written to ${out}: ${newPilots.length} pilots, ${newUpgrades.length} upgrades, ${newConditions.length} conditions, ${skipped.length} skipped.`,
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

      for (const condition of newConditions) {
        const row = normalizeCondition(condition);
        await tx`
          insert into "GameConditions" ("Id", "Ruleset", "Xws", "Name", "Ability", "Image")
          values (${v4()}, ${RULESET}, ${condition.xws}, ${row.Name}, ${row.Ability}, ${row.Image})`;
      }

      for (const pilot of newPilots) {
        const id = next++;
        const { row } = pilot;
        await tx`
          insert into "Pilots" ${tx({
            Id: v4(),
            ShipId: pilot.shipId,
            Xws: pilot.xws,
            Name: row.Name,
            Caption: row.Caption,
            Cost: row.Cost,
            Loadout: row.Loadout,
            Initiative: row.Initiative,
            Limited: row.Limited,
            Ability: row.Ability,
            Text: row.Text,
            Slots: json(row.Slots),
            Conditions: json(row.Conditions),
            ShipActions: json(row.ShipActions),
            ShipAbility: json(row.ShipAbility),
            Force: json(row.Force),
            Charges: json(row.Charges),
            Standard: row.Standard,
            Extended: row.Extended,
            Epic: row.Epic,
            Keywords: json(row.Keywords),
            Image: row.Image,
            Artwork: row.Artwork,
            StandardLoadout: json(row.StandardLoadout),
            PilotStats: json(row.PilotStats),
            Ffg: id,
            Engagement: row.Engagement,
            Restricted: row.Restricted,
            UpdatedAt: now,
          })}`;
        await tx`
          insert into "ManifestEntries" ("Id", "Ruleset", "NumericId", "XwsKey", "EntityType")
          values (${v4()}, ${RULESET}, ${id}, ${pilot.xws}, ${'pilot'})`;
      }

      for (const upgrade of newUpgrades) {
        const id = next++;
        const { row } = upgrade;
        await tx`
          insert into "GameUpgrades" ${tx({
            Id: v4(),
            Ruleset: RULESET,
            Slot: upgrade.slot,
            Xws: upgrade.xws,
            Limited: row.Limited,
            Cost: json(row.Cost),
            Sides: json(row.Sides.map((side: any) => ({ ffg: id, ...side }))),
            Restrictions: json(row.Restrictions),
            Standard: row.Standard,
            Extended: row.Extended,
            Epic: row.Epic,
            Restricted: row.Restricted,
            UpdatedAt: now,
          })}`;
        await tx`
          insert into "ManifestEntries" ("Id", "Ruleset", "NumericId", "XwsKey", "EntityType")
          values (${v4()}, ${RULESET}, ${id}, ${upgrade.xws}, ${'upgrade'})`;
      }
    });
    console.log('Applied');

    const { computeAndUpdateVersion } = await import('../helpers/versionHash');
    console.log(`${RULESET} version hash: ${await computeAndUpdateVersion(RULESET)}`);
  }

  await sql.end();
  process.exit(0);
};

main().catch(error => {
  console.error(error);
  process.exit(1);
});
