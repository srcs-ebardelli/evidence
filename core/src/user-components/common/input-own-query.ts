import { awaitsInputDefault, type Filter } from '../../Filter.svelte';
import type { Filters } from '../../Filters.svelte';
import type { InlineQueries } from './inline-queries';
import type { SQLQueryConfig } from './sql-options';

/**
 * Config for the query an input picks its own default from. Such a query may wait only on inputs
 * created before this one; waiting on itself or a later input could deadlock the page.
 */
export function inputOwnQueryConfig(
	config: SQLQueryConfig | undefined,
	filter: Filter | undefined,
	filterContexts: (Filters | undefined)[],
	inlineQueries: InlineQueries | undefined
): SQLQueryConfig | undefined {
	if (!config || !filter) return config;
	const before = filter.creationOrder;
	const waitingOnInputDefault =
		awaitsInputDefault(config.filterIds, filterContexts, before) ||
		!!inlineQueries?.readsInputAwaitingDefault(config.tableExpressionName, before);
	return {
		...config,
		ignoreInputDefaults: true,
		...(waitingOnInputDefault ? { waitingOnInputDefault } : {})
	};
}
