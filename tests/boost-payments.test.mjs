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
  sqlite.exec(readFileSync(new URL("../migrations/0002_boost_listing_terms.sql", import.meta.url), "utf8"));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...values) {
          return {
            async run() { return statement.run(...values); },
            async first() { return statement.get(...values) ?? null; },
            async all() { return { results: statement.all(...values) }; }
          };
        }
      };
    }
  };
  const createOrder = () => createBoostPaymentOrder(db, { recipient, owner, amount: "1000000", tokenMint: recipient, durationSeconds: 86400 });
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

test("BOOST preview form creates and verifies test orders through the Worker", async t => {
  const { runInNewContext } = await import("node:vm");
  const { default: worker } = await import("../worker.js");
  const { db } = await setup(t);
  const endpoint = "https://supercharge.example/api/boost-payment-preview";
  const disabled = await worker.fetch(new Request(endpoint), { BOOST_PREVIEW_DB: db });
  assert.equal(disabled.status, 404);

  const env = { BOOST_PREVIEW_DB: db, BOOST_PAYMENT_PREVIEW: "enabled" };
  const forbidden = await worker.fetch(new Request(endpoint, {
    method: "POST", headers: { origin: "https://other.example" }
  }), env);
  assert.equal(forbidden.status, 403);

  const elements = new Map();
  function getElementById(id) {
    if (!elements.has(id)) {
      const listeners = new Map();
      elements.set(id, {
        hidden: true, style: {}, children: [],
        querySelectorAll() { return []; },
        replaceChildren(...children) { this.children = children; },
        addEventListener(type, listener) { listeners.set(type, listener); },
        dispatch(type) { return listeners.get(type)({ preventDefault() {} }); }
      });
    }
    return elements.get(id);
  }

  const calls = [];
  const app = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const script = app.match(/<script>\s*(let boostLookupRequest = 0;[\s\S]*?)<\/script>/)[1];
  runInNewContext(script, {
    document: {
      getElementById,
      createElement() {
        return {
          children: [], dataset: {},
          append(...children) { this.children.push(...children); },
          setAttribute() {},
          addEventListener() {}
        };
      }
    },
    setTimeout(callback, milliseconds) { return setTimeout(callback, milliseconds).unref(); },
    clearTimeout,
    createTokenResearchButton() { return {}; },
    fetch(path, options = {}) {
      if (options.body) calls.push(JSON.parse(options.body));
      const url = new URL(path, endpoint);
      const headers = new Headers(options.headers);
      headers.set("origin", url.origin);
      return worker.fetch(new Request(url, { ...options, headers }), env);
    }
  });
  await new Promise(resolve => setImmediate(resolve));

  const form = getElementById("boostPaymentSimulator");
  const scenario = getElementById("boostPaymentScenario");
  const status = getElementById("boostPaymentStatus");
  const reset = getElementById("boostResetPayment");
  assert.equal(form.hidden, false);
  getElementById("boostPreviewToken").textContent = recipient;

  for (const [value, message] of [
    ["pending", "Simulated transaction is awaiting finalization."],
    ["wrong_amount", "Simulated payment rejected. The amount was incorrect."],
    ["exact", "Simulated payment verified."],
    ["exact", "Simulated payment verified."],
    ["wrong_amount", "This test order already has a verified payment."]
  ]) {
    scenario.value = value;
    await form.dispatch("submit");
    assert(status.textContent.startsWith(message));
  }
  const firstReference = calls[1].reference;
  const order = await db.prepare(
    "SELECT token_mint, amount, listing_duration_seconds, verified_at FROM boost_payment_orders WHERE reference = ?"
  ).bind(firstReference).first();
  assert.equal(order.token_mint, recipient);
  assert.equal(order.amount, "10000000");
  assert.equal(order.listing_duration_seconds, 86400);
  assert(order.verified_at > 0);
  const sponsored = getElementById("boostSponsoredListings");
  const matchingListings = () => sponsored.children.filter(item =>
    item.children[0].dataset.listing.endsWith(":" + recipient));
  assert.equal(matchingListings().length, 1);
  assert.equal(calls.filter(call => call.action === "create").length, 1);
  assert(calls.slice(1).every(call => call.reference === firstReference));

  reset.dispatch("click");
  assert.equal(status.textContent, "");
  scenario.value = "exact";
  await form.dispatch("submit");
  assert.match(status.textContent, /^Simulated payment verified\. Your test listing ends /);
  assert.equal(calls.filter(call => call.action === "create").length, 2);
  assert.notEqual(calls.at(-1).reference, firstReference);

  assert.equal(matchingListings().length, 1, "Repeated promotions show one listing per token");
  await db.prepare("UPDATE boost_payment_orders SET verified_at = unixepoch() - 86400").bind().run();
  const publicPreview = await worker.fetch(new Request(endpoint), env);
  assert.deepEqual(await publicPreview.json(), { enabled: true, listings: [] });

  getElementById("boostToken").dispatch("input");
  assert.equal(status.textContent, "");
  assert.equal(getElementById("boostPreview").style.display, "none");
});

