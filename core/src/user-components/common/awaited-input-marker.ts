import type { Filters } from '../../Filters.svelte';
import { awaitsInputDefault } from '../../Filter.svelte';
import { extractFilterIds } from '../../interpolate-query-strings';
import type { InlineQueries } from './inline-queries';

/**
 * Upstream's input-default hold sees inputs read via `filters=[…]` or an inline query, but not
 * ones written straight into an attribute (`where="x = {{fund}}"`): by the time a query config
 * exists that is plain SQL (`x = `). So a resolved SQL attribute that read an input still choosing
 * its default starts with a comment naming it, and queries hold while they contain one.
 */
const PREFIX = '/*evidence:awaiting-input:';
const MARKER = /\/\*evidence:awaiting-input:([^*]*)\*\//g;

/** `resolved`, tagged with the inputs `template` reads that are still choosing their default. */
export function markAwaitedInputs(
	template: string,
	resolved: string,
	filterContexts: Filters[],
	inlineQueries: InlineQueries
): string {
	const ids = new Set<string>();
	for (const id of extractFilterIds(template)) {
		ids.add(id);
		for (const nested of inlineQueries.filterIdsOf(id)) ids.add(nested);
	}
	const awaited = [...ids].filter((id) => awaitsInputDefault([id], filterContexts, Infinity));
	// In front, so a trailing `--` comment can't swallow it.
	return awaited.map((id) => `${PREFIX}${encodeURIComponent(id)}*/`).join('') + resolved;
}

export function hasAwaitedInput(sql: unknown): boolean {
	return typeof sql === 'string' && sql.includes(PREFIX);
}

/** For an input's own query: whether `sql` reads an awaited input created before `before`. */
export function readsAwaitedInputBefore(
	sql: string | undefined,
	filterContexts: (Filters | undefined)[],
	before: number
): boolean {
	const ids = Array.from(sql?.matchAll(MARKER) ?? [], (match) => decodeURIComponent(match[1]));
	return awaitsInputDefault(ids, filterContexts, before);
}

export function stripAwaitedInputs<T extends string | undefined>(sql: T): T {
	return (hasAwaitedInput(sql) ? sql!.replace(MARKER, '') : sql) as T;
}
