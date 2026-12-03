import { captureHolderSnapshot, readHolderHistory } from "./holder-snapshots.mjs";
import { handleBoostDevnet, handleBoostMainnet } from "./boost-devnet.mjs";
import { handleBoostPaymentPreview } from "./boost-payment-preview.mjs";

async function readOptionalHolderRpc(url, method, params, id) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(8000)
    });
    if (response.ok) {
      const data = await response.json();
      if (!data.error) return data.result ?? null;
    }
  } catch {
    // Optional metadata can be unavailable while the holder list is usable.
  }
  return null;
}


const worker = {
  async scheduled(controller, env) {
    if (!env.HOLDER_HISTORY_DB) return;
    await captureHolderSnapshot(controller, env.HOLDER_HISTORY_DB, request => worker.fetch(request, env));
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/holder-history") {
      return readHolderHistory(request, env.HOLDER_HISTORY_DB);
    }

    if (url.pathname === "/api/boost-payment-preview") {
      return handleBoostPaymentPreview(request, env);
    }

    if (url.pathname === "/api/boost-mainnet") {
      return handleBoostMainnet(request, env);
    }
    if (url.pathname === "/api/boost-devnet") {
      return handleBoostDevnet(request, env);
    }

    // Serve the existing SUPERCHARGE website.
  if (url.pathname === "/api/solana-test") {
  try {
    const response = await fetch(
     env.HELIUS_RPC_URL,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getVersion"
        }),
        signal: AbortSignal.timeout(8000)
      }
    );

    const data = await response.json();

    return Response.json({
      connected: response.ok && !!data.result,
      rpcStatus: response.status,
      result: data.result ?? null,
      error: data.error ?? null
    });
  } catch (error) {
    return Response.json({
      connected: false,
      error: String(error)
    }, { status: 502 });
  }
}
    
if (
  url.pathname !== "/api/health" &&
  url.pathname !== "/api/token-holders" &&
  url.pathname !== "/api/wallet-activity"
) {

      return env.ASSETS.fetch(request);
    }

    if (url.pathname === "/api/token-holders") {
      const mint = url.searchParams.get("mint");

      if (!mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        return Response.json(
          { error: "Enter a valid Solana token mint address." },
          { status: 400 }
        );
      }

      try {
        const response = await fetch(env.HELIUS_RPC_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getTokenLargestAccounts",
            params: [mint]
          }),
          signal: AbortSignal.timeout(8000)
        });

        const data = await response.json();
        if (!response.ok || data.error) {
          return Response.json(
            { error: "Unable to retrieve token holders." },
            { status: 502 }
          );
        }

        const rpcUrl = env.HELIUS_RPC_URL;
        const supply = await readOptionalHolderRpc(rpcUrl, "getTokenSupply", [mint], 2);
        const mintInfo = await readOptionalHolderRpc(rpcUrl, "getAccountInfo", [
          mint,
          { encoding: "jsonParsed" }
        ], 3);
        const mintAccount = mintInfo?.value;
const parsedMint = mintAccount?.data?.parsed;

const mintAuthority =
  parsedMint?.type === "mint" &&
  (parsedMint.info?.mintAuthority === null ||
   typeof parsedMint.info?.mintAuthority === "string")
    ? parsedMint.info.mintAuthority
    : undefined;


const freezeAuthority =
  parsedMint?.type === "mint" &&
  (parsedMint.info?.freezeAuthority === null ||
    typeof parsedMint.info?.freezeAuthority === "string")
    ? parsedMint.info.freezeAuthority
    : "unknown";
const totalSupplyRaw =
  parsedMint?.info?.supply ?? null;
  const tokenAccounts = data.result?.value ?? [];

const owners = tokenAccounts.length
  ? await readOptionalHolderRpc(rpcUrl, "getMultipleAccounts", [
      tokenAccounts.map(account => account.address),
      { encoding: "jsonParsed" }
    ], 4)
  : { value: [] };
const ownerLookupSuccessful = Array.isArray(owners?.value);
const accountOwners = ownerLookupSuccessful ? owners.value : [];
const ownerCounts = {};

const ownerBalances = {};

accountOwners.forEach((account, index) => {
  const owner = account?.data?.parsed?.info?.owner;
  if (owner) {
    ownerCounts[owner] = (ownerCounts[owner] || 0) + 1;

const balance =
  Number(tokenAccounts[index]?.amount ?? 0);
if (Number.isFinite(balance)) {
  ownerBalances[owner] = (ownerBalances[owner] || 0) + balance;
}
 
  }
});

