// Unit tests live next to the code (src/**/*.test.ts). tests/ holds the Playwright end-to-end specs, which vitest
// must not pick up.
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(viteConfig, defineConfig({ test: { include: ['src/**/*.test.ts'] } }));
