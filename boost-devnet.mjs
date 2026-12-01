import { createBoostPaymentOrder, verifyBoostPayment } from "./boost-payments.mjs";

const RPC = "https://api.devnet.solana.com";
const MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const AMOUNT = "10000000";
const DURATION = 86400;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const REFERENCE = /^boost-devnet:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handleBoostDevnet(request, env) {
  const db = env.BOOST_PREVIEW_DB;
  const owner = env.BOOST_DEVNET_OWNER;
  const recipient = env.BOOST_DEVNET_RECIPIENT;
  if (!db || env.BOOST_DEVNET !== "enabled" || !owner || !recipient) {
    return json({ enabled: false }, 404);
  }
  if (request.method === "GET") return json({ enabled: true, network: "devnet" });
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
    if (body?.action === "create" && typeof body.tokenMint === "string" && ADDRESS.test(body.tokenMint)) {
      const reference = await createBoostPaymentOrder(db, {
        recipient, owner, amount: AMOUNT, tokenMint: body.tokenMint,
        durationSeconds: DURATION, network: "devnet"
      });
      return json({
        network: "devnet", reference, memo: reference, recipient, owner, mint: MINT,
        amount: AMOUNT, decimals: 6, durationSeconds: DURATION
      }, 201);
    }
    if (body?.action === "verify" && typeof body.reference === "string" && REFERENCE.test(body.reference)) {
      const result = await verifyBoostPayment(db, RPC, body.reference, body.signature, fetch, MINT);
      return json({ result });
    }
    return json({ error: "Invalid Devnet checkout request." }, 400);
  } catch {
    return json({ error: "Devnet checkout is temporarily unavailable." }, 503);
  }
}
