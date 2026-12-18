/**
 * The owner's SandBox artwork (0.3.0), served from the site's `brand/` folder beside the editor's
 * page. Addressed relative to the page, so the editor works at any path (`/editor/`, a subfolder,
 * the development server).
 */
export const brandUrl = (file: string): string => new URL(`../brand/${file}`, document.baseURI).href;
