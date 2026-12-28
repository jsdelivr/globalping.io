const { mock } = require('node:test');
const { test } = require('./fixtures');
const { expect, test: unitTest } = require('@playwright/test');

unitTest('Policy cache reuses documents for five minutes and retries failed refreshes', async () => {
	let getPolicy = require('../../src/lib/terms');
	let got = require('../../src/lib/got');
	let now = Date.now();
	let source = '';
	let originalLog = global.log;
	let read = () => getPolicy('privacy-policy');

	try {
		global.log = { warn () {} };
		mock.method(Date, 'now', () => now);
		let fetchPolicy = mock.method(got, 'get', () => ({ text: async () => source }));

		let failed = await read();
		expect(failed.policyHtml).toBeUndefined();
		expect(failed.policyUrl).toContain('Privacy%20Policy.md');

		source = '# Version 1\n\nSee www.example.org';
		now += 29_999;
		expect(await read()).toEqual(failed);
		expect(fetchPolicy.mock.callCount()).toBe(1);

		now++;
		let [ first ] = await Promise.all([ read(), read() ]);
		expect(first.policyHtml).toContain('id="id-version-1"');
		expect(first.policyHtml).toContain('href="https://www.example.org"');
		expect(first.policyHtml).toContain('class="router-ignore"');

		now += 299_999;
		expect((await read()).policyHtml).toContain('Version 1');
		expect(fetchPolicy.mock.callCount()).toBe(2);

		now++;
		source = '';
		expect((await read()).policyHtml).toContain('Version 1');
		source = '# Version 2';
		expect((await read()).policyHtml).toContain('Version 1');
		expect(fetchPolicy.mock.callCount()).toBe(3);
		now += 30_000;
		expect((await read()).policyHtml).toContain('Version 2');
	} finally {
		mock.restoreAll();
		global.log = originalLog;
	}
});

const waitForRouter = page => page.waitForFunction(() => !!window.app?.router?.route?.view);

const testLinkVisibility = async (page) => {
	// test navigation links visibility
	let termsLink = page.getByTestId('terms-of-use');
	let privacyLink = page.getByTestId('privacy-policy');
	let cookieLink = page.getByTestId('cookie-policy');

	await expect(privacyLink).toBeVisible();
	await expect(cookieLink).toBeVisible();
	await expect(termsLink).toBeVisible();
};

const testLinkSelection = async (page, selected) => {
	// test that the selected link is highlighted
	let tags = [ 'terms-of-use', 'privacy-policy', 'cookie-policy' ];
	let unselected = tags.filter(tag => tag !== selected);

	await expect(page.getByTestId(selected)).toContainClass('active');

	for (let tag of unselected) {
		await expect(page.getByTestId(tag)).not.toContainClass('active');
	}
};

test('Terms root page', async ({ page }) => {
	let response = await page.goto('/terms');
	expect(response.ok()).toBeTruthy();
	await waitForRouter(page);

	await expect(page.getByRole('heading', { name: 'Terms & Policies' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Terms of Use' })).toBeVisible();

	await testLinkVisibility(page);
	await testLinkSelection(page, 'terms-of-use');

	// test navigation between subpages
	let termsLink = await page.getByTestId('terms-of-use');
	let privacyLink = await page.getByTestId('privacy-policy');
	let cookieLink = await page.getByTestId('cookie-policy');

	await privacyLink.click();
	await expect(page).toHaveURL('/terms/privacy-policy');
	await waitForRouter(page);
	await expect(page.getByRole('heading', { name: 'Privacy Policy', exact: true })).toBeVisible();

	await cookieLink.click();
	await expect(page).toHaveURL('/terms/cookie-policy');
	await waitForRouter(page);
	await expect(page.locator('.table-responsive > table')).toBeVisible();

	await termsLink.click();
	await expect(page).toHaveURL('/terms/terms-of-use');
	await waitForRouter(page);
	await expect(page.getByRole('heading', { name: 'Terms of Use' })).toBeVisible();
});

test.describe('Server-rendered policies', () => {
	test.use({ javaScriptEnabled: false });

	for (let [ path, heading ] of [
		[ '/terms', 'Terms of Use' ],
		[ '/terms/terms-of-use', 'Terms of Use' ],
		[ '/terms/privacy-policy', 'Privacy Policy' ],
		[ '/terms/cookie-policy', 'Cookie Policy' ],
	]) {
		test(path, async ({ page }) => {
			await page.goto(path);
			await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
			await expect(page.getByRole('link', { name: 'legal@globalping.io' })).toBeVisible();
		});
	}
});

test('Terms of use page', async ({ page }) => {
	let response = await page.goto('/terms/terms-of-use');
	expect(response.ok()).toBeTruthy();

	await expect(page.getByRole('heading', { name: 'Terms & Policies' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Terms of Use' })).toBeVisible();
	await testLinkVisibility(page);
	await testLinkSelection(page, 'terms-of-use');
});

test('Privacy policy page', async ({ page }) => {
	let response = await page.goto('/terms/privacy-policy');
	expect(response.ok()).toBeTruthy();

	await expect(page.getByRole('heading', { name: 'Terms & Policies' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Privacy Policy', exact: true })).toBeVisible();
	await testLinkVisibility(page);
	await testLinkSelection(page, 'privacy-policy');

	await waitForRouter(page);
	let timeOrigin = await page.evaluate(() => performance.timeOrigin);
	await page.locator('header a[href="/credits"]').click();
	await expect(page).toHaveURL('/credits');
	expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
	await page.goBack();
	await expect(page.getByRole('heading', { name: 'Privacy Policy', exact: true })).toBeVisible();

	await page.locator('footer a[href="/terms"]').click();
	await expect(page.getByRole('heading', { name: 'Terms of Use' })).toBeVisible();
	expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(timeOrigin);
});

test('Cookie policy page', async ({ page }) => {
	let response = await page.goto('/terms/cookie-policy');
	expect(response.ok()).toBeTruthy();

	await expect(page.getByRole('heading', { name: 'Terms & Policies' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Cookie Policy' })).toBeVisible();
	await testLinkVisibility(page);
	await testLinkSelection(page, 'cookie-policy');
});

