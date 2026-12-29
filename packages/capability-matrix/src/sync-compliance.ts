import { parseDocument, isMap, isScalar } from "yaml";
import type { Pair } from "yaml";
import { findMissingFeatureIds, findUnknownFeatureIds } from "./compliance.js";
import type { RawCompliance } from "./compliance.js";

export interface SyncResult {
  text: string;
  added: string[];
  /** Added IDs whose group has no entry in the file yet. */
  orphans: string[];
  removed: string[];
}

/**
 * Brings an sdk-compliance.yaml in line with the registry: inserts missing
 * IDs as `not_implemented` next to their `area.group.` siblings, appending
 * the ones without a sibling under a comment for manual placement, and
 * deletes IDs the registry no longer has.
 *
 * The YAML document is edited and re-serialized, so the output is always valid
 * YAML, though hand-wrapped `note:` scalars may collapse onto one line.
 */
export function syncCompliance(
  text: string,
  knownIds: Set<string>,
): SyncResult {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new Error(`YAML parse error: ${doc.errors[0].message}`);
  }
  const raw = doc.toJS() as RawCompliance;
  const added = findMissingFeatureIds(raw, knownIds);
  const removed = findUnknownFeatureIds(raw, knownIds);
  if (added.length === 0 && removed.length === 0) {
    return { text, added, orphans: [], removed };
  }

  const features = doc.get("features", true);
  if (!isMap(features)) {
    throw new Error("Compliance file has no `features` map to sync into.");
  }

  removeIds(features.items, new Set(removed));
  const orphans = insertIds(features.items, added, (id) =>
    doc.createPair(id, "not_implemented"),
  );

  return { text: doc.toString({ lineWidth: 0 }), added, orphans, removed };
}

type Item = Pair<unknown, unknown>;

function keyOf(pair: Item): string | undefined {
  return isScalar(pair.key) ? String(pair.key.value) : undefined;
}

function groupOf(id: string): string {
  return id.slice(0, id.lastIndexOf(".") + 1);
}

type Commented = { commentBefore?: string | null };

/**
 * A comment above a removed entry moves to the next kept entry of the same
 * group, so a section header survives while its group does.
 */
function removeIds(items: Item[], ids: Set<string>): void {
  let pending: { comment: string; group: string } | undefined;
  const kept: Item[] = [];
  for (const pair of items) {
    const key = pair.key as Commented | null;
    const id = keyOf(pair);
    if (id !== undefined && ids.has(id)) {
      if (!pending && key?.commentBefore) {
        pending = { comment: key.commentBefore, group: groupOf(id) };
      }
      continue;
    }
    if (
      pending &&
      key &&
      !key.commentBefore &&
      id !== undefined &&
      groupOf(id) === pending.group
    ) {
      key.commentBefore = pending.comment;
    }
    pending = undefined;
    kept.push(pair);
  }
  items.splice(0, items.length, ...kept);
}

function insertIds(
  items: Item[],
  ids: string[],
  createPair: (id: string) => Item,
): string[] {
  const byPrefix = new Map<string, string[]>();
  for (const id of ids) {
    const group = groupOf(id);
    byPrefix.set(group, [...(byPrefix.get(group) ?? []), id]);
  }

  const insertions: { index: number; ids: string[] }[] = [];
  const orphans: string[] = [];
  for (const [prefix, group] of byPrefix) {
    let lastSibling = -1;
    items.forEach((pair, index) => {
      if (keyOf(pair)?.startsWith(prefix)) lastSibling = index;
    });
    if (lastSibling === -1) orphans.push(...group);
    else insertions.push({ index: lastSibling + 1, ids: group });
  }

  // Back to front, so earlier indices stay valid as items shift.
  for (const { index, ids } of insertions.sort((a, b) => b.index - a.index)) {
    items.splice(index, 0, ...ids.map(createPair));
  }

  if (orphans.length > 0) {
    const pairs = orphans.map(createPair);
    (pairs[0].key as Commented).commentBefore =
      " Newly synced from the canonical spec; no local group yet, place manually.";
    items.push(...pairs);
  }
  return orphans;
}
