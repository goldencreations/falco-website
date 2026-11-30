import assert from "node:assert/strict";
import test from "node:test";
import { loadPaginatedList } from "./paginated-list";

const parse = (response: unknown) => (response as { data: { id: number; principal: number }[] }).data;

test("loads older loans beyond 100 for search, totals and eight-row pagination", async () => {
  const rows = Array.from({ length: 240 }, (_, i) => ({ id: 240 - i, principal: 1000 }));
  const requested: number[] = [];
  const result = await loadPaginatedList(async (page) => {
    requested.push(page);
    return { data: rows.slice((page - 1) * 100, page * 100), meta: { page, page_size: 100, total: rows.length } };
  }, parse);
  assert.deepEqual(requested, [1, 2, 3]);
  assert.deepEqual(result, rows);
  assert.equal(result.find((row) => row.id === 12)?.id, 12);
  assert.equal(result.reduce((sum, row) => sum + row.principal, 0), 240000);
  assert.equal(Math.ceil(result.length / 8), 30);
});

test("continues past an empty officer-filtered intermediate page using backend metadata", async () => {
  const requested: number[] = [];
  const result = await loadPaginatedList(async (page) => {
    requested.push(page);
    return { data: page === 2 ? [] : [{ id: page, principal: 100 }], meta: { page, page_size: 100, total: 240 } };
  }, parse);
  assert.deepEqual(requested, [1, 2, 3]);
  assert.deepEqual(result.map((row) => row.id), [1, 3]);
});

test("uses actual backend page size rather than assuming the requested size", async () => {
  const requested: number[] = [];
  await loadPaginatedList(async (page) => {
    requested.push(page);
    return { data: [], meta: { page, page_size: 50, total: 140 } };
  }, parse);
  assert.deepEqual(requested, [1, 2, 3]);
});

test("handles empty scope and a single exact full page without unnecessary requests", async () => {
  for (const total of [0, 100]) {
    let calls = 0;
    const result = await loadPaginatedList(async (page) => {
      calls++;
      return { data: [], meta: { page, page_size: 100, total } };
    }, parse);
    assert.equal(calls, 1);
    assert.deepEqual(result, []);
  }
});

test("rejects a later page failure instead of returning misleading partial totals", async () => {
  await assert.rejects(loadPaginatedList(async (page) => {
    if (page === 2) throw new Error("Forbidden");
    return { data: [{ id: 1, principal: 100 }], meta: { page, page_size: 100, total: 140 } };
  }, parse), /Forbidden/);
});

test("rejects a nonadvancing page or invalid metadata instead of looping", async () => {
  await assert.rejects(loadPaginatedList(async () => ({ data: [], meta: { page: 1, page_size: 100, total: 140 } }), parse), /complete list/);
  await assert.rejects(loadPaginatedList(async () => ({ data: [], meta: { page: 1, page_size: 0, total: 140 } }), parse), /complete list/);
});

test("supports an already complete nonpaginated list", async () => {
  assert.deepEqual(await loadPaginatedList(async () => ({ data: [{ id: 12, principal: 1800000 }] }), parse), [{ id: 12, principal: 1800000 }]);
});