const sharedOwners = Object.entries(ownerCounts)
  .filter(([owner, count]) => count > 1)
  .map(([owner, count]) => ({
    owner,
    
tokenAccountCount: count,
combinedBalance: ownerBalances[owner] || 0,
supplyPercentage:
  totalSupplyRaw !== null && Number(totalSupplyRaw) > 0
    ? ((ownerBalances[owner] || 0) /
        Number(totalSupplyRaw)) * 100
    : null

  }));
        
        return Response.json({
          mint,
 sharedOwners,  
 ownerLookupSuccessful,         
mintAuthority: mintAuthority === undefined ? "unknown" : mintAuthority,

 freezeAuthority: freezeAuthority,         
holders: tokenAccounts.map((holder, index) => ({
 
  
...holder,
ownerAddress: accountOwners[index]?.data?.parsed?.info?.owner ?? null,
accountType:
  accountOwners[index]?.data?.parsed?.info?.owner ===
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"
    ? "exchange"
    : "unclassified",
accountTypeVerified: false,
 accountLabelSource:
  accountOwners[index]?.data?.parsed?.info?.owner ===
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"
    ? "Solscan (externally labelled)"
   : null,
accountLabel:
  accountOwners[index]?.data?.parsed?.info?.owner ===
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"
    ? "Binance 3"
    : null
  
})),

          totalSupply: supply?.value ?? null
        });
      } catch (error) {
        return Response.json(
          { error: "Token holder lookup failed." },
          { status: 502 }
        );
      }
    }


if (url.pathname === "/api/wallet-activity") {
  const wallet = url.searchParams.get("wallet");

  if (!wallet || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) {
    return Response.json(
      { ok: false, error: "Enter a valid Solana wallet address." },
      { status: 400 }
    );
  }

  try {
    const response = await fetch(env.HELIUS_RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSignaturesForAddress",
        params: [wallet, { limit: 5 }]
      }),
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      throw new Error("Helius request failed");
    }

    const data = await response.json();

    if (data.error) {
      throw new Error("Solana RPC error");
    }
    if (!Array.isArray(data.result)) {
      throw new Error("Solana RPC did not return a transaction list");
    }

    const firstSignature = data.result[0]?.signature;
    let transactionDetails = null;

    if (firstSignature) {
      try {
        const detailResponse = await fetch(env.HELIUS_RPC_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "getTransaction",
            params: [
              firstSignature,
              { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 }
            ]
          }),
          signal: AbortSignal.timeout(8000)
        });

        if (!detailResponse.ok) {
          throw new Error(`Transaction details HTTP ${detailResponse.status}`);
        }

        const detailData = await detailResponse.json();
        if (detailData.error) {
          throw new Error("Solana RPC could not return transaction details");
        }

        transactionDetails = detailData.result ?? null;
      } catch (error) {
        console.error("Wallet transaction details unavailable:", error.message);
      }
    }

let walletActivityAlert = null;
let walletSOLChange = null;
if (transactionDetails?.meta?.preBalances &&
    transactionDetails?.meta?.postBalances) {
  const keys = transactionDetails.transaction?.message?.accountKeys ?? [];
  const walletIndex = keys.findIndex(
    key => (typeof key === "string" ? key : key.pubkey) === wallet
  );

  if (walletIndex !== -1) {
    const before = transactionDetails.meta.preBalances[walletIndex];
    const after = transactionDetails.meta.postBalances[walletIndex];

    if (Number.isFinite(before) && Number.isFinite(after)) {
      const decreaseSOL = (before - after) / 1e9;
walletSOLChange = Number(((after - before) / 1e9).toFixed(4));
      if (decreaseSOL >= 100) {
        walletActivityAlert = {
          type: "large_sol_balance_decrease",
          amountSOL: Number(decreaseSOL.toFixed(4)),
          message: "Large SOL balance decrease detected in the latest transaction. This does not necessarily indicate a transfer, sale or suspicious activity."
        };
      }
    }
  }
}

const transactions = data.result.map(tx => ({
  signature: tx.signature,
  timestamp: tx.blockTime ?? null,
  status: tx.err ? "Failed" : "Success",
  solscan: `https://solscan.io/tx/${tx.signature}`
}));
    
return Response.json({
  ok: true,
  wallet,
  transactions,
  transactionDetails,
  walletActivityAlert,
  walletSOLChange
});

  } catch (error) {
    console.error("Wallet activity error:", error);
    return Response.json(
      { ok: false, error: "Wallet activity lookup failed." },
      { status: 502 }
    );
  }
}

    

    // Test that our backend is working.
    return Response.json({
      app: "SUPERCHARGE",
      status: "working",
      message: "Backend connected successfully"
    });
  }
};

export default worker;
