<!-- SPDX-License-Identifier: MIT -->
<!-- The default layout with the site's two additions: the unreleased banner above the nav, and the footer that names
     the version, under every guide and under the start page. -->
<script setup lang="ts">
import { computed } from "vue";
import { useData } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";

const { theme } = useData();
const evo = computed(() => (theme.value as { evo: { version: string; release: boolean } }).evo);
</script>

<template>
  <DefaultTheme.Layout>
    <template #layout-top>
      <div v-if="!evo.release" class="evo-banner" role="note">Unreleased: documents main</div>
    </template>
    <template #doc-after>
      <footer class="evo-footer">
        <span>Documents Evo Auth {{ evo.version }}</span>
        <span>MIT licence</span>
      </footer>
    </template>
    <template #page-bottom>
      <footer class="evo-footer evo-footer--page">
        <span>Documents Evo Auth {{ evo.version }}</span>
        <span>MIT licence</span>
      </footer>
    </template>
  </DefaultTheme.Layout>
</template>
