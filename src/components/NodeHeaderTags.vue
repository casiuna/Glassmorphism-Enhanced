<script setup lang="ts">
import { computed } from 'vue'
import { parseNodeDisplayTags } from '@/utils/nodeDisplayTags'
import { isIpProfileTag } from '@/utils/nodeIpProfile'

const props = defineProps<{ tags?: string, visible: boolean }>()
// IP quality/type tags are rendered as dedicated pills next to the node name.
const tags = computed(() => props.visible ? parseNodeDisplayTags(props.tags).filter(tag => !isIpProfileTag(tag.text)) : [])

// Provider tags (`名称<厂商>`) default to the champagne-gold style; an explicit `<厂商:颜色>`
// or `<颜色>` gets a tinted pill whose text is blended toward the foreground for legibility.
// Plain tags keep the neutral style so existing setups do not suddenly turn colorful.
function tagStyle(tag: { hex: string, explicit: boolean, provider: boolean }) {
  if (tag.provider && !tag.explicit)
    return undefined
  if (tag.provider)
    return { color: `color-mix(in oklab, ${tag.hex} 70%, var(--foreground))`, backgroundColor: `${tag.hex}1f`, borderColor: `${tag.hex}4d` }
  if (tag.explicit)
    return { color: tag.hex, backgroundColor: `${tag.hex}1f`, borderColor: `${tag.hex}40` }
  return undefined
}
</script>

<template>
  <div v-if="tags.length" data-node-header-tags class="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1 self-start" aria-label="自定义标签">
    <span
      v-for="(tag, index) in tags" :key="`${index}-${tag.text}`"
      data-node-user-tag
      :data-node-provider-tag="tag.provider || undefined"
      :title="tag.provider ? `厂商：${tag.text}` : tag.text"
      class="inline-flex h-5 min-w-0 max-w-full items-center justify-center rounded-full border px-2 text-center text-[10px] font-medium leading-none"
      :class="tag.provider && !tag.explicit ? 'provider-gold' : !tag.explicit && 'border-muted-foreground/20 bg-slate-500/10 text-muted-foreground'"
      :style="tagStyle(tag)"
    ><span class="block min-w-0 truncate leading-none">{{ tag.text }}</span></span>
  </div>
</template>
