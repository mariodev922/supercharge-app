import { createBoostPaymentOrder, verifyBoostPayment } from "./boost-payments.mjs";

const RECIPIENT = "2".repeat(44);
const OWNER = "3".repeat(44);
const AMOUNT = "10000000";
const DURATION_SECONDS = 24 * 60 * 60;
const TOKEN_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SCENARIOS = new Set(["exact", "wrong_amount", "pending"]);
const REFERENCE = /^boost:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function simulatedPayment(db, reference, scenario) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reference + scenario));
  const signature = "2".repeat(24) + Array.from(new Uint8Array(bytes), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("").replaceAll("0", "g");

  const order = await db.prepare(
    "SELECT amount FROM boost_payment_orders WHERE reference = ?"
  ).bind(reference).first();
  if (!order) return "unknown_order";

  const balance = {
    accountIndex: 1,
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    owner: OWNER,
    programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
  };
  const result = scenario === "pending" ? null : {
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: [{ pubkey: OWNER }, { pubkey: RECIPIENT, writable: true }],
        instructions: [{
          programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
          parsed: reference
        }]
      }
    },
    meta: {
      err: null,
      preTokenBalances: [{ ...balance, uiTokenAmount: { amount: "0", decimals: 6 } }],
      postTokenBalances: [{
        ...balance,
        uiTokenAmount: { amount: scenario === "exact" ? order.amount : String(BigInt(order.amount) - 1n), decimals: 6 }
      }]
    }
  };

  return verifyBoostPayment(db, "https://simulation.invalid", reference, signature,
    async () => Response.json({ result }));
}

export async function handleBoostPaymentPreview(request, env) {
  const db = env.BOOST_PREVIEW_DB;
  if (!db || env.BOOST_PAYMENT_PREVIEW !== "enabled") return json({ enabled: false }, 404);
  if (request.method === "GET") {
    try {
      const { results: listings } = await db.prepare(
        `SELECT token_mint AS tokenMint, MAX(verified_at + listing_duration_seconds) AS endsAt
         FROM boost_payment_orders
         WHERE signature IS NOT NULL AND token_mint IS NOT NULL
           AND reference LIKE 'boost:%'
           AND verified_at + listing_duration_seconds > unixepoch()
         GROUP BY token_mint
         ORDER BY endsAt DESC, tokenMint
         LIMIT 20`
      ).bind().all();
      return json({ enabled: true, listings });
    } catch {
      return json({ error: "Sponsored preview is temporarily unavailable." }, 503);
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
  try {
    if (body?.action === "create") {
      if (typeof body.tokenMint !== "string" || !TOKEN_MINT.test(body.tokenMint)) {
        return json({ error: "Enter a valid Solana token address." }, 400);
      }
      const reference = await createBoostPaymentOrder(db, {
        recipient: RECIPIENT, owner: OWNER, amount: AMOUNT,
        tokenMint: body.tokenMint, durationSeconds: DURATION_SECONDS
      });
      return json({ reference }, 201);
    }
    if (
      body?.action === "verify" && typeof body.reference === "string" &&
      REFERENCE.test(body.reference) && SCENARIOS.has(body.scenario)
    ) {
      const result = await simulatedPayment(db, body.reference, body.scenario);
      if (result !== "verified") return json({ result });

      const listing = await db.prepare(
        `SELECT token_mint AS tokenMint, verified_at AS startsAt,
           verified_at + listing_duration_seconds AS endsAt
         FROM boost_payment_orders WHERE reference = ? AND token_mint IS NOT NULL`
      ).bind(body.reference).first();
      return json({ result, listing });
    }
    return json({ error: "Invalid simulation request." }, 400);
  } catch {
    return json({ error: "The payment simulator is temporarily unavailable." }, 503);
  }
}
