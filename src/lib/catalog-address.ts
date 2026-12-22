/** Human-readable address for a catalog row. Same-origin paths stay relative. */
export function catalogAddress(href: string): string {
  if (!href) return href
  if (href.startsWith('/')) {
    return href.endsWith('/') ? href : `${href}/`
  }
  try {
    const url = new URL(href)
    const path = url.pathname === '/' ? '/' : url.pathname
    return `${url.host}${path}`
  } catch {
    return href
  }
}

/** Split a URL label so the browser can wrap after slashes, never mid-token. */
export function addressParts(label: string): string[] {
  return label.split(/(?<=\/)/).filter(Boolean)
}
