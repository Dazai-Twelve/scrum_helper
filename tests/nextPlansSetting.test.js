import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const srcDir = path.resolve(__dirname, '../src');
const popupHtml = fs.readFileSync(path.join(srcDir, 'popup.html'), 'utf8');
const popupBody = popupHtml.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');

// The popup's own scripts in page order. They are classic scripts that share one scope,
// so they are run together instead of being imported as separate modules.
const popupScripts = [...popupHtml.matchAll(/<script src="(scripts\/[^"]+)"/g)]
	.map((match) => match[1])
	.filter((file) => !file.endsWith('.min.js') && file !== 'scripts/platform.js')
	.map((file) => fs.readFileSync(path.join(srcDir, file), 'utf8'))
	.join('\n;\n');

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

const accounts = {
	github: { githubUsername: 'demo-user', githubToken: 'test-token' },
	gitlab: { gitlabUsername: 'demo-user', gitlabToken: 'test-token' },
	codeberg: { codebergUsername: 'demo-user', codebergToken: 'test-token' },
};

describe('"Include assigned open issues" setting', () => {
	let stored;

	// Opens the popup the way the browser does: every script has run and DOMContentLoaded
	// has fired before the first storage read answers.
	async function openPopup() {
		let answerReads;
		const pageLoaded = new Promise((resolve) => {
			answerReads = resolve;
		});
		browser.storage.local.get.mockImplementation((keys, callback) => {
			const read = pageLoaded.then(() => {
				const wanted = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || {});
				return Object.fromEntries(wanted.filter((key) => key in stored).map((key) => [key, stored[key]]));
			});
			if (callback) read.then(callback);
			return read;
		});

		const onLoaded = [];
		const addEventListener = document.addEventListener.bind(document);
		vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) =>
			type === 'DOMContentLoaded' ? onLoaded.push(listener) : addEventListener(type, listener, options),
		);

		document.body.innerHTML = popupBody;
		new Function(popupScripts)();
		for (const listener of onLoaded) listener.call(document, new Event('DOMContentLoaded'));
		answerReads();
		await flush();
	}

	const checkbox = () => document.getElementById('includeNextPlans');

	beforeEach(() => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('[]')),
		);
		browser.storage.local.set.mockImplementation((values, callback) => {
			Object.assign(stored, values);
			callback?.();
			return Promise.resolve();
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		delete window.checkPopupTokenForNextPlans;
	});

	it.each(Object.keys(accounts))('stays on when a %s user with a token opens the popup', async (platform) => {
		stored = { ...accounts[platform], platform, selectedPlatforms: [platform], includeNextPlans: true };
		await openPopup();
		expect(stored.includeNextPlans).toBe(true);
		expect(checkbox().checked).toBe(true);
	});

	it('stays on when a second platform is added', async () => {
		stored = { ...accounts.gitlab, platform: 'gitlab', selectedPlatforms: ['gitlab'], includeNextPlans: true };
		await openPopup();
		checkbox().checked = true;
		stored.includeNextPlans = true;

		document.getElementById('platformCheck-codeberg').click();
		await flush();
		expect(stored.selectedPlatforms).toEqual(['gitlab', 'codeberg']);
		expect(stored.includeNextPlans).toBe(true);
		expect(checkbox().checked).toBe(true);
	});

	it('switches off when the only selected platform has no token', async () => {
		stored = { ...accounts.gitlab, platform: 'gitlab', selectedPlatforms: ['gitlab'], includeNextPlans: true };
		await openPopup();
		checkbox().checked = true;
		stored.includeNextPlans = true;

		document.getElementById('platformCheck-codeberg').click();
		await flush();
		document.getElementById('platformCheck-gitlab').click();
		await flush();
		expect(stored.selectedPlatforms).toEqual(['codeberg']);
		expect(stored.includeNextPlans).toBe(false);
		expect(checkbox().checked).toBe(false);
	});
});
