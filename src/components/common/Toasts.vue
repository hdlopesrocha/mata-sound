<script setup lang="ts">
import { useSystemStore } from '@/stores/system'
const system = useSystemStore()
</script>

<template>
  <Teleport to="body">
    <div class="toasts">
      <TransitionGroup name="toast">
        <div v-for="t in system.toasts" :key="t.id" class="toast" :class="t.type" @click="system.dismissToast(t.id)">
          <span class="dot" :class="t.type === 'error' ? 'err' : t.type === 'warning' ? 'warn' : t.type === 'success' ? 'ok' : 'accent'" />
          <span>{{ t.message }}</span>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toasts { position: fixed; right: 16px; bottom: 16px; z-index: 200; display: flex; flex-direction: column; gap: 8px; align-items: flex-end; pointer-events: none; }
.toast {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 420px;
  padding: 9px 13px;
  border-radius: 9px;
  background: rgba(12, 18, 30, 0.96);
  border: 1px solid var(--line-strong);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);
  font-size: 12px;
  color: var(--text-0);
  cursor: pointer;
}
.toast.error { border-color: rgba(255, 77, 90, 0.55); }
.toast.warning { border-color: rgba(255, 176, 32, 0.5); }
.toast.success { border-color: rgba(57, 229, 140, 0.45); }
.toast-enter-active, .toast-leave-active { transition: all 0.18s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(8px) scale(0.98); }
</style>
