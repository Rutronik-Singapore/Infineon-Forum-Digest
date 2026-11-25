export const SITE_ORIGIN = 'https://community.infineon.com';
export const PAGES = [1, 2];
export const DISCUSSIONS_PER_PAGE = 10;
export const NAVIGATION_TIMEOUT_MS = 30_000;
export const RENDER_TIMEOUT_MS = 30_000;
export const DETAIL_TIMEOUT_MS = 30_000;

export function listingUrl(pageNumber) {
  return `${SITE_ORIGIN}/?profile.language=en#page=${pageNumber}&limit=${DISCUSSIONS_PER_PAGE}&tabs_value=forum`;
}
