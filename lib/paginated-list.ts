/** Load the complete scope using backend totals, even when portfolio filtering empties a page. */
export async function loadPaginatedList<T>(
  loadPage: (page: number) => Promise<unknown>,
  parseItems: (response: unknown) => T[],
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page += 1) {
    const response = await loadPage(page);
    items.push(...parseItems(response));
    const meta = response && typeof response === "object"
      ? (response as { meta?: { page?: unknown; page_size?: unknown; total?: unknown } }).meta
      : undefined;
    // Non-paginated responses are already complete.
    if (!meta) return items;
    const currentPage = Number(meta.page);
    const pageSize = Number(meta.page_size);
    const total = Number(meta.total);
    if (!Number.isInteger(currentPage) || currentPage !== page ||
        !Number.isInteger(pageSize) || pageSize < 1 ||
        !Number.isInteger(total) || total < 0) {
      throw new Error("Unable to load the complete list. Please refresh and try again.");
    }
    if (currentPage * pageSize >= total) return items;
  }
}
