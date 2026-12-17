<template>
	<IntegrationsTileContainer>
		<div class="font-semibold">{{ props.tile.header }}</div>

		<div class="mb-1 flex items-center gap-2">
			<FallbackImage
				:src="`https://img.jsdelivr.com/github.com/${props.tile.github}.png`"
				:fallback="getImageAsset('icons/user.svg')"
				class="size-6 rounded-full"
			/>
			<span>{{ props.tile.author ?? props.tile.github }}</span>
		</div>

		<p class="text-sm">{{ props.tile.description }}</p>

		<a :href="props.tile.href" class="mt-auto w-fit text-sm underline" target="_blank" rel="noreferrer">
			Learn more
		</a>
	</IntegrationsTileContainer>
</template>

<script setup lang="ts">
	import getImageAsset from '~/utils/getImageAsset';

	interface CommunityTile {
		header: string;
		description: string;
		author?: string;
		github: string;
		href: string;
	}

	const props = defineProps({
		tile: {
			type: Object as PropType<CommunityTile>,
			required: true,
		},
	});
</script>
