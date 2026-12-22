import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pullRequest = (number, author, day) => ({
	id: number,
	number,
	title: `Work by ${author} on ${day}`,
	state: 'open',
	body: '',
	user: { login: author },
	labels: [],
	html_url: `https://github.com/acme/site/pull/${number}`,
	repository_url: 'https://api.github.com/repos/acme/site',
	created_at: `${day}T12:00:00Z`,
	updated_at: `${day}T12:00:00Z`,
	closed_at: null,
	pull_request: { merged_at: null },
});

const pullRequests = [
	pullRequest(1, 'asha', '2026-03-02'),
	pullRequest(2, 'asha', '2026-03-15'),
	pullRequest(3, 'ravi', '2026-03-02'),
];

// Answers after a short delay, because the browser reads its storage faster than the network.
async function fakeGithub(url) {
	await new Promise((resolve) => setTimeout(resolve, 5));
	const query = decodeURIComponent(url);
	if (query.includes('/users/')) return new Response(JSON.stringify({ login: query.split('/').pop() }));

	const [, from, to] = query.match(/updated:([\d-]+)\.\.([\d-]+)/) || [];
	const items = pullRequests.filter((pr) => {
		const day = pr.updated_at.slice(0, 10);
		return query.includes(`author:${pr.user.login}`) && day >= from && day <= to;
	});
	return new Response(JSON.stringify({ total_count: items.length, items }));
}

describe('GitHub report cache', () => {
	let stored;
	let requests;

	async function report(changes) {
		Object.assign(stored, changes);
		const element = document.getElementById('scrumReport');
		element.textContent = '';
		window.generateScrumReport();
		await vi.waitFor(() => expect(element.textContent).toContain('What did I do'), { timeout: 3000 });
		return [...element.textContent.matchAll(/PR - #(\d+)/g)].map((match) => Number(match[1]));
	}

	beforeEach(async () => {
		stored = {
			platform: 'github',
			selectedPlatforms: ['github'],
			githubUsername: 'asha',
			startingDate: '2026-03-01',
			endingDate: '2026-03-03',
			selectedTimeframe: 'custom',
			includeNextPlans: false,
		};
		const { local } = browser.storage;
		local.get.mockImplementation((keys, callback) => {
			const wanted = Array.isArray(keys) ? keys : [keys];
			const values = structuredClone(
				Object.fromEntries(wanted.filter((key) => key in stored).map((key) => [key, stored[key]])),
			);
			callback?.(values);
			return Promise.resolve(values);
		});
		local.set.mockImplementation((values, callback) => {
			Object.assign(stored, structuredClone(values));
			callback?.();
			return Promise.resolve();
		});
		vi.spyOn(console, 'log').mockImplementation(() => {});
		requests = vi.fn(fakeGithub);
		vi.stubGlobal('fetch', requests);

		document.body.innerHTML = '<div id="scrumReport"></div><button id="generateReport"></button>';
		vi.resetModules();
		await import('../src/scripts/domSanitizer.js');
		await import('../src/scripts/rateLimitUtils.js');
		await import('../src/scripts/githubHelper.js');
		await import('../src/scripts/scrumHelper.js');
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('shows the right work after going back to earlier dates', async () => {
		expect(await report()).toEqual([1]);
		expect(await report({ startingDate: '2026-03-14', endingDate: '2026-03-16' })).toEqual([2]);
		expect(await report({ startingDate: '2026-03-01', endingDate: '2026-03-03' })).toEqual([1]);
	});

	it('shows the right work after going back to an earlier user', async () => {
		expect(await report()).toEqual([1]);
		expect(await report({ githubUsername: 'ravi' })).toEqual([3]);
		expect(await report({ githubUsername: 'asha' })).toEqual([1]);
	});

	it('does not fetch the same report twice', async () => {
		await report();
		await report({ startingDate: '2026-03-14', endingDate: '2026-03-16' });
		requests.mockClear();
		expect(await report()).toEqual([2]);
		expect(requests).not.toHaveBeenCalled();
	});
});