test("Devnet orders verify through Devnet RPC and stay outside the simulator", async t => {
  const { default: worker } = await import("../worker.js");
  const { db, result, reference: simulationReference } = await setup(t);
  const origin = "https://supercharge.example";
  const env = {
    BOOST_PREVIEW_DB: db, BOOST_PAYMENT_PREVIEW: "enabled", BOOST_DEVNET: "enabled",
    BOOST_DEVNET_OWNER: owner, BOOST_DEVNET_RECIPIENT: recipient
  };
  const post = (path, body, bindings = env) => worker.fetch(new Request(origin + path, {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body)
  }), bindings);
  const devnet = "/api/boost-devnet";
  const simulation = "/api/boost-payment-preview";
  const create = { action: "create", tokenMint: recipient };
  assert.equal((await post(devnet, create, {})).status, 404);
  const created = await post(devnet, create);
  assert.equal(created.status, 201);
  const order = await created.json();
  assert.equal(order.network, "devnet");
  assert.equal(order.amount, "10000000");
  assert.equal(order.memo, order.reference);
  assert.equal((await post(simulation, {
    action: "verify", reference: order.reference, scenario: "exact"
  })).status, 400);
  assert.equal((await post(devnet, {
    action: "verify", reference: simulationReference, signature
  })).status, 400);
  result.transaction.message.instructions[0].parsed = order.memo;
  result.meta.postTokenBalances[0].uiTokenAmount.amount = "12000000";
  const verify = { action: "verify", reference: order.reference, signature };
  t.mock.method(globalThis, "fetch", async (rpc, options) => {
    assert.equal(rpc, "https://api.devnet.solana.com");
    assert.equal(JSON.parse(options.body).params[1].commitment, "finalized");
    return Response.json({ result });
  });
  assert.deepEqual(await (await post(devnet, verify)).json(), { result: "payment_mismatch" });
  for (const entry of [...result.meta.preTokenBalances, ...result.meta.postTokenBalances]) {
    entry.mint = order.mint;
  }
  const readDevnetListings = async () => {
    const response = await worker.fetch(new Request(origin + devnet), env);
    assert.equal(response.status, 200);
    return (await response.json()).listings;
  };
  assert.deepEqual(await readDevnetListings(), []);
  assert.deepEqual(await (await post(devnet, verify)).json(), { result: "verified" });
  const [listing] = await readDevnetListings();
  assert.equal(listing.tokenMint, recipient);
  assert.ok(listing.endsAt > Date.now() / 1000);
  assert.deepEqual(await (await post(devnet, verify)).json(), { result: "verified" });
  assert.deepEqual(await readDevnetListings(), [listing]);
  await db.prepare("UPDATE boost_payment_orders SET verified_at = unixepoch() - 86400 WHERE reference = ?")
    .bind(order.reference).run();
  assert.deepEqual(await readDevnetListings(), []);
  const listingResponse = await worker.fetch(new Request(origin + simulation), env);
  assert.deepEqual((await listingResponse.json()).listings, []);
});

