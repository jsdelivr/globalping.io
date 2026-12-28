const KoaRouter = require('@koa/router');
const koaElasticUtils = require('elastic-apm-utils').koa;

const globalpingSitemap = require('../middleware/sitemap');
const ogImage = require('../middleware/open-graph/image');
const ogMetadata = require('../middleware/open-graph');
const logo = require('../middleware/logo');
const getPolicy = require('../lib/terms');
const asnDomains = require('../lib/asn-to-domain');
const ipToNetwork = require('../lib/ip-to-network');
const { getUsers, getOrganizations, getNetworks, getNetworkToDomainMap } = require('../lib/probe-data');
const maxmind = require('maxmind');

const router = new KoaRouter();

/**
 * Security contact.
 */
koaElasticUtils.addRoutes(router, [ [ '/.well-known/security.txt' ] ], async (ctx) => {
	let expires = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);

	ctx.type = 'text/plain';
	ctx.body = `Contact: mailto:d@globalping.io\nExpires: ${expires.toISOString()}\n`;
	ctx.set('Cache-Control', 'public, max-age=3600');
});

koaElasticUtils.addRoutes(router, [ [ '/security.txt' ] ], async (ctx) => {
	ctx.status = 301;
	return ctx.redirect('/.well-known/security.txt');
});

/**
 * Discord app install redirect.
 */
koaElasticUtils.addRoutes(router, [ [ '/install/discord' ] ], async (ctx) => {
	ctx.status = 301;
	return ctx.redirect('https://discord.com/api/oauth2/authorize?client_id=1005192010283630649&permissions=380104617024&scope=applications.commands%20bot');
});

/**
 * Terms pages
 */
koaElasticUtils.addRoutes(router, [
	[ 'terms', '/terms{/:currentPolicy}' ],
], async (ctx) => {
	let { currentPolicy = 'terms-of-use' } = ctx.params;
	let policy = await getPolicy(currentPolicy);

	if (policy.policyHtml) {
		ctx.maxAge = 5 * 60;
	} else {
		ctx.status = 503;
	}

	ctx.body = await ctx.render('pages/terms.html', { currentPolicy, ...policy });
});

/**
 * Users and organizations pages
 */
koaElasticUtils.addRoutes(router, [
	[ 'users', '/users/:username' ],
], async (ctx) => {
	let [ users, organizations ] = await Promise.all([ getUsers(), getOrganizations() ]);
	let requestedName = ctx.params.username.toLowerCase();
	let org = organizations.find(org => org.name.toLowerCase() === requestedName);
	let probeUsername = users?.find(user => user.toLowerCase() === requestedName);
	let username = probeUsername ?? org?.name;

	if (!username) {
		ctx.status = 404;
		ctx.body = await ctx.render(`pages/_404.html`);
		return;
	}

	// Keep cached probe redirects valid when the last probe goes offline.
	if (probeUsername && probeUsername !== ctx.params.username) {
		ctx.status = 301;
		return ctx.redirect(`/users/${username}`);
	}

	let data = {
		username,
		org: org ?? null,
	};

	ctx.body = await ctx.render('pages/_users.html', data);
	ctx.maxAge = 60;
});

/**
 * Sitemap.
 */
koaElasticUtils.addRoutes(router, [
	[ '/sitemap/:page' ],
], globalpingSitemap);

/**
 * OG images.
 */
koaElasticUtils.addRoutes(router, [
	[ '/open-graph/image/measurement/:id' ],
], ogImage);

koaElasticUtils.addRoutes(router, [
	[ '/open-graph/image/networks/:id' ],
], ogImage.networkSocialImage);

/**
 * Network tools pages.
 */
