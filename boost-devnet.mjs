import { createBoostPaymentOrder, verifyBoostPayment } from "./boost-payments.mjs";

const RPC = "https://api.devnet.solana.com";
const FALLBACK_RPC = "https://solana-devnet.api.onfinality.io/public";
const MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const AMOUNT = "10000000";
const DURATION = 86400;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const REFERENCE = /^boost-devnet:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function publicKeyBytes(value) {
  let number = 0n;
  for (const char of value) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) throw new Error("Invalid Solana address.");
    number = number * 58n + BigInt(digit);
  }
  const bytes = new Uint8Array(32);
  let index = bytes.length;
  while (number > 0n && index > 0) {
    bytes[--index] = Number(number & 255n);
    number >>= 8n;
  }
  const leadingZeros = value.match(/^1*/)[0].length;
  if (number || leadingZeros !== index) throw new Error("Invalid Solana address.");
  return bytes;
}

class DevnetPreparationError extends Error {}

async function rpc(endpoints, method, params) {
  const failures = [];
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) {
        failures.push("HTTP " + response.status);
        continue;
      }
      const body = await response.json();
      if (body.result) return body.result;
      failures.push(Number.isInteger(body.error?.code) ? "RPC " + body.error.code : "invalid response");
    } catch (error) {
      failures.push(error.name === "TimeoutError" || error.name === "AbortError" ? "timed out" : "connection failed");
    }
  }
  throw new DevnetPreparationError(method === "getTokenAccountsByOwner"
    ? "Could not read your test USDC balance from Solana Devnet (" + failures.join(", ") + ")."
    : "Could not get a recent blockhash from Solana Devnet (" + failures.join(", ") + ").");
}

async function fetchPaymentTransaction(endpoints, options) {
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, { ...options, signal: AbortSignal.timeout(5000) });
      if (response.ok && !(await response.clone().json()).error) return response;
    } catch {
      // Verification can retry the read against another Devnet provider.
    }
  }
  throw new Error("Devnet transaction lookup failed.");
}

async function prepareTransaction(db, reference, payer, endpoints) {
  const order = await db.prepare(
    "SELECT owner, recipient, amount, signature FROM boost_payment_orders WHERE reference = ?"
  ).bind(reference).first();
  if (!order || order.signature || order.owner === payer) return null;
  const payerKey = publicKeyBytes(payer);
  const { value: accounts } = await rpc(endpoints, "getTokenAccountsByOwner", [
    payer, { mint: MINT }, { encoding: "jsonParsed", commitment: "confirmed" }
  ]);
  const source = accounts.find(({ account, pubkey }) => {
    const info = account.data.parsed.info;
    return pubkey !== order.recipient && account.owner === TOKEN_PROGRAM &&
      info.owner === payer && info.mint === MINT && info.state === "initialized" &&
      BigInt(info.tokenAmount.amount) >= BigInt(order.amount);
  });
  if (!source) return null;

  const { value: { blockhash } } = await rpc(endpoints, "getLatestBlockhash", [{ commitment: "confirmed" }]);
  const transfer = new Uint8Array(10);
  transfer[0] = 12; // SPL Token TransferChecked
  new DataView(transfer.buffer).setBigUint64(1, BigInt(order.amount), true);
  transfer[9] = 6;
  const memo = new TextEncoder().encode(reference);
  const keys = [source.pubkey, order.recipient, MINT, TOKEN_PROGRAM, MEMO_PROGRAM];
  // Legacy message with one signer, two writable token accounts, and three readonly keys.
  const bytes = Uint8Array.from([
    1, ...new Uint8Array(64), 1, 0, 3, 6,
    ...payerKey, ...keys.flatMap(key => [...publicKeyBytes(key)]),
    ...publicKeyBytes(blockhash),
    2,
    4, 4, 1, 3, 2, 0, transfer.length, ...transfer,
    5, 1, 0, memo.length, ...memo
  ]);
  return btoa(String.fromCharCode(...bytes));
}

export async function handleBoostDevnet(request, env) {
  const db = env.BOOST_PREVIEW_DB;
  const owner = env.BOOST_DEVNET_OWNER;
  const key = env.BOOST_DEVNET_HELIUS_KEY?.trim();
  const endpoints = [RPC, FALLBACK_RPC];
  if (key) endpoints.unshift("https://devnet.helius-rpc.com/?api-key=" + encodeURIComponent(key));
  const recipient = env.BOOST_DEVNET_RECIPIENT;
  if (!db || env.BOOST_DEVNET !== "enabled" || !owner || !recipient) {
    return json({ enabled: false }, 404);
  }
  if (request.method === "GET") {
    try {
      const { results: listings } = await db.prepare(
        `SELECT token_mint AS tokenMint, MAX(verified_at + listing_duration_seconds) AS endsAt
         FROM boost_payment_orders
         WHERE reference LIKE 'boost-devnet:%' AND signature IS NOT NULL AND token_mint IS NOT NULL
           AND verified_at + listing_duration_seconds > unixepoch()
         GROUP BY token_mint
         ORDER BY endsAt DESC, tokenMint
         LIMIT 20`
      ).bind().all();
      return json({ enabled: true, network: "devnet", listings });
    } catch {
      return json({ error: "Devnet listings are temporarily unavailable." }, 503);
    }
  }
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  }
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return json({ error: "Invalid request origin." }, 403);
  }
  if (request.headers.get("content-type") !== "application/json") {
    return json({ error: "Expected a JSON request." }, 415);
  }

  const body = await request.json().catch(() => null);
  let stage = "read the checkout request";
  try {
    if (body?.action === "create" && typeof body.tokenMint === "string" && ADDRESS.test(body.tokenMint)) {
      stage = "create the Devnet order";
      const reference = await createBoostPaymentOrder(db, {
        recipient, owner, amount: AMOUNT, tokenMint: body.tokenMint,
        durationSeconds: DURATION, network: "devnet"
      });
      return json({
        network: "devnet", reference, memo: reference, recipient, owner, mint: MINT,
        amount: AMOUNT, decimals: 6, durationSeconds: DURATION
      }, 201);
    }
    if (body?.action === "prepare" && typeof body.reference === "string" &&
      REFERENCE.test(body.reference) && typeof body.payer === "string" && ADDRESS.test(body.payer)) {
      stage = "prepare the unsigned Devnet transaction";
      const transaction = await prepareTransaction(db, body.reference, body.payer, endpoints);
      return transaction
        ? json({ transaction, chain: "solana:devnet" })
        : json({ error: "Use a separate Devnet wallet with at least 10 test USDC." }, 409);
    }
    if (body?.action === "verify" && typeof body.reference === "string" && REFERENCE.test(body.reference)) {
      stage = "check the Devnet payment";
      const result = await verifyBoostPayment(db, RPC, body.reference, body.signature, (_url, options) => fetchPaymentTransaction(endpoints, options), MINT);
      return json({ result });
    }
    return json({ error: "Invalid Devnet checkout request." }, 400);
  } catch (error) {
    const message = error instanceof DevnetPreparationError ? error.message : "BOOST could not " + stage + ".";
    return json({ error: message }, 503);
  }
}
