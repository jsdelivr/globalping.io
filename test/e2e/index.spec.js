const { test } = require('./fixtures');
const { expect } = require('@playwright/test');

const testAnchor = async (anchor, page) => {
	let href = await anchor.getAttribute('href');

	if (!href) {
		return;
	}

	if (href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) {
		return;
	}

	let res;

	try {
		let url = new URL(href, page.url());

		let res = await page.request.fetch(url.toString(), {
			method: 'HEAD',
			failOnStatusCode: false,
		});

		let status = res.status();

		// e.g., x.com returns 403 for HEAD
		if ([ 403, 405 ].includes(status)) {
			await res.dispose();

			res = await page.request.fetch(url.toString(), {
				method: 'GET',
				failOnStatusCode: false,
			});
		}

		expect(res.ok(), `${url} returned HTTP ${res.status()}`).toBeTruthy();
	} finally {
		await res?.dispose();
	}
};

test('Homepage', async ({ page, context }) => {
	let response = await page.goto('/');
	expect(response.ok()).toBeTruthy();

	// test that HTML and GMaps are rendered
	let map = page.locator('#gp-map > div > div.gm-style');

	await expect(page.getByText('Monitor, debug and benchmark')).toBeVisible();
	await expect(map).toBeVisible();

	// there should be at least one sponsor
	let sponsors = await page.getByTestId('gp-sponsors');
	await expect(sponsors.locator('a')).not.toHaveCount(0);

	// fill form link should work
	let fillFormLink = await page.getByRole('link', { name: 'Fill the form' });
	let href = await fillFormLink.getAttribute('href');
	let newPage = await context.newPage();
	let res = await newPage.goto(href);
	expect(res.ok()).toBeTruthy();
	await newPage.close();

	// try running a test and check URL query params
	let rawResults = page.locator('.c-gp-results-raw-output');
	let tableResults = page.locator('.c-gp-results-table-output');
	let displayControls = page.getByTestId('results-display-switch');
	let mapSwitch = page.getByTestId('map-switch');

	await expect(rawResults).not.toBeVisible();
	await expect(tableResults).not.toBeVisible();

	let testBtn = await page.getByTestId('run-test-btn');
	await expect(testBtn).toBeVisible();
	await expect(testBtn).toBeEnabled();
	await testBtn.click();

	await expect(rawResults).toBeVisible();
	await expect(tableResults).not.toBeVisible();
	let pageUrl = await page.url();
	await expect(pageUrl).toContain('measurement=');

	// close the results to a preview and open them again; the URL tracks the closed state
	let closeResultsBtn = page.getByRole('button', { name: 'Close results' });
	let viewResultsBtn = page.getByRole('button', { name: 'View results' });
	let resultsPreview = page.locator('.gp_map-block_results_preview');

	await closeResultsBtn.click();
	await expect(resultsPreview).toBeVisible();
	await expect(viewResultsBtn).toBeFocused();
	await expect(page).toHaveURL(url => url.searchParams.get('results') === 'hidden');

	await viewResultsBtn.click();
	await expect(resultsPreview).not.toBeVisible();
	await expect(rawResults).toBeVisible();
	await expect(page).toHaveURL(pageUrl);

	// test map/display controls
	await expect(displayControls).toBeVisible();
	await expect(mapSwitch).toBeVisible();
	await expect(pageUrl).not.toContain('map=');
	await expect(pageUrl).not.toContain('display=');

	await mapSwitch.click();
	await displayControls.getByText('Table').click();

	await expect(rawResults).not.toBeVisible();
	await expect(tableResults).toBeVisible();
	await expect(map).not.toBeVisible();

	pageUrl = await page.url();
	await expect(pageUrl).toContain('map=hidden');
	await expect(pageUrl).toContain('display=table');

	// test that the site accepts URL params on load
	await page.goto('/');
	await page.goto(pageUrl);
	await expect(rawResults).not.toBeVisible();
	await expect(tableResults).toBeVisible();
	await expect(map).not.toBeVisible();

	// closed results always show the map without changing the map param
	await closeResultsBtn.click();
	await expect(resultsPreview).toBeVisible();
	await expect(map).toBeVisible();
	await expect(page).toHaveURL(url => url.searchParams.get('results') === 'hidden' && url.searchParams.get('map') === 'hidden');

	await viewResultsBtn.click();
	await expect(tableResults).toBeVisible();
	await expect(map).not.toBeVisible();
	await expect(page).toHaveURL(pageUrl);
});

test('Header', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('header')).toBeVisible();

	let anchors = page.locator('header a[href]');
	let anchorCount = await anchors.count();

	for (let i = 0; i < anchorCount; i++) {
		await testAnchor(anchors.nth(i), page);
	}
});

test('Footer', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('footer')).toBeVisible();

	let anchors = page.locator('footer a[href]');
	let anchorCount = await anchors.count();

	for (let i = 0; i < anchorCount; i++) {
		await testAnchor(anchors.nth(i), page);
	}
});
