import { captureHolderSnapshot, readHolderHistory } from "./holder-snapshots.mjs";
import { handleBoostDevnet, handleBoostMainnet } from "./boost-devnet.mjs";
import { handleBoostPaymentPreview } from "./boost-payment-preview.mjs";

function formatHolderAuthority(value) {
  return value === null || typeof value === "string" ? value : "unknown";
}

function hasRankedAccounts(value) {
  return Array.isArray(value) && value.every(account =>
    typeof account?.address === "string" && typeof account.amount === "string"
  );
}

async function readHolderRpc(url, method, params, id) {
  if (!url) return null;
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
    // One failed RPC call need not hide the fields returned by the others.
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

    if (url.pathname === "/api/project-enquiry") {
      const db = env.BOOST_PRODUCTION_DB;
      if (!db) return new Response(null, {status:503});
      if (request.method !== "POST") return new Response(null, {status:405});
      if (request.headers.get("origin") !== url.origin ||
          !request.headers.get("content-type")?.startsWith("application/json")) {
        return new Response(null, {status:403});
      }
      const length = Number(request.headers.get("content-length"));
      if (!length || length > 2048) return new Response(null, {status:413});
      const data = await request.json().catch(() => null);
      if (!["report","advertising","campaign"].includes(data?.service) ||
          typeof data.mint !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(data.mint) ||
          typeof data.handle !== "string" || !/^[A-Za-z0-9_]{1,15}$/.test(data.handle)) {
        return new Response(null, {status:400});
      }
      await db.prepare(`CREATE TABLE IF NOT EXISTS project_enquiries (
        service TEXT, mint TEXT, handle TEXT, day TEXT DEFAULT CURRENT_DATE,
        status TEXT DEFAULT 'New', UNIQUE(service,mint,handle,day)
      )`).run();
      await db.prepare("INSERT OR IGNORE INTO project_enquiries(service,mint,handle) VALUES(?,?,?)")
        .bind(data.service,data.mint,data.handle.toLowerCase()).run();
      return Response.json({received:true});
    }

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
        return Response.json({ error: "Enter a valid Solana token mint address." }, { status: 400 });
      }

      const rpcUrl = env.HELIUS_RPC_URL;
      const readLargestAccounts = async () => {
        const primary = await readHolderRpc(rpcUrl, "getTokenLargestAccounts", [mint], 1);
        if (hasRankedAccounts(primary?.value)) return primary.value;
        const fallback = env.SOLANA_HOLDER_RPC_URL;
        if (!fallback || fallback === rpcUrl) return null;
        const secondary = await readHolderRpc(fallback, "getTokenLargestAccounts", [mint], 1);
        return hasRankedAccounts(secondary?.value) ? secondary.value : null;
      };
      const [tokenAccounts, supply, mintInfo] = await Promise.all([
        readLargestAccounts(),
        readHolderRpc(rpcUrl, "getTokenSupply", [mint], 2),
        readHolderRpc(rpcUrl, "getAccountInfo", [mint, { encoding: "jsonParsed" }], 3)
      ]);
      const parsedMint = mintInfo?.value?.data?.parsed;
      const mintData = parsedMint?.type === "mint" ? parsedMint.info : null;
      if (tokenAccounts === null && !supply?.value && !mintData) {
        return Response.json({ error: "Unable to retrieve token holders." }, { status: 502 });
      }

      const accounts = tokenAccounts ?? [];
      const owners = accounts.length
        ? await readHolderRpc(rpcUrl, "getMultipleAccounts", [
          accounts.map(account => account.address), { encoding: "jsonParsed" }
        ], 4)
        : null;
      const accountOwners = Array.isArray(owners?.value) ? owners.value : [];
      const ownerBalances = new Map();
      const totalSupplyRaw = Number(supply?.value?.amount ?? mintData?.supply);
      const holders = accounts.map((holder, index) => {
        const ownerAddress = accountOwners[index]?.data?.parsed?.info?.owner ?? null;
        if (ownerAddress) {
          const entry = ownerBalances.get(ownerAddress) ?? { count: 0, balance: 0 };
          const balance = Number(holder.amount);
          entry.count++;
          if (Number.isFinite(balance)) entry.balance += balance;
          ownerBalances.set(ownerAddress, entry);
        }
        const labelledExchange = ownerAddress === "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
        return {
          ...holder,
          ownerAddress,
          accountType: labelledExchange ? "exchange" : "unclassified",
          accountTypeVerified: false,
          accountLabelSource: labelledExchange ? "Solscan (externally labelled)" : null,
          accountLabel: labelledExchange ? "Binance 3" : null
        };
      });
      const sharedOwners = Array.from(ownerBalances, ([owner, { count, balance }]) => ({
        owner,
        tokenAccountCount: count,
        combinedBalance: balance,
        supplyPercentage: totalSupplyRaw > 0 ? balance / totalSupplyRaw * 100 : null
      })).filter(group => group.tokenAccountCount > 1);

      return Response.json({
        mint,
        holders,
        holdersAvailable: tokenAccounts !== null,
        sharedOwners,
        ownerLookupSuccessful: tokenAccounts !== null && accountOwners.length === accounts.length &&
          holders.every(holder => holder.ownerAddress),
        mintAuthority: formatHolderAuthority(mintData?.mintAuthority),
        freezeAuthority: formatHolderAuthority(mintData?.freezeAuthority),
        totalSupply: supply?.value ?? null
      });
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
