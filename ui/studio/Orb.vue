<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import { ParticleOrb, type OrbState } from "../src/particle-orb";
const props = defineProps<{ state: OrbState }>();
const canvas = ref<HTMLCanvasElement>();
let orb: ParticleOrb;
onMounted(() => {
  orb = new ParticleOrb(canvas.value!, 44);
  orb.setState(props.state);
});
watch(
  () => props.state,
  (p) => orb.setState(p),
);
onBeforeUnmount(() => orb.destroy());
</script>
<template><canvas ref="canvas" aria-hidden="true" /></template>