test("Devnet checkout prepares an unsigned transfer and signed memo for Phantom", async t => {
  const { handleBoostDevnet } = await import("../boost-devnet.mjs");
  const { db } = await setup(t);
  const origin = "https://supercharge.example";
  const payer = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const source = "CWj4NrpMQFTbUhdTmJ8nLYNtzwUP4MKWcaeZBC7F8YfL";
  const env = {
    BOOST_PREVIEW_DB: db, BOOST_DEVNET: "enabled",
    BOOST_DEVNET_OWNER: owner, BOOST_DEVNET_RECIPIENT: recipient
  };
  const send = body => handleBoostDevnet(new Request(origin + "/api/boost-devnet", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body)
  }), env);
  const order = await (await send({ action: "create", tokenMint: payer })).json();
  t.mock.method(globalThis, "fetch", async (rpcUrl, options) => {
    assert.equal(rpcUrl, "https://api.devnet.solana.com");
    const { method, params } = JSON.parse(options.body);
    if (method === "getLatestBlockhash") return Response.json({ result: { value: { blockhash: owner } } });
    assert.equal(method, "getTokenAccountsByOwner");
    assert.deepEqual(params.slice(0, 2), [payer, { mint: order.mint }]);
    return Response.json({ result: { value: [{
      pubkey: source,
      account: { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", data: { parsed: { info: {
        owner: payer, mint: order.mint, state: "initialized", tokenAmount: { amount: "10000000" }
      } } } }
    }] } });
  });
  const prepare = { action: "prepare", reference: order.reference, payer };
  assert.equal((await send({ ...prepare, payer: owner })).status, 409);
  const response = await send(prepare);
  assert.equal(response.status, 200);
  const prepared = await response.json();
  assert.equal(prepared.chain, "solana:devnet");
  const transaction = Buffer.from(prepared.transaction, "base64");
  assert.deepEqual([...transaction.subarray(0, 65)], [1, ...new Uint8Array(64)]);
  const instructionOffset = 65 + 4 + 6 * 32 + 32;
  assert.deepEqual([...transaction.subarray(instructionOffset, instructionOffset + 9)],
    [2, 4, 4, 1, 3, 2, 0, 10, 12]);
  assert.equal(transaction.readBigUInt64LE(instructionOffset + 9), 10000000n);
  assert.equal(transaction[instructionOffset + 17], 6);
  assert.deepEqual([...transaction.subarray(instructionOffset + 18, instructionOffset + 22)],
    [5, 1, 0, Buffer.byteLength(order.memo)]);
  assert.equal(transaction.subarray(instructionOffset + 22).toString(), order.memo);
});

