/**
 * One-off: sets XWA pilot cost/loadout and upgrade cost from an XWA points release (the
 * `50P22` folder: <faction>.json and upgrades.json), after sync:xwa --baseline replaced the live
 * points with the 4.0 values.
 *
 * Rows that are not in the points files go back to the value they had before the sync, taken from
 * the sync's report.md.backup.json. Nothing else is touched, and a row changed since the plan was
 * made rolls the whole run back. Without --apply it only reports, over a read-only connection.
 *
 * Usage (from apps/web):
 *   bun run src/server/scripts/apply-xwa-points.ts --points ~/Downloads/50P22 --backup report.md.backup.json --out points-report.md [--apply]
 */

import fs from 'fs';
import postgres from 'postgres';

const RULESET = 'xwa';
const FACTIONS = [
  'firstorder',
  'galacticempire',
  'galacticrepublic',
  'rebelalliance',
  'resistance',
  'scumandvillainy',
  'separatistalliance',
];

type Change = { table: 'Pilots' | 'GameUpgrades'; rowId: string; label: string; column: string; live: unknown; next: unknown; source: string };

const argument = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const factionKey = (faction: string) => faction.toLowerCase().replace(/[^a-z]/g, '');
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const main = async () => {
  const points = argument('points');
  const backupFile = argument('backup');
  const out = argument('out');
  const shouldApply = process.argv.includes('--apply');
  if (!points || !backupFile || !out) throw new Error('Usage: --points <dir> --backup <file> --out <report.md> [--apply]');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

  const pilotPoints = new Map<string, { cost: number; loadout: number }>();
  for (const faction of FACTIONS) {
    for (const pilots of Object.values<Record<string, any>>(readJson(`${points}/${faction}.json`))) {
      for (const [xws, pilot] of Object.entries(pilots)) {
        const key = `${faction}/${xws}`;
        if (pilotPoints.has(key)) throw new Error(`${key} is in the points files twice`);
        pilotPoints.set(key, { cost: pilot.cost, loadout: pilot.loadout });
      }
    }
  }
  const upgradePoints = new Map<string, number>(
    Object.entries<any>(readJson(`${points}/upgrades.json`)).map(([xws, upgrade]) => [xws, upgrade.cost]),
  );

  // What the sync replaced, by `<entity> <id>` and column.
  const before = new Map<string, unknown>();
  for (const row of readJson(backupFile)) {
    for (const change of row.apply) before.set(`${row.entity} ${row.id} ${change.field}`, change.live);
  }

  const sql = postgres(process.env.DATABASE_URL, {
    max: 1,
    ...(shouldApply ? {} : { connection: { default_transaction_read_only: true } }),
  });
  if (!shouldApply) {
    const [{ transaction_read_only }] = await sql`show transaction_read_only`;
    if (transaction_read_only !== 'on') throw new Error('Connection is not read-only, aborting');
  }

  const pilots = await sql`
    select p."Id", p."Xws", p."Cost", p."Loadout", s."Faction"
    from "Pilots" p join "Ships" s on p."ShipId" = s."Id" where s."Ruleset" = ${RULESET}`;
  const upgrades = await sql`select "Id", "Slot", "Xws", "Cost" from "GameUpgrades" where "Ruleset" = ${RULESET}`;

  const changes: Change[] = [];
  const notInFiles: string[] = [];
  const seenPilots = new Set<string>();
  const seenUpgrades = new Set<string>();

  for (const row of pilots) {
    const id = `${factionKey(row.Faction)}/${row.Xws}`;
    seenPilots.add(id);
    const target = pilotPoints.get(id);
    for (const [column, field] of [['Cost', 'cost'], ['Loadout', 'loadout']] as const) {
      const key = `pilot ${id} ${column}`;
      const [next, source] = target
        ? [target[field], 'points file']
        : before.has(key)
          ? [before.get(key), 'before sync']
          : [undefined, ''];
      if (!target) notInFiles.push(`pilot ${id}`);
      if (next !== undefined && !same(row[column], next)) {
        changes.push({ table: 'Pilots', rowId: row.Id, label: id, column, live: row[column], next, source });
      }
    }
  }

  for (const row of upgrades) {
    const id = `${row.Slot}/${row.Xws}`;
    seenUpgrades.add(row.Xws);
    const cost = upgradePoints.get(row.Xws);
    const key = `upgrade ${id} Cost`;
    const [next, source] =
      cost !== undefined ? [{ value: cost }, 'points file'] : before.has(key) ? [before.get(key), 'before sync'] : [undefined, ''];
    if (cost === undefined) notInFiles.push(`upgrade ${id}`);
    if (next !== undefined && !same(row.Cost, next)) {
      changes.push({ table: 'GameUpgrades', rowId: row.Id, label: id, column: 'Cost', live: row.Cost, next, source });
    }
  }

  const missingFromDb = [
    ...[...pilotPoints.keys()].filter(key => !seenPilots.has(key)).map(key => `pilot ${key}`),
    ...[...upgradePoints.keys()].filter(xws => !seenUpgrades.has(xws)).map(xws => `upgrade ${xws}`),
  ];

  const summary = new Map<string, number>();
  for (const change of changes) {
    const key = `${change.table}.${change.column} from ${change.source}`;
    summary.set(key, (summary.get(key) ?? 0) + 1);
  }
  const show = (value: unknown) => JSON.stringify(value) ?? 'none';
  fs.writeFileSync(
    out,
    [
      `# XWA points, ${shouldApply ? 'applied' : 'dry run'}`,
      `## Summary\n\n${[...summary].map(([key, count]) => `- ${key}: ${count}`).join('\n') || 'None'}`,
      `## In the points files, not in the live database (not applied)\n\n${missingFromDb.map(item => `- ${item}`).join('\n') || 'None'}`,
      `## In the live database, not in the points files (left as before the sync, or untouched)\n\n${[...new Set(notInFiles)].map(item => `- ${item}`).join('\n') || 'None'}`,
      `## Changes\n\n${changes.map(c => `- ${c.table} ${c.label} \`${c.column}\`: ${show(c.live)} -> ${show(c.next)} (${c.source})`).join('\n') || 'None'}`,
    ].join('\n\n') + '\n',
  );
  console.log(`Report written to ${out}: ${changes.length} changes, ${missingFromDb.length} not in the database.`);

  if (shouldApply) {
    fs.writeFileSync(`${out}.backup.json`, JSON.stringify(changes));
    const now = new Date().toISOString();
    await sql.begin(async tx => {
      for (const change of changes) {
        const [current] = await tx`select ${tx(change.column)} as value from ${tx(change.table)} where "Id" = ${change.rowId} for update`;
        if (!current || !same(current.value, change.live)) {
          throw new Error(`${change.table} ${change.label} ${change.column} changed while running, nothing was applied`);
        }
        const value = change.table === 'GameUpgrades' && change.next !== null ? tx.json(change.next as any) : change.next;
        const result = await tx`
          update ${tx(change.table)} set ${tx(change.column)} = ${value as any}, "UpdatedAt" = ${now} where "Id" = ${change.rowId}`;
        if (result.count !== 1) throw new Error(`${change.table} ${change.label}: updated ${result.count} rows`);
      }
    });
    console.log(`Applied, previous values are in ${out}.backup.json`);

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
