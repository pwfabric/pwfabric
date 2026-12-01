/**
 * TEXT AS A SEARCH COMPARES IT (data-protocol §3, `contains` and
 * `startsWith`): case and accents ignored, the Turkish i's one letter.
 *
 * Plain `toLowerCase` lowers `I` to `i` and `İ` to `i̇` (i + a combining
 * dot), so "ızgara" did not find "Izgara" and "istanbul" did not find
 * "İstanbul" — builders added keyword fields to get around it. Both sides
 * are lowered the Turkish way (`I` → `ı`, `İ` → `i`), their accents taken
 * off (`ş` → `s`, `ö` → `o`, `é` → `e`), and `ı` written `i`: ı, I, i and İ
 * all match each other, and "isik" finds "Işık". The engine's query
 * applier and the `pwf dev` record store both compare through this one
 * function.
 *
 * @module @pwfabric/contracts/fabric/search-fold
 */
export function foldForSearch(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
}
