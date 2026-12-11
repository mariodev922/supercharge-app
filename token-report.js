"use strict";

const tokenReport = (() => {
  const origin = "https://www.superchargecrypto.com";
  const chainPattern = /^[a-z0-9-]{1,32}$/;
  const evmPattern = /^0x[\da-f]{40}$/i;
  const solanaPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const disclaimer = "Research only. Market data changes. These checks do not establish token safety.";
  const panel = document.getElementById("token-report");
  const status = document.getElementById("token-report-status");
  let snapshot = null;

  function validAddress(address) {
    return evmPattern.test(address) || solanaPattern.test(address);
  }

  function readLink(url) {
    const { searchParams } = new URL(url);
    const address = searchParams.get("token") || "";
    const chain = searchParams.get("chain") || "";
    return validAddress(address) && (!chain || chainPattern.test(chain)) ? { address, chain } : null;
  }

  function makeLink(address, chain) {
    const url = new URL("/", origin);
    url.searchParams.set("token", address);
    url.searchParams.set("chain", chain);
    url.hash = "search";
    return url.href;
  }

  function numeric(value) {
    return value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  }

  function usd(value, maximumFractionDigits = 2) {
    const amount = numeric(value);
    if (amount === null || amount < 0) return "Unavailable";
    if (amount > 0 && amount < .00000001) return "<$0.00000001";
    return "$" + amount.toLocaleString("en-US", { maximumFractionDigits: amount < 1 ? 8 : maximumFractionDigits });
  }

  function authority(value) {
    return value === null ? "Revoked" : typeof value === "string" && value && value !== "unknown" ? "Active" : "Unavailable";
  }

  function prepare(pair, chainName, observedAt = new Date()) {
    const address = pair.baseToken?.address || "";
    const chain = pair.chainId || "";
    if (!validAddress(address) || !chainPattern.test(chain)) return null;
    const liquidity = numeric(pair.liquidity?.usd);
    const volume = numeric(pair.volume?.h24);
    const change = numeric(pair.priceChange?.h24);
    const warnings = [];
    if (liquidity !== null && liquidity >= 0 && liquidity < 10000) warnings.push("Pool liquidity below $10,000");
    if (volume !== null && volume >= 0 && volume < 1000) warnings.push("Pool 24h volume below $1,000");
    if (change !== null && change <= -30) warnings.push("Price down 30% or more in 24h");
    if (liquidity === null || liquidity < 0 || volume === null || volume < 0 || change === null) {
      warnings.push("Some market checks are unavailable");
    }
    return {
      name: String(pair.baseToken?.name || "Unnamed token").slice(0, 68),
      symbol: String(pair.baseToken?.symbol || "Unknown").slice(0, 20),
      quote: String(pair.quoteToken?.symbol || "Unknown").slice(0, 20),
      address, chain, chainName, pool: String(pair.pairAddress || "").slice(0, 100),
      exchange: String(pair.dexId || "Unavailable").slice(0, 32),
      observed: observedAt.toISOString().replace("T", " ").slice(0, 16) + " UTC",
      link: makeLink(address, chain),
      metrics: [
        ["Price", usd(pair.priceUsd, 6)], ["Pool liquidity", usd(pair.liquidity?.usd)],
        ["24h pool volume", usd(pair.volume?.h24)], ["24h price change", change === null ? "Unavailable" : change.toFixed(2) + "%"],
        ["Market cap", usd(pair.marketCap)], ["FDV", usd(pair.fdv)]
      ],
      warnings, authorities: null
    };
  }

  function reset() {
    snapshot = null;
    panel.hidden = true;
    status.textContent = "";
  }

  function render() {
    const report = snapshot;
    document.getElementById("token-report-title").textContent = report.name + " (" + report.symbol + ")";
    document.getElementById("token-report-context").textContent =
      report.chainName + " · " + report.symbol + "/" + report.quote + " · " + report.exchange + " · " + report.observed;
    document.getElementById("token-report-address").textContent = report.address;
    const elements = report.metrics.map(([label, value]) => {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = label;
      definition.textContent = value;
      row.append(term, definition);
      return row;
    });
    document.getElementById("token-report-metrics").replaceChildren(...elements);
    document.getElementById("token-report-warnings").textContent = report.warnings.length ?
      report.warnings.join(" · ") : "No alerts triggered by the basic market checks.";
    document.getElementById("token-report-authorities").textContent = authorityText(report);
    panel.hidden = false;
  }

  function authorityText(report) {
    if (report.chain !== "solana") return "Mint and freeze authority checks are available on Solana.";
    if (!report.authorities) return "Solana mint and freeze authority data unavailable or loading.";
    return "Mint authority: " + report.authorities[0] + " · Freeze authority: " + report.authorities[1];
  }

  function select(pair, chainName) {
    snapshot = prepare(pair, chainName);
    if (snapshot) render();
  }

  function setAuthorities(address, data) {
    if (snapshot?.chain !== "solana" || snapshot.address !== address) return;
    snapshot.authorities = [authority(data.mintAuthority), authority(data.freezeAuthority)];
    document.getElementById("token-report-authorities").textContent = authorityText(snapshot);
  }

  function reportText(report) {
    return [
      "SUPERCHARGE Crypto · Token report", report.name + " (" + report.symbol + ") · " + report.chainName,
      report.symbol + "/" + report.quote + " · " + report.exchange + " · " + report.observed,
      "Token address: " + report.address, "Pool: " + (report.pool || "Unavailable"),
      ...report.metrics.map(([label, value]) => label + ": " + value),
      "Market checks: " + (report.warnings.join("; ") || "No alerts triggered by the basic checks."),
      authorityText(report), "Market data: DexScreener. " + disclaimer, report.link
    ].join("\n");
  }

  function image(report) {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 820;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image rendering unavailable");
    const paint = (text, x, y, size, color, max = 1060, weight = 600) => {
      ctx.font = weight + " " + size + "px system-ui, sans-serif";
      ctx.fillStyle = color;
      const characters = Array.from(text);
      while (characters.length && ctx.measureText(characters.join("")).width > max) {
        characters.pop();
      }
      ctx.fillText(characters.join("") + (characters.length < Array.from(text).length ? "…" : ""), x, y, max);
    };
    const bg = ctx.createLinearGradient(0, 0, 1200, 820);
    bg.addColorStop(0, "#08162b");
    bg.addColorStop(1, "#10324e");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1200, 820);
    ctx.fillStyle = "#48e6b0";
    ctx.fillRect(64, 61, 66, 5);
    paint("SUPERCHARGE CRYPTO", 64, 105, 27, "#72f1c5", 1060, 800);
    paint(report.name + " (" + report.symbol + ")", 64, 174, 54, "#ffffff", 1060, 850);
    paint(report.chainName + "  /  " + report.symbol + "/" + report.quote + "  /  " + report.exchange, 64, 221, 25, "#b2cde3");
    paint(report.address, 64, 256, 21, "#a6c6db");
    report.metrics.forEach(([label, value], index) => {
      const x = 64 + (index % 3) * 362;
      const y = 291 + Math.floor(index / 3) * 118;
      ctx.fillStyle = "#172f4c";
      ctx.fillRect(x, y, 344, 100);
      paint(label, x + 20, y + 31, 21, "#b2cde3", 302);
      paint(value, x + 20, y + 73, 33, "#f4ffff", 302, 800);
    });
    paint("Market checks", 64, 550, 25, "#ffc780", 1060, 800);
    const warnings = report.warnings.length ? report.warnings : ["No alerts triggered by the basic market checks."];
    warnings.forEach((warning, index) => paint(warning, 64 + (index % 2) * 540, 584 + Math.floor(index / 2) * 29, 20, "#f3dfc6", 515));
    paint(authorityText(report), 64, 655, 20, "#c4dbed");
    paint("DexScreener market snapshot · " + report.observed, 64, 690, 20, "#c4dbed");
    paint(disclaimer, 64, 726, 19, "#c4dbed");
    paint("superchargecrypto.com", 64, 776, 25, "#72f1c5", 1060, 800);
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG unavailable")), "image/png"));
  }

  async function copy(value) {
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(value); return; } catch {}
    }
    const input = document.createElement("textarea");
    input.value = value;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    const previous = document.activeElement;
    document.body.append(input);
    input.select();
    try {
      if (!document.execCommand("copy")) throw new Error("Copy unavailable");
    } finally {
      input.remove();
      previous?.focus();
    }
  }

  document.getElementById("token-report-share").hidden = !navigator.share;
  panel.addEventListener("click", async event => {
    const action = event.target.closest("[data-report-action]")?.dataset.reportAction;
    const report = snapshot;
    if (!action || !report) return;
    status.textContent = "";
    try {
      if (action === "share") {
        await navigator.share({ title: report.name + " · SUPERCHARGE Token Report", text: reportText(report).replace("\n" + report.link, ""), url: report.link });
      } else if (action === "link" || action === "copy") {
        await copy(action === "link" ? report.link : reportText(report));
        if (report === snapshot) status.textContent = action === "link" ? "Link copied." : "Report copied.";
      } else if (action === "png") {
        const blob = await image(report);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "SUPERCHARGE-" + (report.symbol.replace(/[^a-z0-9_-]/gi, "") || "token") + "-report.png";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        if (report === snapshot) status.textContent = "PNG ready.";
      }
    } catch (error) {
      if (error.name !== "AbortError" && report === snapshot) {
        status.textContent = action === "png" ? "Could not create an image. You can copy the report instead." :
          "Sharing was unavailable. Try copying the report or link.";
      }
    }
  });

  return { reset, select, setAuthorities, readLink };
})();
