import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../worker.js";

const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const owner = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const primary = "https://solana.example.test";
const fallback = "https://holders.example.test";
const accounts = [
  { address: "2".repeat(44), amount: "300", decimals: 2, uiAmountString: "3" },
  { address: "3".repeat(44), amount: "100", decimals: 2, uiAmountString: "1" }
];
const supply = { amount: "1000", decimals: 2, uiAmountString: "10" };
const successfulResponses = {
  getTokenLargestAccounts: { value: accounts },
  getTokenSupply: { value: supply },
  getAccountInfo: { value: { data: { parsed: { type: "mint", info: {
    supply: supply.amount, mintAuthority: null, freezeAuthority: owner
  } } } } },
  getMultipleAccounts: { value: accounts.map(() => ({ data: { parsed: { info: { owner } } } })) }
};

function mockRpc(t, result) {
  return t.mock.method(globalThis, "fetch", async (url, { body }) => {
    const { method } = JSON.parse(body);
    const value = result(url, method);
    return value === undefined
      ? Response.json({ error: { code: 429 } }, { status: 429 })
      : Response.json({ result: value });
  });
}

function requestHolders(bindings = {}, address = mint) {
  return worker.fetch(new Request("https://example.test/api/token-holders?mint=" + address), {
    HELIUS_RPC_URL: primary,
    ...bindings
  });
}

test("returns ranked accounts, owner details and authorities on a successful lookup", async t => {
  mockRpc(t, (_, method) => successfulResponses[method]);
  const response = await requestHolders();
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.holdersAvailable, true);
  assert.equal(data.ownerLookupSuccessful, true);
  assert.equal(data.holders[0].accountLabel, "Binance 3");
  assert.deepEqual(data.sharedOwners, [{ owner, tokenAccountCount: 2, combinedBalance: 400, supplyPercentage: 40 }]);
  assert.equal(data.mintAuthority, null);
  assert.equal(data.freezeAuthority, owner);
});

test("keeps authority and supply available when the provider cannot rank accounts", async t => {
  const rpc = mockRpc(t, (_, method) => method === "getTokenLargestAccounts" ? undefined : successfulResponses[method]);
  const response = await requestHolders();
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.holdersAvailable, false);
  assert.deepEqual(data.holders, []);
  assert.equal(data.ownerLookupSuccessful, false);
  assert.deepEqual(data.totalSupply, supply);
  assert.equal(data.mintAuthority, null);
  assert.equal(data.freezeAuthority, owner);
  assert.equal(rpc.mock.callCount(), 3);
});

test("uses a configured secondary provider for failed account rankings", async t => {
  mockRpc(t, (url, method) => {
    if (url === primary && method === "getTokenLargestAccounts") return { value: [null] };
    return successfulResponses[method];
  });
  const response = await requestHolders({ SOLANA_HOLDER_RPC_URL: fallback });
  const data = await response.json();
  assert.deepEqual(data.holders.map(account => account.address), accounts.map(account => account.address));
  assert.equal(data.holdersAvailable, true);
});

test("distinguishes a valid empty list, missing metadata and a total outage", async t => {
  mockRpc(t, (_, method) => method === "getTokenLargestAccounts" ? { value: [] } : undefined);
  const valid = await requestHolders();
  const data = await valid.json();
  assert.equal(data.holdersAvailable, true);
  assert.equal(data.mintAuthority, "unknown");
  assert.equal(data.freezeAuthority, "unknown");
  globalThis.fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal((await requestHolders()).status, 502);
  assert.equal((await requestHolders({}, "invalid")).status, 400);
});
