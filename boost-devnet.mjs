import { createBoostPaymentOrder, verifyBoostPayment } from "./boost-payments.mjs";

const DEVNET_RPC = "https://api.devnet.solana.com";
const FALLBACK_RPC = "https://solana-devnet.api.onfinality.io/public";
const DEVNET_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const DEVNET_AMOUNT = "10000000";
const DURATION = 86400;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const REFERENCE_ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";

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

class CheckoutPreparationError extends Error {}

async function rpc(endpoints, method, params, label) {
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
  throw new CheckoutPreparationError(method === "getTokenAccountsByOwner"
    ? "Could not read your USDC balance from Solana " + label + " (" + failures.join(", ") + ")."
    : "Could not read payment details from Solana " + label + " (" + failures.join(", ") + ").");
}

async function fetchPaymentTransaction(endpoints, options) {
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, { ...options, signal: AbortSignal.timeout(5000) });
      if (response.ok && !(await response.clone().json()).error) return response;
    } catch {
      // Verification can retry the read against another RPC provider.
    }
  }
  throw new Error("Solana transaction lookup failed.");
}

async function prepareTransaction(db, reference, payer, { endpoints, mint, label }) {
  const order = await db.prepare(
    "SELECT owner, recipient, amount, signature FROM boost_payment_orders WHERE reference = ?"
  ).bind(reference).first();
  if (!order || order.signature || order.owner === payer) return null;
  const payerKey = publicKeyBytes(payer);
  const { value: accounts } = await rpc(endpoints, "getTokenAccountsByOwner", [
    payer, { mint }, { encoding: "jsonParsed", commitment: "confirmed" }
  ], label);
  const source = accounts.find(({ account, pubkey }) => {
    const info = account.data.parsed.info;
    return pubkey !== order.recipient && account.owner === TOKEN_PROGRAM &&
      info.owner === payer && info.mint === mint && info.state === "initialized" &&
      BigInt(info.tokenAmount.amount) >= BigInt(order.amount);
  });
  if (!source) return null;

  const { value: { blockhash } } = await rpc(endpoints, "getLatestBlockhash", [{ commitment: "confirmed" }], label);
  const transfer = new Uint8Array(10);
  transfer[0] = 12; // SPL Token TransferChecked
  new DataView(transfer.buffer).setBigUint64(1, BigInt(order.amount), true);
  transfer[9] = 6;
  const memo = new TextEncoder().encode(reference);
  const keys = [source.pubkey, order.recipient, mint, TOKEN_PROGRAM, MEMO_PROGRAM];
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

export function handleBoostDevnet(request, env) {
  const endpoints = [DEVNET_RPC, FALLBACK_RPC];
  const key = env.BOOST_DEVNET_HELIUS_KEY?.trim();
  if (key) endpoints.unshift("https://devnet.helius-rpc.com/?api-key=" + encodeURIComponent(key));
  return handleCheckout(request, {
    enabled: env.BOOST_DEVNET === "enabled", db: env.BOOST_PREVIEW_DB,
    owner: env.BOOST_DEVNET_OWNER, recipient: env.BOOST_DEVNET_RECIPIENT,
    endpoints, mint: DEVNET_MINT, amount: DEVNET_AMOUNT, network: "devnet",
    chain: "solana:devnet", label: "Devnet"
  });
}

export function handleBoostMainnet(request, env) {
  const amount = env.BOOST_MAINNET_AMOUNT_MICRO_USDC;
  const validAmount = typeof amount === "string" && /^[1-9][0-9]{0,19}$/.test(amount) &&
    BigInt(amount) <= (1n << 64n) - 1n;
  return handleCheckout(request, {
    enabled: env.BOOST_MAINNET === "enabled" && validAmount, db: env.BOOST_PRODUCTION_DB,
    owner: env.BOOST_MAINNET_OWNER, recipient: env.BOOST_MAINNET_RECIPIENT,
    endpoints: [env.HELIUS_RPC_URL?.trim(), "https://api.mainnet-beta.solana.com"].filter(Boolean),
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount, network: "mainnet",
    chain: "solana:mainnet", label: "Mainnet"
  });
}

async function handleCheckout(request, config) {
  const { enabled, db, owner, recipient, endpoints, mint, amount, network, chain, label } = config;
  if (!db || !enabled || !owner || !recipient) return json({ enabled: false }, 404);
  const prefix = "boost-" + network + ":";
  const referencePattern = new RegExp("^" + prefix + REFERENCE_ID + "$");
  if (request.method === "GET") {
    try {
      const { results: listings } = await db.prepare(
        `SELECT token_mint AS tokenMint, MAX(verified_at + listing_duration_seconds) AS endsAt
         FROM boost_payment_orders
         WHERE reference LIKE ? AND signature IS NOT NULL AND token_mint IS NOT NULL
           AND verified_at + listing_duration_seconds > unixepoch()
         GROUP BY token_mint
         ORDER BY endsAt DESC, tokenMint
         LIMIT 20`
      ).bind(prefix + "%").all();
      return json(network === "mainnet"
        ? { enabled: true, network, listings, amount, durationSeconds: DURATION }
        : { enabled: true, network, listings });
    } catch {
      return json({ error: label + " listings are temporarily unavailable." }, 503);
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
      stage = "create the " + label + " order";
      if (network === "mainnet") {
        const { value: account } = await rpc(endpoints, "getAccountInfo", [
          recipient, { encoding: "jsonParsed", commitment: "finalized" }
        ], label);
        const info = account?.data?.parsed?.info;
        if (account?.owner !== TOKEN_PROGRAM || info?.owner !== owner || info.mint !== mint ||
            info.state !== "initialized" || info.tokenAmount?.decimals !== 6) {
          return json({ error: "The Mainnet USDC receiving account is unavailable." }, 503);
        }
      }
      const reference = await createBoostPaymentOrder(db, {
        recipient, owner, amount, tokenMint: body.tokenMint,
        durationSeconds: DURATION, network
      });
      return json({
        network, reference, memo: reference, recipient, owner, mint,
        amount, decimals: 6, durationSeconds: DURATION
      }, 201);
    }
    if (body?.action === "prepare" && typeof body.reference === "string" &&
      referencePattern.test(body.reference) && typeof body.payer === "string" && ADDRESS.test(body.payer)) {
      stage = "prepare the unsigned " + label + " transaction";
      const transaction = await prepareTransaction(db, body.reference, body.payer, config);
      return transaction
        ? json({ transaction, chain })
        : json({ error: "Use a separate Solana " + label + " wallet with enough USDC for this order." }, 409);
    }
    if (body?.action === "verify" && typeof body.reference === "string" && referencePattern.test(body.reference)) {
      stage = "check the " + label + " payment";
      const result = await verifyBoostPayment(db, endpoints[0], body.reference, body.signature, (_url, options) => fetchPaymentTransaction(endpoints, options), mint);
      return json({ result });
    }
    return json({ error: "Invalid " + label + " checkout request." }, 400);
  } catch (error) {
    const message = error instanceof CheckoutPreparationError ? error.message : "BOOST could not " + stage + ".";
    return json({ error: message }, 503);
  }
}
