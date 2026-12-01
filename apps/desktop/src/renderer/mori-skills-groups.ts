import type { SkillInfo } from "../shared/skills";

/** Text before the first separator, e.g. `mori-release` → `mori`. Empty when the name has none. */
export function skillPrefix(name: string): string {
  const match = name.trim().match(/^([^-_:./\s]+)[-_:./]/);
  return match?.[1]?.toLowerCase() ?? "";
}

export function skillMatchesQuery(
  skill: Pick<SkillInfo, "name" | "description" | "layout">,
  query: string,
  extraText?: string,
): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = `${skill.name} ${skill.description} ${skill.layout} ${extraText ?? ""}`.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export interface SkillPrefixGroup<T> {
  /** Empty string: Skills whose prefix is not shared with any other Skill. */
  prefix: string;
  items: T[];
}

/**
 * Skills sharing a prefix (at least two) are grouped together; the rest go to a trailing
 * prefix-less group. Groups and items are sorted by name (then layout when present).
 */
export function groupSkillsByPrefix<T extends { name: string; layout?: string }>(
  items: readonly T[],
): SkillPrefixGroup<T>[] {
  const byName = (a: T, b: T) =>
    a.name.localeCompare(b.name) || (a.layout ?? "").localeCompare(b.layout ?? "");
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const prefix = skillPrefix(item.name);
    buckets.set(prefix, [...(buckets.get(prefix) ?? []), item]);
  }
  const groups: SkillPrefixGroup<T>[] = [];
  const others: T[] = [];
  for (const [prefix, members] of buckets) {
    if (prefix && members.length > 1) groups.push({ prefix, items: members.sort(byName) });
    else others.push(...members);
  }
  groups.sort((a, b) => a.prefix.localeCompare(b.prefix));
  if (others.length) groups.push({ prefix: "", items: others.sort(byName) });
  return groups;
}
