/**
 * One-off: undoes the legality damage from the first `sync:xwa --baseline` run (20 Dec 2026), and makes
 * the Firespray titles pilot-bound and Intimidation limited-only.
 *
 * - The baseline sync replaced hand-curated XWA values with upstream xwing-data2 4.0, which still has AMG-era
 *   legality. Its backup (`report.md.backup.json`) holds the values from before. A field is restored only if it
 *   still holds exactly the value the sync wrote, so anything edited in admin since then is kept.
 * - Only legality fields are restored: format flags, limits, epic initiatives, keywords, slots and restrictions.
 *   Changes that only reorder a list are skipped. The sync's content fixes (text, stats, dials, attacks) stay.
 * - Slave I, Marauder and Andrasta used `character`, which any matching pilot or crew in the squad satisfies.
 *   They now use `pilot`, which only the equipped ship's pilot satisfies.
 * - Intimidation gets a `limited` restriction (equipped ship's pilot must be limited).
 *
 * Usage (from apps/web):
 *   bun run src/server/scripts/restore-xwa-legality.ts --backup report.md.backup.json --out legality-report.md [--apply [--rollback]]
 *
 * --rollback runs every statement of --apply and then undoes them, to check the writes without changing anything.
 */

import fs from 'fs';
import postgres from 'postgres';
import { isSame } from './sync/normalize';

const RULESET = 'xwa';

type Json = Record<string, any>;
type BackupRow = { entity: string; id: string; rowId: string; apply: { field: string; live?: unknown; next: unknown }[] };

const LEGALITY_FIELDS: Record<string, string[]> = {
  pilot: ['Standard', 'Extended', 'Epic', 'Limited', 'Initiative', 'Keywords', 'Slots'],
  upgrade: ['Standard', 'Extended', 'Epic', 'Limited', 'Standarized', 'Restrictions', 'Sides[].slots', 'Sides[].restrictions'],
};
const LIST_FIELDS = ['Slots', 'Keywords', 'Restrictions', 'Sides[].slots'];

const PILOT_BOUND_TITLES: Record<string, string[]> = {
  slavei: ['Boba Fett', 'Jango Fett'],
  'slavei-swz82': ['Boba Fett', 'Aurra Sing', 'Hondo Ohnaka', 'Zam Wesell', 'Jango Fett'],
  marauder: ['Kath Scarlet'],
  andrasta: ['Emon Azzameen'],
};
const LIMITED_ONLY = ['intimidation'];

const argument = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

const sidePath = (field: string) => field.match(/^Sides\[(\d+)\]\.(\w+)$/);
const fieldKind = (field: string) => (sidePath(field) ? `Sides[].${sidePath(field)![2]}` : field);

const getField = (row: Json, field: string) => {
  const side = sidePath(field);
  return side ? (row.Sides as Json[])?.[Number(side[1])]?.[side[2]] : row[field];
};

/** Same items in another order, which only changes display order. */
const onlyReordered = (a: unknown, b: unknown) => {
  const sorted = (value: unknown) => ((value as unknown[]) ?? []).map(item => JSON.stringify(item)).sort();
  return isSame(sorted(a), sorted(b));
};

type Change = { entity: string; id: string; rowId: string; field: string; from: unknown; to: unknown };

