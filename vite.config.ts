import { defineConfig } from 'vite';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxSite } from './site/plugin.ts';

// The project folder as a native path (spaces, `~`, other letters and Windows drives included).
const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root,
  // Relative asset URLs so the build works from any static folder or subpath.
  base: './',
  // Separate pages, not a single-page app: an unknown address is a 404, never the homepage.
  appType: 'mpa',
  plugins: [sandboxSite(root)],
  build: {
    target: 'es2022',
    sourcemap: true,
    // The public homepage (index.html) and the editor (editor/index.html) are separate pages: the
    // homepage loads no editor code and works in any browser.
    rolldownOptions: { input: { home: 'index.html', editor: 'editor/index.html' } },
  },
});
