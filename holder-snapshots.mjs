// BONK on Solana mainnet.
const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

export async function captureHolderSnapshot(controller, db, fetchHolders) {
  const day = new Date(controller.scheduledTime).toISOString().slice(0, 10);
  const existing = await db.prepare(
    "SELECT 1 FROM holder_snapshots WHERE mint = ? AND day = ?"
  ).bind(mint, day).first();
  if (existing) return;

  const request = new Request(`https://supercharge.internal/api/token-holders?mint=${mint}`);
  const response = await fetchHolders(request);
  if (!response.ok) throw new Error(`Holder snapshot lookup failed: HTTP ${response.status}`);

  const { holders, totalSupply } = await response.json();
  if (!/^[1-9][0-9]*$/.test(totalSupply?.amount ?? "") ||
      !Array.isArray(holders) || holders.length === 0 ||
      holders.some(holder => !holder.address || !/^[0-9]+$/.test(holder.amount ?? ""))) {
    throw new Error("Holder snapshot requires balances and total supply.");
  }

  const accounts = holders.map(({ address, amount, ownerAddress }) => ({
    address,
    amount,
    ownerAddress: ownerAddress ?? null
  }));

  await db.prepare(
    `INSERT INTO holder_snapshots (mint, day, captured_at, supply_raw, accounts_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (mint, day) DO NOTHING`
  ).bind(mint, day, new Date().toISOString(), totalSupply.amount, JSON.stringify(accounts)).run();
}
