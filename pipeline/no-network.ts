/**
 * Test preload: `node --import ./pipeline/no-network.ts --test`.
 * Any test that reaches for the real network fails loudly instead of
 * quietly hammering ONS. Tests that need `fetch` install their own fake.
 */
globalThis.fetch = async (input) => {
  throw new Error(`Network access is blocked in tests: ${String(input)}`);
};
