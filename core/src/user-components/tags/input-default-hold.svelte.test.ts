// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import Fixture from './input-defaults-url.fixture.svelte';
import { Filters } from '../../Filters.svelte';
import { defaultDialect } from '../../sql-dialect';
import type { FilterClass, FilterDeps } from '../../Filter.svelte';
import { Query, type QueryDependencies } from '../../Query.svelte';
import { InlineQueries } from '../common/inline-queries';
import { processColumnExpression } from '../common/sql-expression-utils';
import ButtonGroup from './button_group/ButtonGroup.svelte';
import { ButtonGroupFilter } from './button_group/ButtonGroupFilter.svelte';
import Slider from './slider/Slider.svelte';
import { SliderFilter } from './slider/SliderFilter.svelte';

// button_group and slider hold their dependents like dropdown does (Dropdown.default-hold tests).

(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

const page = vi.hoisted(() => ({
	filters: undefined as unknown,
	inlineQueries: undefined as unknown,
	sent: [] as string[],
	fail: false
}));

vi.mock('../../page-filters-context', () => ({ getPageFiltersContext: () => page.filters }));
vi.mock('../common/inline-queries', async (importOriginal) => ({
	...(await importOriginal<typeof import('../common/inline-queries')>()),
	getInlineQueriesContext: () => page.inlineQueries
}));
vi.mock('../../QueryService.context', async () => {
	const { defaultDialect } = await import('../../sql-dialect');
	const query = async (sql: string) => {
		page.sent.push(sql);
		if (!/regions|scores/.test(sql)) return { rows: [{ n: 1 }], columns: [], error: null };
		await new Promise((resolve) => setTimeout(resolve, 1500));
		if (page.fail) return { rows: [], columns: [], error: 'boom' };
		const rows = sql.includes('regions')
			? [{ value: 'East' }, { value: 'West' }]
			: [{ min_value: 7, max_value: 70 }];
		return { rows, columns: [], error: null };
	};
	const connection = {
		id: 'default',
		type: 'managed',
		dialect: defaultDialect,
		query,
		catalog: { getTable: () => undefined }
	};
	return { getDefaultConnection: () => connection };
});
const { getDefaultConnection } = await import('../../QueryService.context');

let cleanups: (() => void)[] = [];
beforeEach(() => {
	vi.useFakeTimers();
	page.sent = [];
	page.fail = false;
});
afterEach(() => {
	for (const cleanup of cleanups) cleanup();
	cleanups = [];
	vi.useRealTimers();
});

async function advance(ms: number) {
	flushSync();
	await vi.advanceTimersByTimeAsync(ms);
	flushSync();
	await tick();
	flushSync();
}

const REGION = { id: 'region', data: 'regions', value_column: 'region', select_first: true };
const SCORE = { id: 'score', data: 'scores', value_column: 'score' };

function setUpPage(
	inputs: ('region' | 'score')[],
	opts: { regionData?: string; scoreData?: string; inline?: Record<string, string> } = {}
) {
	const filters = new Filters({
		url: undefined,
		updateUrl: undefined,
		projectSettings: undefined,
		dialect: () => defaultDialect,
		language: undefined,
		holdForInputDefaults: true
	} satisfies FilterDeps);
	page.filters = filters;
	const inlineQueries = new InlineQueries({ filterContexts: [filters] });
	for (const [name, sql] of Object.entries(opts.inline ?? {})) inlineQueries.set(name, sql);
	for (const id of inputs) inlineQueries.set(`by_${id}`, `select n from facts where x = {{${id}}}`);
	page.inlineQueries = inlineQueries;

	const all = {
		region: {
			component: ButtonGroup as Component<any>, // eslint-disable-line @typescript-eslint/no-explicit-any
			props: { ...REGION, data: opts.regionData ?? REGION.data }
		},
		score: {
			component: Slider as Component<any>, // eslint-disable-line @typescript-eslint/no-explicit-any
			props: { ...SCORE, data: opts.scoreData ?? SCORE.data }
		}
	};
	for (const id of inputs) {
		const attributes = all[id].props as never;
		if (id === 'region') {
			filters.create({ id, userComponentName: 'button_group', attributes }, ButtonGroupFilter as unknown as FilterClass);
		} else {
			filters.create({ id, userComponentName: 'slider', attributes }, SliderFilter as unknown as FilterClass);
		}
	}
	for (const id of inputs) {
		const target = document.body.appendChild(document.createElement('div'));
		const component = mount(Fixture, { target, props: all[id] });
		cleanups.push(() => {
			unmount(component);
			target.remove();
		});
	}
	const deps: QueryDependencies = {
		connection: getDefaultConnection() as QueryDependencies['connection'],
		filterContexts: [filters],
		inlineQueries,
		projectSettings: undefined,
		defaultRefreshInterval: undefined,
		isQueryEngineV3: () => false
	};
	const column = processColumnExpression({ value: 'n' }, defaultDialect)!;
	cleanups.push(
		$effect.root(() => {
			for (const id of inputs) {
				new Query(() => ({ tableExpressionName: `by_${id}`, columns: [column] }), deps);
			}
		})
	);
	return (id: string) => filters.get(id)!;
}

const dependentSql = () => page.sent.filter((sql) => sql.includes('facts'));

describe.each([
	['region', 'East', "x = 'East'"],
	['score', 7, 'x = 7']
] as const)('dependents of %s', (id, value, expected) => {
	it('wait in loading and run once with the default', async () => {
		const filter = setUpPage([id]);
		await advance(1000);
		expect(filter(id).awaitingDefault).toBe(true);
		expect(dependentSql()).toEqual([]);

		await advance(4000);
		expect(filter(id).value).toBe(value);
		expect(filter(id).awaitingDefault).toBe(false);
		expect(dependentSql()).toHaveLength(1);
		expect(dependentSql()[0]).toContain(expected);
	});

	it('are released when the input query fails', async () => {
		page.fail = true;
		const filter = setUpPage([id]);
		await advance(5000);
		expect(filter(id).awaitingDefault).toBe(false);
		expect(dependentSql().length).toBeGreaterThan(0);
	});
});

it('two inputs whose queries read each other still settle', async () => {
	const filter = setUpPage(['region', 'score'], {
		regionData: 'region_rows',
		scoreData: 'score_rows',
		inline: {
			region_rows: 'select * from regions where score = {{score}}',
			score_rows: 'select * from scores where region = {{region}}'
		}
	});
	await advance(20_000);
	expect(filter('region').value).toBe('East');
	expect(filter('score').value).toBe(7);
	expect(filter('region').awaitingDefault || filter('score').awaitingDefault).toBe(false);
	// The later input waited for the earlier one's default.
	expect(page.sent.filter((sql) => sql.includes('scores'))[0]).toContain("region = 'East'");
});
