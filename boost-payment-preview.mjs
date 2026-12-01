import { createBoostPaymentOrder, verifyBoostPayment } from "./boost-payments.mjs";

const RECIPIENT = "2".repeat(44);
const OWNER = "3".repeat(44);
const AMOUNT = "1000000";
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
        uiTokenAmount: { amount: scenario === "exact" ? AMOUNT : "500000", decimals: 6 }
      }]
    }
  };

  return verifyBoostPayment(db, "https://simulation.invalid", reference, signature,
    async () => Response.json({ result }));
}

export async function handleBoostPaymentPreview(request, env) {
  const db = env.BOOST_PREVIEW_DB;
  if (!db || env.BOOST_PAYMENT_PREVIEW !== "enabled") return json({ enabled: false }, 404);
  if (request.method === "GET") return json({ enabled: true });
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
      const reference = await createBoostPaymentOrder(db, { recipient: RECIPIENT, owner: OWNER, amount: AMOUNT });
      return json({ reference }, 201);
    }
    if (
      body?.action === "verify" && typeof body.reference === "string" &&
      REFERENCE.test(body.reference) && SCENARIOS.has(body.scenario)
    ) {
      return json({ result: await simulatedPayment(db, body.reference, body.scenario) });
    }
    return json({ error: "Invalid simulation request." }, 400);
  } catch {
    return json({ error: "The payment simulator is temporarily unavailable." }, 503);
  }
}
