/**
 * Edit distance between two strings, counting insertions, deletions, substitutions and
 * swaps of two neighbouring characters as one edit each.
 *
 * This is the "optimal string alignment" flavour of Damerau-Levenshtein: a substring is never
 * edited twice. That is what we want for typos, where `lodahs` is one slip away from `lodash`,
 * not two.
 *
 * Pass `max` when you only care whether the distance is small. The work is then limited to a
 * band of width `2 * max + 1` around the diagonal, and the function stops as soon as the answer
 * is known to be over `max`, returning `max + 1`. That keeps comparing one name against
 * thousands of popular names cheap.
 *
 * @example
 * damerauLevenshtein("expres", "express"); // 1
 * damerauLevenshtein("lodahs", "lodash"); // 1 (swap)
 * damerauLevenshtein("react", "preact", 0); // 1, i.e. max + 1: over the limit
 */
export function damerauLevenshtein(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  const limit = Math.max(0, max);
  const over = limit + 1;

  const n = a.length;
  const m = b.length;
  // Every extra character costs at least one edit, so a big length gap settles it early.
  if (Math.abs(n - m) > limit) return over;
  if (n === 0) return m;
  if (m === 0) return n;

  const band = Number.isFinite(limit) ? limit : Math.max(n, m);

  // Three rolling rows: two rows back is needed for the swap case.
  let before = new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY);
  let previous = new Array<number>(m + 1);
  let current = new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY);
  for (let j = 0; j <= m; j++) previous[j] = j;

  for (let i = 1; i <= n; i++) {
    const from = Math.max(1, i - band);
    const to = Math.min(m, i + band);
    const ai = a.charCodeAt(i - 1);
    const aPrev = i > 1 ? a.charCodeAt(i - 2) : -1;

    // Cells just outside the band act as walls so values from older rows never leak in.
    current[from - 1] = from === 1 ? i : Number.POSITIVE_INFINITY;
    if (to < m) current[to + 1] = Number.POSITIVE_INFINITY;

    let rowMin = from === 1 ? i : Number.POSITIVE_INFINITY;
    for (let j = from; j <= to; j++) {
      const bj = b.charCodeAt(j - 1);
      const cost = ai === bj ? 0 : 1;
      let value = Math.min(
        at(previous, j) + 1, // delete from a
        at(current, j - 1) + 1, // insert into a
        at(previous, j - 1) + cost, // substitute, or keep a match
      );
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aPrev === bj) {
        value = Math.min(value, at(before, j - 2) + 1); // swap two neighbours
      }
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }

    // Distances only grow down the table, so once a whole row is over the limit we are done.
    if (rowMin > limit) return over;

    [before, previous, current] = [previous, current, before];
  }

  const distance = at(previous, m);
  return distance > limit ? over : distance;
}

/** Reads a table cell. Unset cells count as unreachable. */
function at(row: readonly number[], index: number): number {
  return row[index] ?? Number.POSITIVE_INFINITY;
}
