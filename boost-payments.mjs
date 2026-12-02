const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const AMOUNT = /^(0|[1-9][0-9]{0,19})$/;
const MAX_TOKEN_AMOUNT = (1n << 64n) - 1n;

// Amounts are integer millionths of a USDC. The receiving token account
// is provisioned before accepting payments and is distinct from its owner.
export async function createBoostPaymentOrder(db, { recipient, owner, amount, tokenMint, durationSeconds, network = "simulation" }) {
  if (
    typeof recipient !== "string" || !ADDRESS.test(recipient) ||
    typeof owner !== "string" || !ADDRESS.test(owner) ||
    typeof amount !== "string" || !AMOUNT.test(amount) ||
    typeof tokenMint !== "string" || !ADDRESS.test(tokenMint) ||
    !Number.isSafeInteger(durationSeconds) || durationSeconds <= 0 ||
    amount === "0" || BigInt(amount) > MAX_TOKEN_AMOUNT
  ) {
    throw new TypeError("Invalid BOOST payment terms");
  }

  const prefix = network === "simulation" ? "boost" : "boost-" + network;
  const reference = `${prefix}:${crypto.randomUUID()}`;
  await db.prepare(
    `INSERT INTO boost_payment_orders
       (reference, recipient, owner, amount, token_mint, listing_duration_seconds)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(reference, recipient, owner, amount, tokenMint, durationSeconds).run();
  return reference;
}

function tokenAmount(balances, accountIndex, owner, mint) {
  const balance = balances?.find(entry => entry.accountIndex === accountIndex);
  const amount = balance?.uiTokenAmount?.amount;
  if (
    balance?.mint === mint && balance.owner === owner &&
    balance.programId === SPL_TOKEN && balance.uiTokenAmount?.decimals === 6 &&
    typeof amount === "string" && AMOUNT.test(amount) && BigInt(amount) <= MAX_TOKEN_AMOUNT
  ) {
    return BigInt(amount);
  }
  return null;
}

function matchesPayment(result, order, signature, mint) {
  const { meta, transaction } = result;
  if (meta?.err !== null || transaction?.signatures?.[0] !== signature) return false;

  const { accountKeys, instructions } = transaction.message ?? {};
  const memos = instructions?.filter(instruction => instruction.programId === MEMO_PROGRAM);
  if (memos?.length !== 1 || memos[0].parsed !== order.reference) return false;

  const accountIndex = accountKeys?.findIndex(key => key.pubkey === order.recipient && key.writable);
  if (accountIndex == null || accountIndex < 0) return false;

  const before = tokenAmount(meta.preTokenBalances, accountIndex, order.owner, mint);
  const after = tokenAmount(meta.postTokenBalances, accountIndex, order.owner, mint);
  return before !== null && after !== null && after - before === BigInt(order.amount);
}

async function readFinalizedTransaction(rpcUrl, signature, rpcFetch) {
  const response = await rpcFetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [signature, {
        commitment: "finalized",
        encoding: "jsonParsed",
        maxSupportedTransactionVersion: 0
      }]
    }),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error("Solana RPC unavailable");
  const payload = await response.json();
  if (payload.error || !Object.hasOwn(payload, "result")) {
    throw new Error("Solana RPC could not read the transaction");
  }
  return payload.result;
}

export async function verifyBoostPayment(db, rpcUrl, reference, signature, rpcFetch = fetch, mint = USDC_MINT) {
  if (typeof signature !== "string" || !SIGNATURE.test(signature)) return "invalid_signature";

  const order = await db.prepare(
    "SELECT reference, recipient, owner, amount, signature FROM boost_payment_orders WHERE reference = ?"
  ).bind(reference).first();
  if (!order) return "unknown_order";
  if (order.signature) return order.signature === signature ? "verified" : "already_paid";

  const result = await readFinalizedTransaction(rpcUrl, signature, rpcFetch);
  if (result === null) return "pending";
  if (!matchesPayment(result, order, signature, mint)) return "payment_mismatch";

  // The unique signature constraint and conditional update apply together,
  // including when the same signature or order is submitted concurrently.
  const payment = await db.prepare(
    `UPDATE OR IGNORE boost_payment_orders SET signature = ?, verified_at = unixepoch()
     WHERE reference = ? AND signature IS NULL RETURNING signature`
  ).bind(signature, reference).first();
  if (payment) return "verified";

  const current = await db.prepare(
    "SELECT signature FROM boost_payment_orders WHERE reference = ?"
  ).bind(reference).first();
  if (current?.signature === signature) return "verified";
  return current?.signature ? "already_paid" : "signature_used";
}
