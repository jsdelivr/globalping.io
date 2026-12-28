const MarkdownIt = require('markdown-it');
const { default: GithubSlugger } = require('github-slugger');
const got = require('./got');

const policies = new Map([
	[ 'terms-of-use', { title: 'Terms of Use' }],
	[ 'privacy-policy', { title: 'Privacy Policy' }],
	[ 'cookie-policy', { title: 'Cookie Policy' }],
]);
const CACHE_TTL = 5 * 60 * 1000;
const markdown = new MarkdownIt({ html: false, linkify: true });

markdown.linkify.set({ fuzzyLink: true });

// Use HTTPS for domains written without a scheme.
const normalizeLink = markdown.linkify.normalize.bind(markdown.linkify);

markdown.linkify.normalize = (match) => {
	if (match.schema) {
		return normalizeLink(match);
	}

	match.url = `https://${match.url}`;
};

markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
	tokens[index].attrSet('class', 'router-ignore');
	return renderer.renderToken(tokens, index, options);
};

// Keep existing links to policy sections and the responsive cookie table.
markdown.renderer.rules.heading_open = (tokens, index, options, env, renderer) => {
	tokens[index].attrSet('id', `id-${env.slugger.slug(tokens[index + 1].content)}`);
	return renderer.renderToken(tokens, index, options);
};

markdown.renderer.rules.table_open = () => '<div class="table-responsive"><table class="table table-striped">';
markdown.renderer.rules.table_close = () => '</table></div>';

const refreshPolicy = async (policy, file) => {
	try {
		let source = await got.get(`https://raw.githubusercontent.com/jsdelivr/globalping/master/docs/terms/${file}`, {
			timeout: 5000,
			retry: 0,
		}).text();

		if (!source.trim()) {
			throw new Error(`Empty policy document: ${file}`);
		}

		policy.html = markdown.render(source, { slugger: new GithubSlugger() });
		policy.expires = Date.now() + CACHE_TTL;
	} catch (error) {
		// Avoid blocking every request on GitHub while serving the last good copy.
		policy.expires = Date.now() + 30_000;
		log.warn(`Failed to refresh ${policy.title}.`, error);
	} finally {
		policy.refresh = null;
	}
};

module.exports = async (currentPolicy) => {
	let policy = policies.get(currentPolicy) || policies.get('terms-of-use');
	let file = `${encodeURIComponent(policy.title)}.md`;

	if (!policy.html || policy.expires <= Date.now()) {
		policy.refresh ||= refreshPolicy(policy, file);
		await policy.refresh;
	}

	return {
		policyHtml: policy.html,
		policyUrl: `https://github.com/jsdelivr/globalping/blob/master/docs/terms/${file}`,
	};
};
