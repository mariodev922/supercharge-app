import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBoostPaymentOrder, verifyBoostPayment } from "../boost-payments.mjs";

const recipient = "2".repeat(44);
const owner = "3".repeat(44);
const signature = "4".repeat(88);
const otherSignature = "5".repeat(88);
const rpcUrl = "https://rpc.example.test";
const memoProgram = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

async function setup(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync(new URL("../migrations/0001_boost_payment_orders.sql", import.meta.url), "utf8"));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...values) {
          return {
            async run() { return statement.run(...values); },
            async first() { return statement.get(...values) ?? null; }
          };
        }
      };
    }
  };
  const createOrder = () => createBoostPaymentOrder(db, { recipient, owner, amount: "1000000" });
  const reference = await createOrder();
  const balance = {
    accountIndex: 1,
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    owner,
    programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
  };
  const result = {
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: [{ pubkey: owner }, { pubkey: recipient, writable: true }],
        instructions: [{ programId: memoProgram, parsed: reference }]
      }
    },
    meta: {
      err: null,
      preTokenBalances: [{ ...balance, uiTokenAmount: { amount: "2000000", decimals: 6 } }],
      postTokenBalances: [{ ...balance, uiTokenAmount: { amount: "3000000", decimals: 6 } }]
    }
  };
  const verify = (ref = reference, sig = signature, transaction = result) => (
    verifyBoostPayment(db, rpcUrl, ref, sig, async (url, options) => {
      assert.equal(url, rpcUrl);
      const request = JSON.parse(options.body);
      assert.equal(request.method, "getTransaction");
      assert.deepEqual(request.params, [sig, {
        commitment: "finalized",
        encoding: "jsonParsed",
        maxSupportedTransactionVersion: 0
      }]);
      return Response.json({ result: transaction });
    })
  );
  return { db, reference, createOrder, result, verify };
}

test("records a finalized payment once and permits retries of the same payment", async t => {
  const { reference, verify, createOrder } = await setup(t);
  assert.deepEqual(await Promise.all([verify(), verify()]), ["verified", "verified"]);
  assert.equal(await verify(reference, otherSignature), "already_paid");
  assert.equal(await verify(await createOrder()), "payment_mismatch");
});

test("the database prevents a signature from paying two orders", async t => {
  const { reference, createOrder, result, verify } = await setup(t);
  const secondReference = await createOrder();
  assert.notEqual(reference, secondReference);
  const secondResult = structuredClone(result);
  secondResult.transaction.message.instructions[0].parsed = secondReference;
  assert.deepEqual((await Promise.all([
    verify(), verify(secondReference, signature, secondResult)
  ])).sort(), ["signature_used", "verified"]);
});

for (const [name, mutate] of Object.entries({
  underpayment: tx => { tx.meta.postTokenBalances[0].uiTokenAmount.amount = "2999999"; },
  overpayment: tx => { tx.meta.postTokenBalances[0].uiTokenAmount.amount = "3000001"; },
  "wrong mint": tx => { tx.meta.postTokenBalances[0].mint = owner; },
  "wrong owner": tx => { tx.meta.postTokenBalances[0].owner = recipient; },
  "wrong recipient": tx => { tx.transaction.message.accountKeys[1].pubkey = owner; },
  "wrong signature": tx => { tx.transaction.signatures[0] = otherSignature; },
  "missing memo": tx => { tx.transaction.message.instructions = []; },
  "multiple memos": tx => { tx.transaction.message.instructions.push({ programId: memoProgram }); },
  "failed transaction": tx => { tx.meta.err = { InstructionError: [0, "Custom"] }; },
  "missing balance data": tx => { tx.meta.preTokenBalances = null; }
})) {
  test(`rejects ${name} and leaves the order payable`, async t => {
    const { reference, result, verify } = await setup(t);
    const invalid = structuredClone(result);
    mutate(invalid);
    assert.equal(await verify(reference, signature, invalid), "payment_mismatch");
    assert.equal(await verify(), "verified");
  });
}

test("handles missing transactions, invalid signatures and RPC outages", async t => {
  const { db, reference, verify } = await setup(t);
  assert.equal(await verify(reference, signature, null), "pending");
  assert.equal(await verify(reference, "invalid"), "invalid_signature");
  assert.equal(await verify("unknown"), "unknown_order");
  await assert.rejects(
    verifyBoostPayment(db, rpcUrl, reference, signature, async () => new Response(null, { status: 503 })),
    /RPC unavailable/
  );
  assert.equal(await verify(), "verified");
});
