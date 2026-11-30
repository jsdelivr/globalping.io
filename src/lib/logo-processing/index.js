const sharp = require('sharp');

const LUMINANCE_THRESHOLD = 230;
const ALPHA_THRESHOLD = 0.1;
const TRIM_TOLERANCE = 10;
const DEFAULT_DOMAIN_PADDING = 10;
const FALLBACK_PADDING_RATIO = .175;
const DISC_EDGE_START = .85;
const DISC_EDGE_END = .95;
const MIN_DISC_EDGE_COVERAGE = .98;
const DISC_SCALE = .88;
const ROUND_COVERAGE_START = .5;
const ROUND_COVERAGE_END = .75;

/**
 * Extracts the RGBA colors of the 4 corners of the image.
 */
const getCornerColors = ({ data, info }) => {
	let { width, height, channels } = info;
	let getPixelIndex = (x, y) => (y * width + x) * channels;

	return [
		getPixelIndex(0, 0),
		getPixelIndex(width - 1, 0),
		getPixelIndex(0, height - 1),
		getPixelIndex(width - 1, height - 1),
	].map(idx => ({
		r: data[idx],
		g: data[idx + 1],
		b: data[idx + 2],
		a: data[idx + 3],
	}));
};

const getAverageColor = (colors) => {
	let average = channel => Math.round(colors.reduce((sum, color) => sum + color[channel], 0) / colors.length);

	return {
		r: average('r'),
		g: average('g'),
		b: average('b'),
		alpha: average('a') / 255,
	};
};

/**
 * Measures the visible content against the circle around its box: how far it reaches, how much of it there is,
 * and whether it covers the edge of that circle, i.e. brings its own round or square background.
 */
const measureInCircle = ({ data, info }, box) => {
	let { width, height, channels } = info;
	let centerX = box.left + (box.width / 2);
	let centerY = box.top + (box.height / 2);
	let boxRadius = Math.max(box.width, box.height) / 2;
	let contentRadius = 0;
	let contentArea = 0;
	let edgeArea = 0;
	let edgeCoverage = 0;

	for (let y = Math.floor(centerY - boxRadius); y < centerY + boxRadius; y++) {
		for (let x = Math.floor(centerX - boxRadius); x < centerX + boxRadius; x++) {
			let alpha = x < 0 || y < 0 || x >= width || y >= height ? 0 : data[(((y * width) + x) * channels) + 3] / 255;
			let distance = Math.hypot(x + .5 - centerX, y + .5 - centerY);

			contentArea += alpha;

			if (alpha > ALPHA_THRESHOLD) {
				contentRadius = Math.max(contentRadius, distance);
			}

			if (distance >= DISC_EDGE_START * boxRadius && distance < DISC_EDGE_END * boxRadius) {
				edgeArea++;
				edgeCoverage += alpha;
			}
		}
	}

	return { contentRadius, contentArea, hasFilledEdge: edgeArea > 0 && edgeCoverage >= MIN_DISC_EDGE_COVERAGE * edgeArea };
};

/**
 * Zoom that crops the flat margin around a pattern which already reaches past the circle, e.g. a GitHub identicon.
 * Any other content keeps its framing.
 */
const getFlatMarginZoom = ({ data, info }, box) => {
	let getPixelIndex = (x, y) => ((y * info.width) + x) * info.channels;
	let background = getPixelIndex(box.left, box.top);
	let isBackground = idx => data[idx + 3] === 255 && [ 0, 1, 2 ].every(channel => Math.abs(data[idx + channel] - data[background + channel]) <= TRIM_TOLERANCE);
	let centerX = box.left + (box.width / 2);
	let centerY = box.top + (box.height / 2);
	let contentRadius = 0;
	let zoom = Infinity;

	for (let y = box.top; y < box.top + box.height; y++) {
		for (let x = box.left; x < box.left + box.width; x++) {
			if (isBackground(getPixelIndex(x, y))) {
				continue;
			}

			let offsetX = Math.abs(x + .5 - centerX);
			let offsetY = Math.abs(y + .5 - centerY);
			contentRadius = Math.max(contentRadius, Math.hypot(offsetX, offsetY));
			zoom = Math.min(zoom, box.width / 2 / (offsetX + .5), box.height / 2 / (offsetY + .5));
		}
	}

	return contentRadius > Math.min(box.width, box.height) / 2 ? Math.max(1, zoom) : 1;
};

/**
 * Fits an avatar into a centered circle as a badge: content with its own background (photos, tiles, discs)
 * is cut into a slightly smaller disc, and transparent logos are scaled to touch the circle,
 * shrinking towards the disc size as they get closer to a full disc, so they all carry a similar weight.
 */
