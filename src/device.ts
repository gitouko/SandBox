/**
 * How freely this device lets a page keep things in memory (0.3.4). Only the sizes of caches depend on
 * it, never what is drawn, heard or saved. Chrome states the device's memory; Safari and Firefox do
 * not, and there a touch screen is taken for a phone or tablet, which closes a page that holds too much.
 */
export const limitedMemory: boolean = (() => {
  if (typeof navigator === 'undefined') return false;
  const stated = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return stated !== undefined ? stated <= 4 : navigator.maxTouchPoints > 1;
})();