const main = async () => {
  const backup = argument('backup');
  const out = argument('out');
  const shouldApply = process.argv.includes('--apply');
  const shouldRollback = process.argv.includes('--rollback');
  if (!backup || !out) throw new Error('Usage: --backup <report.md.backup.json> --out <report.md> [--apply [--rollback]]');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

  const sql = postgres(process.env.DATABASE_URL, {
    max: 1,
    ...(shouldApply ? {} : { connection: { default_transaction_read_only: true } }),
  });
  if (!shouldApply) {
    const [{ transaction_read_only }] = await sql`show transaction_read_only`;
    if (transaction_read_only !== 'on') throw new Error('Connection is not read-only, aborting');
  }

  const loadRows = async (db: typeof sql) => {
    const pilots = await db`
      select p.* from "Pilots" p join "Ships" s on p."ShipId" = s."Id" where s."Ruleset" = ${RULESET}`;
    const upgrades = await db`select * from "GameUpgrades" where "Ruleset" = ${RULESET}`;
    return new Map<string, Json>([
      ...pilots.map(row => [`pilot/${row.Id}`, row] as [string, Json]),
      ...upgrades.map(row => [`upgrade/${row.Id}`, row] as [string, Json]),
    ]);
  };

  const planRestores = (rows: Map<string, Json>) => {
    const restores: Change[] = [];
    const editedSince: Change[] = [];
    for (const entry of JSON.parse(fs.readFileSync(backup, 'utf8')) as BackupRow[]) {
      const fields = LEGALITY_FIELDS[entry.entity];
      const row = rows.get(`${entry.entity}/${entry.rowId}`);
      if (!fields || !row) continue;
      for (const change of entry.apply) {
        const kind = fieldKind(change.field);
        if (!fields.includes(kind)) continue;
        const before = change.live ?? null;
        if (LIST_FIELDS.includes(kind) && onlyReordered(before, change.next)) continue;
        const current = getField(row, change.field);
        const item = { entity: entry.entity, id: entry.id, rowId: entry.rowId, field: change.field, from: current, to: before };
        if (isSame(current, change.next)) restores.push(item);
        else if (!isSame(current, before) && !(LIST_FIELDS.includes(kind) && onlyReordered(current, before))) {
          editedSince.push(item);
        }
      }
    }
    return { restores, editedSince };
  };

  const planRestrictions = (rows: Map<string, Json>) => {
    const upgrades = [...rows.values()].filter(row => row.Slot !== undefined);
    const changes: { xws: string; rowId: string; from: Json[] | null; to: Json[] }[] = [];
    for (const [xws, names] of Object.entries(PILOT_BOUND_TITLES)) {
      const row = upgrades.find(upgrade => upgrade.Xws === xws);
      if (!row) throw new Error(`Title ${xws} not found`);
      const to = ((row.Restrictions as Json[]) ?? [])
        .filter(group => !group.character && !group.pilot)
        .concat([{ pilot: names }]);
      if (!isSame(row.Restrictions, to)) changes.push({ xws, rowId: row.Id, from: row.Restrictions, to });
    }
    for (const xws of LIMITED_ONLY) {
      const row = upgrades.find(upgrade => upgrade.Xws === xws);
      if (!row) throw new Error(`Upgrade ${xws} not found`);
      const current = (row.Restrictions as Json[]) ?? [];
      if (current.some(group => group.limited)) continue;
      changes.push({ xws, rowId: row.Id, from: row.Restrictions, to: [...current, { limited: true }] });
    }
    return changes;
  };

  const { restores, editedSince } = planRestores(await loadRows(sql));
  const restrictionChanges = planRestrictions(await loadRows(sql));

  const show = (value: unknown) => `\`${JSON.stringify(value)}\``;
  const lines = [
    `# XWA legality restore, ${shouldApply ? (shouldRollback ? 'rollback test' : 'applied') : 'dry run'}`,
    `## Restored to the value from before the 4.0 baseline sync (${restores.length})\n\n${restores.map(c => `- ${c.entity} ${c.id} ${c.field}: ${show(c.from)} → ${show(c.to)}`).join('\n') || 'None'}`,
    `## Restrictions (${restrictionChanges.length})\n\n${restrictionChanges.map(c => `- ${c.xws}: ${show(c.from)} → ${show(c.to)}`).join('\n') || 'None'}`,
    `## Changed in admin since the sync, kept as they are (${editedSince.length})\n\n${editedSince.map(c => `- ${c.entity} ${c.id} ${c.field}: now ${show(c.from)}, before the sync ${show(c.to)}`).join('\n') || 'None'}`,
  ];
  fs.writeFileSync(out, `${lines.join('\n\n')}\n`);
  console.log(
    `Report written to ${out}: ${restores.length} fields to restore, ${restrictionChanges.length} restriction changes, ${editedSince.length} edited since and kept.`,
  );

  if (shouldApply) {
    const now = new Date().toISOString();
    await sql
      .begin(async tx => {
        // Plan again inside the transaction, so an admin edit made since the dry run is never overwritten.
        const rows = await loadRows(tx as unknown as typeof sql);
        const planned = planRestores(rows);
        if (planned.restores.length !== restores.length) throw new Error('Data changed since the report, run again');

        const updates = new Map<string, Json>();
        for (const change of planned.restores) {
          const key = `${change.entity}/${change.rowId}`;
          const row = updates.get(key) ?? structuredClone(rows.get(key)!);
          const side = sidePath(change.field);
          if (side) {
            if (change.to == null) delete row.Sides[Number(side[1])][side[2]];
            else row.Sides[Number(side[1])][side[2]] = change.to;
          } else {
            row[change.field] = change.to;
          }
          updates.set(key, row);
        }

        const json = (value: unknown) => (value == null ? null : tx.json(value as any));
        for (const [key, row] of updates) {
          if (key.startsWith('pilot/')) {
            await tx`
              update "Pilots" set
                "Standard" = ${row.Standard}, "Extended" = ${row.Extended}, "Epic" = ${row.Epic},
                "Limited" = ${row.Limited}, "Initiative" = ${row.Initiative},
                "Keywords" = ${json(row.Keywords)}, "Slots" = ${json(row.Slots)}, "UpdatedAt" = ${now}
              where "Id" = ${row.Id}`;
          } else {
            await tx`
              update "GameUpgrades" set
                "Standard" = ${row.Standard}, "Extended" = ${row.Extended}, "Epic" = ${row.Epic},
                "Limited" = ${row.Limited}, "Standarized" = ${row.Standarized},
                "Restrictions" = ${json(row.Restrictions)}, "Sides" = ${json(row.Sides)}, "UpdatedAt" = ${now}
              where "Id" = ${row.Id}`;
          }
        }

        // After the restores, since titles and Intimidation may have been among them.
        for (const change of planRestrictions(await loadRows(tx as unknown as typeof sql))) {
          await tx`
            update "GameUpgrades" set "Restrictions" = ${json(change.to)}, "UpdatedAt" = ${now}
            where "Id" = ${change.rowId}`;
        }
        if (shouldRollback) throw new Error('rollback');
      })
      .catch(error => {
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