const processGitHubAvatar = async (imageBuffer, padding, size) => {
	let pixels = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

	size = size ?? pixels.info.width;
	padding = padding ?? 0;
	let innerSize = size - (2 * padding);

	if (innerSize <= 0) {
		throw new Error('Padding is too large for the image dimensions.');
	}

	let { info: trimmed } = await sharp(pixels.data, { raw: { width: pixels.info.width, height: pixels.info.height, channels: pixels.info.channels } })
		.trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: TRIM_TOLERANCE })
		.raw()
		.toBuffer({ resolveWithObject: true });

	let box = { left: Math.abs(trimmed.trimOffsetLeft || 0), top: Math.abs(trimmed.trimOffsetTop || 0), width: trimmed.width, height: trimmed.height };
	let { contentRadius, contentArea, hasFilledEdge } = measureInCircle(pixels, box);

	// the avatar has its own background (a photo, tile, disc or identicon), so it becomes a smaller disc
	if (hasFilledEdge) {
		let discSize = innerSize - (2 * Math.round(innerSize * (1 - DISC_SCALE) / 2));
		let discMargin = padding + ((innerSize - discSize) / 2);
		let zoom = getFlatMarginZoom(pixels, box);
		let width = Math.round(box.width / zoom);
		let height = Math.round(box.height / zoom);

		// crop the zoomed area, resize it to the disc size, cut it into a circle and add the transparent margin around it
		return sharp(imageBuffer)
			.extract({ left: box.left + Math.floor((box.width - width) / 2), top: box.top + Math.floor((box.height - height) / 2), width, height })
			.resize(discSize, discSize, { fit: 'cover' })
			.composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${discSize}" height="${discSize}"><circle cx="${discSize / 2}" cy="${discSize / 2}" r="${discSize / 2}"/></svg>`), blend: 'dest-in' }])
			.extend({ top: discMargin, bottom: discMargin, left: discMargin, right: discMargin, background: { r: 0, g: 0, b: 0, alpha: 0 } })
			.png()
			.toBuffer();
	}

	// a transparent logo is scaled until its furthest pixel touches the circle
	let scale = Math.min((innerSize / 2) / (contentRadius + Math.SQRT1_2), innerSize / Math.max(box.width, box.height));
	let coverage = contentArea * (scale ** 2) / (Math.PI * ((innerSize / 2) ** 2));
	let roundness = Math.min(1, Math.max(0, (coverage - ROUND_COVERAGE_START) / (ROUND_COVERAGE_END - ROUND_COVERAGE_START)));
	scale *= 1 - ((1 - DISC_SCALE) * roundness);
	// round down to the canvas parity, so the content is centered exactly and never grows past the circle
	let fitSide = side => Math.max(1, size - (2 * Math.ceil((size - (side * scale)) / 2)));
	let width = fitSide(box.width);
	let height = fitSide(box.height);
	let left = Math.round((size - width) / 2);
	let top = Math.round((size - height) / 2);

	return sharp(pixels.data, { raw: { width: pixels.info.width, height: pixels.info.height, channels: pixels.info.channels } })
		.extract(box)
		.resize(width, height, { fit: 'fill' })
		.extend({
			top,
			bottom: size - height - top,
			left,
			right: size - width - left,
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		})
		.png()
		.toBuffer();
};

/**
 * See https://en.wikipedia.org/wiki/Relative_luminance
 */
const calculateLuminance = (r, g, b) => {
	return (0.299 * r) + (0.587 * g) + (0.114 * b);
};

/**
 * Applies padding while maintaining the dimensions of the image
 */
const applyPadding = (sharpInstance, metadata, padding, bgColor) => {
	let aspectRatio = metadata.width / metadata.height;
	let horizontalPadding = Math.round(padding * aspectRatio);

	let innerWidth = metadata.width - (2 * horizontalPadding);
	let innerHeight = metadata.height - (2 * padding);

	if (innerWidth <= 0 || innerHeight <= 0) {
		throw new Error('Padding is too large for the image dimensions.');
	}

	let topPad = Math.floor((metadata.height - innerHeight) / 2);
	let bottomPad = metadata.height - innerHeight - topPad;
	let leftPad = Math.floor((metadata.width - innerWidth) / 2);
	let rightPad = metadata.width - innerWidth - leftPad;

	return sharpInstance
		.resize({
			width: innerWidth,
			height: innerHeight,
			fit: 'fill',
		})
		.extend({
			top: topPad,
			bottom: bottomPad,
			left: leftPad,
			right: rightPad,
			background: bgColor,
		});
};