test("Mainnet checkout requires an explicit price and uses the production database", async t => {
  const { default: worker } = await import("../worker.js");
  const { db, result } = await setup(t);
  const { db: previewDb, reference: previewReference } = await setup(t);
  const origin = "https://supercharge.example";
  const endpoint = origin + "/api/boost-mainnet";
  const env = {
    BOOST_PRODUCTION_DB: db, BOOST_PREVIEW_DB: previewDb,
    BOOST_MAINNET_OWNER: owner, BOOST_MAINNET_RECIPIENT: recipient
  };
  const request = (body, bindings = env) => worker.fetch(new Request(endpoint, body ? {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body)
  } : undefined), bindings);
  const create = { action: "create", tokenMint: recipient };
  assert.equal((await request(create)).status, 404);
  env.BOOST_MAINNET = "enabled";
  assert.equal((await request(create)).status, 404);
  env.BOOST_MAINNET_AMOUNT_MICRO_USDC = "9990000";
  result.meta.postTokenBalances[0].uiTokenAmount.amount = "11990000";
  const terms = await (await request()).json();
  assert.equal(terms.amount, "9990000");
  assert.equal(terms.durationSeconds, 86400);
  const recipientAccount = {
    owner: result.meta.preTokenBalances[0].programId,
    data: { parsed: { info: {
      owner, mint: result.meta.preTokenBalances[0].mint, state: "initialized", tokenAmount: { decimals: 6 }
    } } }
  };
  const payer = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  let funds = "9989999";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.mainnet-beta.solana.com");
    const { method, params } = JSON.parse(options.body);
    if (method === "getAccountInfo") {
      assert.equal(params[0], recipient);
      return Response.json({ result: { value: recipientAccount } });
    }
    if (method === "getLatestBlockhash") return Response.json({result:{value:{blockhash:owner}}});
    if (method === "getTokenAccountsByOwner") {
      const mint = recipientAccount.data.parsed.info.mint;
      assert.deepEqual(params.slice(0,2), [payer,{mint}]);
      return Response.json({result:{value:[{
        pubkey:"CWj4NrpMQFTbUhdTmJ8nLYNtzwUP4MKWcaeZBC7F8YfL",
        account:{owner:recipientAccount.owner,data:{parsed:{info:{
          owner:payer, mint, state:"initialized", tokenAmount:{amount:funds}
        }}}}
      }]}});
    }
    assert.equal(method, "getTransaction");
    assert.equal(params[1].commitment, "finalized");
    return Response.json({ result });
  });
  recipientAccount.data.parsed.info.state = "frozen";
  assert.equal((await request(create)).status, 503);
  recipientAccount.data.parsed.info.state = "initialized";
  const response = await request(create);
  assert.equal(response.status, 201);
  const order = await response.json();
  assert.match(order.reference, /^boost-mainnet:/);
  assert.equal(order.network, "mainnet");
  const prepare = {action:"prepare",reference:order.reference,payer};
  assert.equal((await request(prepare)).status,409);
  funds = "9990000";
  const prepared = await (await request(prepare)).json();
  assert.equal(prepared.chain,"solana:mainnet");
  const bytes = Buffer.from(prepared.transaction,"base64");
  const offset = 65 + 4 + 6 * 32 + 32;
  assert.deepEqual([...bytes.subarray(1,65)], [...new Uint8Array(64)]);
  assert.equal(bytes.readBigUInt64LE(offset+9),9990000n);
  assert.equal(bytes[offset+17],6);
  assert.equal(bytes.subarray(offset+22).toString(),order.reference);
  assert.equal(order.amount, "9990000");
  assert.equal(await previewDb.prepare("SELECT reference FROM boost_payment_orders WHERE reference = ?")
    .bind(order.reference).first(), null);
  assert.equal((await request({ action: "verify", reference: previewReference, signature })).status, 400);
  assert.deepEqual((await (await request()).json()).listings, []);
  result.transaction.message.instructions[0].parsed = order.reference;
  assert.deepEqual(await (await request({ action: "verify", reference: order.reference, signature })).json(),
    { result: "verified" });
  const { listings } = await (await request()).json();
  assert.equal(listings.length, 1);
  assert.equal(listings[0].tokenMint, recipient);
});

test("Project enquiries validate public details and deduplicate daily", async () => {
  const worker = (await import("../worker.js")).default;
  const sqlite = new DatabaseSync(":memory:");
  const db = { prepare(sql) {
    const stmt = sqlite.prepare(sql);
    return { run: () => stmt.run(), bind: (...args) => ({run: () => stmt.run(...args)}) };
  }};
  const origin = "https://supercharge.example";
  const send = async (data, from = origin) => {
    const body = JSON.stringify(data);
    return worker.fetch(new Request(origin + "/api/project-enquiry", {
      method: "POST", body, headers:{origin:from,"Content-Type":"application/json","Content-Length":String(body.length)}
    }),{BOOST_PRODUCTION_DB:db});
  };
  const valid = {mint:recipient,handle:"DemoTeam",service:"report"};
  assert.equal((await send(valid,"https://other.example")).status,403);
  assert.equal((await send({...valid,handle:"bad link"})).status,400);
  assert.equal((await send({...valid,mint:"bad"})).status,400);
  assert.equal((await send({...valid,service:"unknown"})).status,400);
  for(const service of ["report","report","campaign","advertising"]){
    assert.equal((await send({...valid,service})).status,200);
  }
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM project_enquiries").get().n,3);
  sqlite.close();
});
