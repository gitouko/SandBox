import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs so the build works from any static folder or subpath.
  base: './',
  build: { target: 'es2022', sourcemap: true },
});