const processDomainLogo = async (imageBuffer, { padding, size, extraPaddingRatio }) => {
	let hasCustomPadding = padding !== null;
	let sharpInstance = sharp(imageBuffer);

	let metadata = await sharpInstance.metadata();
	let originalWidth = metadata.width;
	let aspectRatio = metadata.width / metadata.height;
	padding = padding ?? DEFAULT_DOMAIN_PADDING;

	let pixels = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	let cornerColors = getCornerColors(pixels);
	let bgColor = getAverageColor(cornerColors);
	let luminance = calculateLuminance(bgColor.r, bgColor.g, bgColor.b);

	// if the background is light enough, trim the logo
	if (luminance >= LUMINANCE_THRESHOLD || bgColor.alpha <= ALPHA_THRESHOLD) {
		// trim without maintaining the aspect ratio or center pixel
		let { info: trimInfo } = await sharp(imageBuffer)
			.trim({
				background: bgColor,
				threshold: TRIM_TOLERANCE,
			})
			.toBuffer({ resolveWithObject: true });

		// find margins of the trim
		let leftMargin = Math.abs(trimInfo.trimOffsetLeft || 0);
		let topMargin = Math.abs(trimInfo.trimOffsetTop || 0);
		let rightMargin = metadata.width - trimInfo.width - leftMargin;
		let bottomMargin = metadata.height - trimInfo.height - topMargin;

		// find the maximum safe trim boundaries on each axis
		let maxSafeTrimX = Math.min(leftMargin, rightMargin);
		let maxSafeTrimY = Math.min(topMargin, bottomMargin);

		// ensure the trim maintains the aspect ratio and is centered on the image
		let finalTrimY = Math.min(maxSafeTrimY, maxSafeTrimX / aspectRatio);
		let finalTrimX = finalTrimY * aspectRatio;

		finalTrimX = Math.floor(finalTrimX);
		finalTrimY = Math.floor(finalTrimY);

		// apply the trim
		if (finalTrimX > 0 || finalTrimY > 0) {
			sharpInstance = sharpInstance.extract({
				left: finalTrimX,
				top: finalTrimY,
				width: metadata.width - (finalTrimX * 2),
				height: metadata.height - (finalTrimY * 2),
			});

			metadata = {
				...metadata,
				width: metadata.width - (finalTrimX * 2),
				height: metadata.height - (finalTrimY * 2),
			};
		}
	}

	padding += Math.round(metadata.width * extraPaddingRatio);

	if (size) {
		let aspectRatio = metadata.width / metadata.height;

		if (!hasCustomPadding) {
			padding = Math.round(padding * size / originalWidth);
		}

		sharpInstance = sharpInstance.resize({
			width: size,
			fit: 'inside',
			withoutEnlargement: false,
		});

		metadata = {
			...metadata,
			width: size,
			height: Math.round(size / aspectRatio),
		};
	}

	if (padding) {
		sharpInstance = applyPadding(sharpInstance, metadata, padding, bgColor);
	}

	return sharpInstance.png().toBuffer();
};

const fetchLogo = url => fetch(url, { headers: { Accept: 'image/png' } });

const processLogoResponse = async (response, processImage) => {
	if (!response.ok) {
		return {
			error: {
				status: response.status,
				message: response.statusText || 'Failed to fetch upstream image',
			},
		};
	}

	let imageBuffer = Buffer.from(await response.arrayBuffer());

	return { image: await processImage(imageBuffer) };
};

const processingError = { error: { status: 500, message: 'Failed to process logo' } };

module.exports.getDomainLogo = async (domain, padding, size) => {
	let defaultUrl = `https://img.jsdelivr.com/img.logo.dev/${domain}?format=png`;
	let strictUrl = `${defaultUrl}&fallback=404`; // forces a 404 response if the logo is unavailable

	try {
		let response = await fetchLogo(strictUrl);
		let isFallback = response.status === 404;

		if (isFallback) {
			response = await fetchLogo(defaultUrl);
		}

		return await processLogoResponse(response, imageBuffer => processDomainLogo(imageBuffer, {
			padding,
			size,
			extraPaddingRatio: isFallback ? FALLBACK_PADDING_RATIO : 0,
		}));
	} catch {
		return processingError;
	}
};

module.exports.getGitHubAvatar = async (id, padding, size) => {
	try {
		let response = await fetchLogo(`https://img.jsdelivr.com/avatars.githubusercontent.com/u/${id}`);

		return await processLogoResponse(response, imageBuffer => processGitHubAvatar(imageBuffer, padding, size));
	} catch {
		return processingError;
	}
};
