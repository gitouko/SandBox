/** Diagnostics without the person's names (0.3.0): what a bug report may show of a project. */

/** Replaces every name the person gave (the project's file, media entries, tracks) with a neutral placeholder. */
export function redact(text: string, names: readonly string[]): string {
  let out = text;
  for (const n of [...new Set(names)].filter((x) => x && x.length >= 3).sort((a, b) => b.length - a.length)) out = out.split(n).join('‹name›');
  // Anything that looks like a path on a computer (Windows, network shares, Unix homes and mounts).
  // A drive letter counts only after a non-letter (the "p:/" of "https://" is not one).
  out = out.replace(/(^|[^A-Za-z])(?:[A-Za-z]:[\\/]|\\\\[^\s\\]+\\|\/(?:Users|home|mnt|Volumes|media|tmp|var)\/)[^\s'";]*/g, '$1‹path›');
  // And any other single-word file name with a media or project extension. (Names with spaces are
  // caught by `names`, which holds every file the session touched.)
  return out.replace(/[^\s:'"(),;\\/›]{1,200}\.(?:mp4|m4v|mov|mkv|webm|avi|wmv|mp3|wav|m4a|aac|ogg|opus|flac|png|jpe?g|webp|gif|veg|sbx)\b/gi, '‹file›');
}
