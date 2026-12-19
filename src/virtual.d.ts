/** The owner's Help chapters, rendered at build time by site/plugin.ts. */
declare module 'virtual:sandbox-help' {
  export interface HelpChapter { id: string; title: string; html: string; headings: { level: number; id: string; text: string }[]; text: string }
  const chapters: HelpChapter[];
  export default chapters;
  /** The build this page came from (compared with the site's version.json to offer updates). */
  export const build: { version: string; commit: string; deploy: string };
}
