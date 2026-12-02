import { describe, expect, test } from "bun:test";

import { reconcileWith } from "../reconcile.js";

describe("entrega reconcile", () => {
  test("status is not synced in the background", () => {
    const policy = reconcileWith({ status: null });
    expect(policy.status).toBeUndefined();
    expect(policy.impediment).toBeDefined();
  });
});