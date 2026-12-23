/**
 * The browser's own navigation, in one place a test can watch: what the
 * runner does when the page a link asked for cannot be had (no connection),
 * so the visitor is never left at a moved address under the old page.
 */
export const documentNavigation = {
  go(href: string): void {
    window.location.assign(href)
  },
}
