// @vitest-environment jsdom
// Inputs written straight into a SQL attribute (`where="x = {{fund}}"`) hold the query like
// `filters=[…]` does. Upstream's own holds are covered in input-default-hold.svelte.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { sqlFixture } from './test-utils/component-sql';
import { Query, type QueryDependencies } from './Query.svelte';
import { generateSQLQuery, type SQLQueryConfig } from './user-components/common/sql-options';
import { processColumnExpression } from './user-components/common/sql-expression-utils';
import { inputOwnQueryConfig } from './user-components/common/input-own-query';
import { dropdownSql, type DropdownSqlProps } from './user-components/tags/dropdown/sql';
import {
	dimensionGridSql,
	type DimensionGridSqlProps
} from './user-components/tags/dimension_grid/sql';

const WHERE = 'fund = {{fund}}';

function page(holdForInputDefaults = true) {
	const fixture = sqlFixture({
		holdForInputDefaults,
		dropdowns: {
			fund: { value: undefined, column: 'fund' },
			company: { value: undefined, column: 'company' }
		},
		inlineQueries: { picked: 'select fund from csql.funds where fund = {{fund}}' }
	});
	const fund = fixture.filters.get('fund')!;
	let awaiting = $state(true);
	fund.awaitDefault(() => awaiting);
	const pick = () => {
		fund.setDefault('MEP Fund IV');
		awaiting = false;
	};
	return { ...fixture, fund, pick };
}

const config = (where: string): SQLQueryConfig => ({
	tableExpressionName: 'csql.kpis',
	columns: [processColumnExpression({ value: 'irr' }, page().env.dialect)!],
	where
});

describe('a chart with an input in its where attribute', () => {
	it.each([
		['directly', WHERE],
		['through an inline query', 'fund in (select fund from {{picked}})'],
		['before a trailing comment', `${WHERE} -- current fund`]
	])('sends nothing while the input chooses, then runs once: %s', async (_, where) => {
		vi.useFakeTimers();
		const p = page();
		const sent: string[] = [];
		const connection = {
			id: 'default',
			type: 'managed',
			dialect: p.env.dialect,
			query: async (sql: string) => {
				sent.push(sql);
				return { rows: [{ irr: 1 }], columns: [], error: null };
			},
			catalog: { getTable: () => undefined }
		} as unknown as QueryDependencies['connection'];
		const deps: QueryDependencies = {
			connection,
			filterContexts: [p.filters],
			inlineQueries: p.inlineQueries,
			projectSettings: undefined,
			defaultRefreshInterval: undefined,
			isQueryEngineV3: () => false
		};
		const queries: Query[] = [];
		const cleanup = $effect.root(() => {
			queries.push(new Query(() => config(p.env.resolvers.resolveSql(where)), deps));
			// A component that builds its own SQL string, like dimension_grid.
			queries.push(
				new Query(() => `select 1 from t where ${p.env.resolvers.resolveSql(where)}`, deps)
			);
		});
		flushSync();
		await vi.advanceTimersByTimeAsync(2000);
		expect(sent).toEqual([]);
		expect(queries.every((query) => query.loading)).toBe(true);

		p.pick();
		flushSync();
		await vi.advanceTimersByTimeAsync(2000);
		expect(sent).toHaveLength(2);
		for (const sql of sent) {
			expect(sql).toContain("'MEP Fund IV'");
			expect(sql).not.toContain('awaiting-input');
		}
		expect(queries.every((query) => !query.loading)).toBe(true);
		cleanup();
		vi.useRealTimers();
	});

	it('ignores inputs it does not read, and never marks display text', () => {
		const { resolvers } = page().env;
		expect(resolvers.resolveSql('company = {{company}}')).not.toContain('awaiting-input');
		expect(resolvers.resolveText('Fund {{fund}}')).not.toContain('awaiting-input');
	});

	it('adds nothing when the page does not enable the hold', () => {
		expect(page(false).env.resolvers.resolveSql(WHERE)).not.toContain('awaiting-input');
	});
});

it("dimension_grid's SQL carries the marker, so Query holds it", () => {
	const p = page();
	const props = { id: 'g', data: 'csql.kpis', dimensions: ['region'], where: WHERE };
	const sql = () =>
		JSON.stringify(
			dimensionGridSql.queries(props as unknown as DimensionGridSqlProps, p.env, undefined)
		);
	expect(sql()).toContain('awaiting-input:fund');
	p.pick();
	expect(sql()).not.toContain('awaiting-input');
});

describe("an input's own query", () => {
	it.each([
		['earlier', 1, true],
		['later', 0, false]
	])('with an %s input in its where: waits = %s', (_, offset, waits) => {
		const p = page();
		const before = p.fund.creationOrder + offset;
		const dropdown = dropdownSql.queries(
			{
				id: 'c',
				data: 'csql.companies',
				value_column: 'c',
				where: WHERE
			} as unknown as DropdownSqlProps,
			p.env,
			{ selected: [], search: '', waitBefore: before }
		)[0].config;
		const other = inputOwnQueryConfig(
			config(p.env.resolvers.resolveSql(WHERE)),
			{ creationOrder: before } as never,
			[p.filters],
			p.inlineQueries
		)!;
		for (const own of [dropdown, other]) {
			expect(generateSQLQuery(own, [p.filters], p.inlineQueries).pending ?? false).toBe(waits);
			expect(JSON.stringify(own)).not.toContain('awaiting-input');
		}
	});
});
