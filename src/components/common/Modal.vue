<script setup lang="ts">
import Icon from './Icon.vue'

withDefaults(defineProps<{ open: boolean; title?: string; width?: string; sub?: string }>(), {
  title: '',
  width: '640px',
  sub: '',
})
const emit = defineEmits<{ (e: 'close'): void }>()
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="open" class="modal-backdrop" @pointerdown.self="emit('close')">
        <div class="modal panel" :style="{ width, maxWidth: '94vw' }" role="dialog" aria-modal="true">
          <div class="panel-head modal-head">
            <div class="modal-title">
              <span class="panel-title">{{ title }}</span>
              <span v-if="sub" class="modal-sub muted">{{ sub }}</span>
            </div>
            <button class="btn ghost icon sm" data-tip="Close" @click="emit('close')"><Icon name="close" :size="14" /></button>
          </div>
          <div class="modal-body scroll-y">
            <slot />
          </div>
          <div v-if="$slots.footer" class="modal-foot">
            <slot name="footer" />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(2, 5, 10, 0.72);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.modal { display: flex; flex-direction: column; max-height: 88vh; }
.modal-head { height: 42px; padding: 0 10px 0 16px; }
.modal-title { display: flex; align-items: baseline; gap: 10px; flex: 1; min-width: 0; }
.modal-sub { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modal-body { padding: 16px; }
.modal-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 16px; border-top: 1px solid var(--line); }
</style>