koaElasticUtils.addRoutes(router, [
	[ '/network-tools', '/network-tools{/:params}' ],
], async (ctx) => {
	let data;
	let newPath;
	let { params = '' } = ctx.params;
	let splitPoint = '-from-';
	let splitPointIdx = params.indexOf(splitPoint);
	let [ testType, target ] = splitPointIdx === -1
		? params.split(splitPoint)
		: [ params.slice(0, splitPointIdx), params.slice(splitPointIdx + splitPoint.length) ];
	let allowedTestTypes = [ 'ping', 'dns', 'mtr', 'http', 'traceroute' ];
	let isTestTypeValid = allowedTestTypes.includes(testType);

	try {
		// check if test type is correct
		if (isTestTypeValid) {
			if (!target) {
				newPath = `${testType}-from-world`;

				throw new Error(`Redirecting to ${newPath}!`);
			}

			data = {
				params: ctx.params.params || '',
			};
		} else {
			// redirect conserving the target or just to default ping-from-world test page
			newPath = target ? `ping-from-${target.toLowerCase()}` : 'ping-from-world';

			throw new Error(`Measurement type ${testType} is incorrect! Redirecting to ${newPath}!`);
		}
	} catch (e) {
		if (ctx.app.env === 'development') {
			console.error(e);
		}

		ctx.status = 301;

		return ctx.redirect(`/network-tools/${newPath}`);
	}

	ctx.body = await ctx.render('pages/network-tools.html', data);
	ctx.maxAge = 5 * 60;
});

/**
 * Network pages
 */
koaElasticUtils.addRoutes(router, [
	[ '/networks/:name' ],
], async (ctx) => {
	let { name = '' } = ctx.params;

	let networks = await getNetworks();
	let networkName = networks.find(network => network.toLowerCase() === name.toLowerCase());

	if (!networkName) {
		ctx.status = 404;
		ctx.body = await ctx.render(`pages/_404.html`);
		return;
	}

	let data = {
		networkName,
	};

	ctx.body = await ctx.render('pages/_networks.html', data);
	ctx.maxAge = 5 * 60;
});

/**
 * Return network to domain map
 */
koaElasticUtils.addRoutes(router, [
	[ '/network-to-domain' ],
], async (ctx) => {
	let networkToDomainMap = await getNetworkToDomainMap();

	if (!networkToDomainMap || !Object.keys(networkToDomainMap).length) {
		ctx.status = 503;
		return;
	}

	ctx.body = networkToDomainMap;
	ctx.maxAge = 5 * 60;
});

/**
 * Translate ASN to domain name (AS prefix expected)
 */
koaElasticUtils.addRoutes(router, [
	[ '/asn-to-domain/:asn' ],
], async (ctx) => {
	let { asn = '' } = ctx.params;

	if (!asn) {
		ctx.status = 400;
		return;
	}

	if (!asnDomains) {
		ctx.status = 503;
		return;
	}

	let domain = asnDomains[asn];

	if (!domain) {
		ctx.status = 404;
		return;
	}

	ctx.body = { domain };
	ctx.maxAge = 7 * 24 * 60 * 60;
});

/**
 * Translate ASN to domain logo (AS prefix expected)
 */
koaElasticUtils.addRoutes(router, [
	[ '/asn-logo/:asn' ],
], logo.asnLogo);

/**
 * GitHub user or organization avatar by numeric ID
 */
koaElasticUtils.addRoutes(router, [
	[ '/avatar/github/:id' ],
], logo.githubAvatar);

/**
 * Translate IP to network name and domain via MMDB ASN lookup
 */
koaElasticUtils.addRoutes(router, [
	[ '/ip-to-network/:ip' ],
], async (ctx) => {
	let { ip = '' } = ctx.params;

	if (!ip || !maxmind.validate(ip)) {
		ctx.status = 400;
		return;
	}

	if (!ipToNetwork.isReady()) {
		ctx.status = 503;
		return;
	}

	let { asn, domain, name, location } = ipToNetwork.getNetworkByIp(ip);

	if (!asn && !domain && !name && !location?.isAnycast && !location?.city && !location?.country && !location?.continent) {
		ctx.status = 404;
		return;
	}

	ctx.body = { asn, domain, name, location };
	ctx.maxAge = 24 * 60 * 60;
});

/**
 * Homepage
 */
koaElasticUtils.addRoutes(router, [
	[ '/' ],
], async (ctx) => {
	let path = ctx.path.startsWith('/_') ? '/_404' : ctx.path;
	let data = {
		..._.pick(ctx.query, [ 'measurement' ]),
	};

	if (ctx.query.measurement) {
		try {
			let { title, description } = await ogMetadata(ctx);
			data._measurementOgTitle = title;
			data._measurementOgDescription = description;
		} catch (e) {
			if (ctx.app.env === 'development') {
				console.error(e);
			}
		}
	}

	ctx.body = await ctx.render(`pages/` + (path === '/' ? '_index' : path) + '.html', data);
	ctx.maxAge = 5 * 60;
});

module.exports = router;
