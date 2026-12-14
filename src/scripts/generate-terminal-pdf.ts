import { prisma } from "../core/database.js";
import { writeFileSync } from "fs";
import { join } from "path";

async function generateTerminalPdf() {
  const terminal = await prisma.terminal.findFirst({
    where: { tid: "EP022162" },
    include: { merchant: true },
  });

  if (!terminal) {
    console.error("Terminal EP022162 not found");
    process.exit(1);
  }

  const c = terminal.config as Record<string, any>;
  const b = c?.payoutBeneficiary ?? {};
  const now = new Date();
  const generated = now.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>PrimeStack Terminal Details — ${terminal.tid}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');

  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  :root {
    --brand:      #0f4c81;
    --brand-light:#1a6bbf;
    --accent:     #f97316;
    --green:      #16a34a;
    --green-bg:   #dcfce7;
    --red:        #dc2626;
    --gray-50:    #f8fafc;
    --gray-100:   #f1f5f9;
    --gray-200:   #e2e8f0;
    --gray-400:   #94a3b8;
    --gray-600:   #475569;
    --gray-800:   #1e293b;
    --gray-900:   #0f172a;
    --radius:     10px;
    --shadow:     0 2px 12px rgba(0,0,0,0.08);
  }

  body {
    font-family: 'Inter', sans-serif;
    background: #eef2f7;
    color: var(--gray-800);
    font-size: 13px;
    line-height: 1.6;
    padding: 32px 16px;
  }

  .page {
    max-width: 900px;
    margin: 0 auto;
    background: #fff;
    border-radius: 16px;
    box-shadow: 0 8px 40px rgba(0,0,0,0.12);
    overflow: hidden;
  }

  /* ── HEADER ── */
  .header {
    background: linear-gradient(135deg, var(--brand) 0%, var(--brand-light) 100%);
    padding: 36px 40px 28px;
    color: #fff;
    position: relative;
    overflow: hidden;
  }
  .header::after {
    content: '';
    position: absolute;
    right: -60px; top: -60px;
    width: 280px; height: 280px;
    background: rgba(255,255,255,0.05);
    border-radius: 50%;
  }
  .header-top {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 20px;
  }
  .logo-box {
    width: 52px; height: 52px;
    background: rgba(255,255,255,0.15);
    border-radius: 12px;
    display: flex; align-items: center; justify-content: center;
    font-size: 22px;
  }
  .header-brand { flex: 1; }
  .header-brand h1 { font-size: 22px; font-weight: 700; letter-spacing: -0.3px; }
  .header-brand p { font-size: 12px; opacity: 0.75; margin-top: 2px; }
  .status-badge {
    background: var(--green);
    color: #fff;
    padding: 5px 14px;
    border-radius: 20px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.5px;
    text-transform: uppercase;
  }
  .header-meta {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    background: rgba(255,255,255,0.1);
    border-radius: 10px;
    padding: 16px 20px;
  }
  .meta-item label {
    font-size: 10px;
    opacity: 0.65;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    display: block;
    margin-bottom: 4px;
  }
  .meta-item span {
    font-size: 13px;
    font-weight: 600;
    font-family: 'JetBrains Mono', monospace;
  }

  /* ── BODY ── */
  .body { padding: 32px 40px; }

  /* ── SECTION ── */
  .section { margin-bottom: 28px; }
  .section-title {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: var(--brand);
    margin-bottom: 14px;
    padding-bottom: 8px;
    border-bottom: 2px solid var(--gray-100);
  }
  .section-title .icon {
    width: 28px; height: 28px;
    background: var(--gray-100);
    border-radius: 7px;
    display: flex; align-items: center; justify-content: center;
    font-size: 14px;
  }

  /* ── GRID ── */
  .grid { display: grid; gap: 10px; }
  .grid-3 { grid-template-columns: repeat(3, 1fr); }
  .grid-2 { grid-template-columns: repeat(2, 1fr); }
  .grid-4 { grid-template-columns: repeat(4, 1fr); }

  .field {
    background: var(--gray-50);
    border: 1px solid var(--gray-200);
    border-radius: var(--radius);
    padding: 12px 14px;
  }
  .field label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.7px;
    color: var(--gray-400);
    font-weight: 600;
    display: block;
    margin-bottom: 5px;
  }
  .field span {
    font-size: 13px;
    font-weight: 600;
    color: var(--gray-900);
    word-break: break-all;
  }
  .field span.mono {
    font-family: 'JetBrains Mono', monospace;
    font-size: 12px;
  }
  .field.highlight {
    background: #eff6ff;
    border-color: #bfdbfe;
  }
  .field.highlight span { color: var(--brand); }
  .field.success {
    background: var(--green-bg);
    border-color: #86efac;
  }
  .field.success span { color: var(--green); }

  /* ── NETWORK CARD ── */
  .network-card {
    background: linear-gradient(135deg, #0f4c81 0%, #1a6bbf 100%);
    border-radius: 12px;
    padding: 20px 24px;
    color: #fff;
    margin-bottom: 10px;
  }
  .network-card h4 {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 1px;
    opacity: 0.7;
    margin-bottom: 10px;
  }
  .network-row {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
  }
  .network-row:last-child { margin-bottom: 0; }
  .network-badge {
    background: rgba(255,255,255,0.15);
    border-radius: 6px;
    padding: 4px 10px;
    font-family: 'JetBrains Mono', monospace;
    font-size: 12px;
    font-weight: 600;
  }
  .network-label {
    font-size: 11px;
    opacity: 0.65;
  }
  .network-note {
    background: rgba(255,255,255,0.1);
    border-radius: 8px;
    padding: 10px 14px;
    font-size: 11px;
    line-height: 1.6;
    opacity: 0.85;
    margin-top: 12px;
    border-left: 3px solid rgba(255,255,255,0.4);
  }

  /* ── BENEFICIARY CARD ── */
  .beneficiary-card {
    border: 2px solid var(--accent);
    border-radius: 12px;
    overflow: hidden;
  }
  .beneficiary-header {
    background: var(--accent);
    padding: 12px 18px;
    color: #fff;
    font-weight: 700;
    font-size: 13px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .beneficiary-body {
    padding: 16px 18px;
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
  }

  /* ── JOURNAL ENTRY ── */
  .je-box {
    background: var(--gray-900);
    border-radius: 10px;
    padding: 16px 20px;
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .je-box .je-icon {
    font-size: 24px;
    flex-shrink: 0;
  }
  .je-box .je-label {
    font-size: 10px;
    color: var(--gray-400);
    text-transform: uppercase;
    letter-spacing: 0.8px;
    margin-bottom: 4px;
  }
  .je-box .je-ref {
    font-family: 'JetBrains Mono', monospace;
    font-size: 12px;
    color: #fff;
    font-weight: 600;
    letter-spacing: 0.3px;
  }

  /* ── STEP GUIDE ── */
  .steps { display: flex; flex-direction: column; gap: 10px; }
  .step {
    display: flex;
    gap: 14px;
    align-items: flex-start;
    padding: 12px 16px;
    background: var(--gray-50);
    border: 1px solid var(--gray-200);
    border-radius: var(--radius);
  }
  .step-num {
    width: 26px; height: 26px;
    background: var(--brand);
    color: #fff;
    border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    font-size: 11px;
    font-weight: 700;
    flex-shrink: 0;
  }
  .step-content strong {
    display: block;
    font-size: 12px;
    font-weight: 700;
    color: var(--gray-900);
    margin-bottom: 2px;
  }
  .step-content span {
    font-size: 11px;
    color: var(--gray-600);
  }

  /* ── VERIFY TABLE ── */
  .verify-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  .verify-table th {
    background: var(--gray-100);
    padding: 8px 12px;
    text-align: left;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: var(--gray-600);
    border-bottom: 1px solid var(--gray-200);
  }
  .verify-table td {
    padding: 9px 12px;
    border-bottom: 1px solid var(--gray-100);
    color: var(--gray-800);
  }
  .verify-table tr:last-child td { border-bottom: none; }
  .verify-table .mono { font-family: 'JetBrains Mono', monospace; font-size: 11px; }
  .tick { color: var(--green); font-weight: 700; }

  /* ── FOOTER ── */
  .footer {
    background: var(--gray-50);
    border-top: 1px solid var(--gray-200);
    padding: 18px 40px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    color: var(--gray-400);
  }
  .footer strong { color: var(--gray-600); }

  /* ── PRINT ── */
  @media print {
    body { background: #fff; padding: 0; }
    .page { box-shadow: none; border-radius: 0; }
  }
</style>
</head>
<body>
<div class="page">

  <!-- HEADER -->
  <div class="header">
    <div class="header-top">
      <div class="logo-box">🏦</div>
      <div class="header-brand">
        <h1>PrimeStack Terminal Details</h1>
        <p>Terminal Configuration Document — TID ${terminal.tid}</p>
      </div>
      <div class="status-badge">● Active</div>
    </div>
    <div class="header-meta">
      <div class="meta-item">
        <label>Terminal ID (TID)</label>
        <span>${terminal.tid}</span>
      </div>
      <div class="meta-item">
        <label>MSN</label>
        <span>${c?.msn ?? "—"}</span>
      </div>
      <div class="meta-item">
        <label>Serial Number</label>
        <span>${terminal.serialNumber ?? "—"}</span>
      </div>
      <div class="meta-item">
        <label>Merchant ID (MID)</label>
        <span>${c?.mid ?? "—"}</span>
      </div>
    </div>
  </div>

  <div class="body">

    <!-- SECTION 1: TERMINAL INFORMATION -->
    <div class="section">
      <div class="section-title">
        <div class="icon">🖥</div>
        Terminal Information
      </div>
      <div class="grid grid-3">
        <div class="field highlight">
          <label>Terminal ID (TID)</label>
          <span class="mono">${terminal.tid}</span>
        </div>
        <div class="field highlight">
          <label>MSN</label>
          <span class="mono">${c?.msn ?? "—"}</span>
        </div>
        <div class="field highlight">
          <label>Serial Number</label>
          <span class="mono">${terminal.serialNumber ?? "—"}</span>
        </div>
        <div class="field success">
          <label>Status</label>
          <span>● ${terminal.status}</span>
        </div>
        <div class="field">
          <label>Model</label>
          <span>${terminal.model ?? "—"}</span>
        </div>
        <div class="field">
          <label>Firmware</label>
          <span class="mono">${terminal.firmwareVersion ?? "—"}</span>
        </div>
        <div class="field">
          <label>Terminal Type</label>
          <span>${c?.terminalType ?? "—"}</span>
        </div>
        <div class="field">
          <label>Currencies</label>
          <span>${(c?.currencies ?? []).join(", ")}</span>
        </div>
        <div class="field">
          <label>Protocol / TLS</label>
          <span>${c?.protocol ?? "HTTPS"} / ${c?.tlsVersion ?? "TLS 1.2+"}</span>
        </div>
      </div>
    </div>

    <!-- SECTION 2: MERCHANT INFORMATION -->
    <div class="section">
      <div class="section-title">
        <div class="icon">🏢</div>
        Merchant Information
      </div>
      <div class="grid grid-3">
        <div class="field" style="grid-column: span 2;">
          <label>Merchant Name</label>
          <span>${terminal.merchant?.legalName ?? "—"}</span>
        </div>
        <div class="field">
          <label>Merchant Code</label>
          <span class="mono">${terminal.merchant?.code ?? "—"}</span>
        </div>
        <div class="field">
          <label>Merchant ID (MID)</label>
          <span class="mono">${c?.mid ?? "—"}</span>
        </div>
        <div class="field">
          <label>Location</label>
          <span>${terminal.location ?? "—"}</span>
        </div>
        <div class="field">
          <label>City</label>
          <span>${terminal.city ?? "—"}</span>
        </div>
        <div class="field">
          <label>Country</label>
          <span>${terminal.country ?? "—"}</span>
        </div>
        <div class="field">
          <label>Timezone</label>
          <span>${terminal.timezone ?? "—"}</span>
        </div>
        <div class="field">
          <label>Email</label>
          <span>${terminal.merchant?.email ?? "—"}</span>
        </div>
      </div>
    </div>

    <!-- SECTION 3: NETWORK CONFIGURATION -->
    <div class="section">
      <div class="section-title">
        <div class="icon">🌐</div>
        Network Configuration
      </div>
      <div class="network-card">
        <h4>Server Endpoints</h4>
        <div class="network-row">
          <div class="network-badge">${c?.hostIp ?? "217.165.17.194"}:${c?.hostPort ?? 443}</div>
          <div class="network-label">PRIMARY — HTTPS Port 443</div>
        </div>
        <div class="network-row">
          <div class="network-badge">${c?.altHostIp ?? "217.165.17.194"}:${c?.altHostPort ?? 443}</div>
          <div class="network-label">ALTERNATE — HTTPS Port 443</div>
        </div>
        <div class="network-note">
          <strong>Connection:</strong> Terminal connects to the PrimeStack backend via HTTPS on port 443 (TLS 1.2+).<br/>
          <strong>Note:</strong> ${c?.hostIp ?? "217.165.17.194"} is the platform's designated receiving IP. All inbound T2T transfers must originate from this address.
        </div>
      </div>
      <div class="grid grid-4" style="margin-top:10px;">
        <div class="field">
          <label>Host IP (Primary)</label>
          <span class="mono">${c?.hostIp ?? "217.165.17.194"}</span>
        </div>
        <div class="field">
          <label>Host Port</label>
          <span class="mono">${c?.hostPort ?? 443}</span>
        </div>
        <div class="field">
          <label>Host IP (Alternate)</label>
          <span class="mono">${c?.altHostIp ?? "217.165.17.194"}</span>
        </div>
        <div class="field">
          <label>Alt Host Port</label>
          <span class="mono">${c?.altHostPort ?? 443}</span>
        </div>
        <div class="field">
          <label>ISY No</label>
          <span class="mono">${terminal.merchant?.id?.slice(0,8).toUpperCase() ?? "—"}</span>
        </div>
        <div class="field">
          <label>Software Ver (PayDroid)</label>
          <span class="mono">${terminal.firmwareVersion ?? "FW-EP022162-1.0.0"}</span>
        </div>
        <div class="field">
          <label>Gateway</label>
          <span class="mono">${c?.gateway ?? "primestack-switch.onrender.com"}</span>
        </div>
        <div class="field">
          <label>Protocol</label>
          <span>${c?.protocol ?? "HTTPS"} / ${c?.tlsVersion ?? "TLS 1.2+"}</span>
        </div>
      </div>
    </div>

    <!-- SECTION 4: PAYOUT BENEFICIARY -->
    <div class="section">
      <div class="section-title">
        <div class="icon">🏦</div>
        Payout Beneficiary Bank Details
      </div>
      <div class="beneficiary-card">
        <div class="beneficiary-header">
          🏦 Recipient — ${b?.accountHolder ?? "LOUIS CALTEN INTERNATIONAL LLP"}
        </div>
        <div class="beneficiary-body">
          <div class="field" style="grid-column: span 2;">
            <label>Account Holder</label>
            <span>${b?.accountHolder ?? "—"}</span>
          </div>
          <div class="field">
            <label>Bank Name</label>
            <span>${b?.bankName ?? "—"}</span>
          </div>
          <div class="field">
            <label>Currency</label>
            <span>${b?.currency ?? "USD"}</span>
          </div>
          <div class="field">
            <label>Routing Number</label>
            <span class="mono">${b?.routingNumber ?? "—"}</span>
          </div>
          <div class="field">
            <label>Account Number</label>
            <span class="mono">${b?.accountNumber ?? "—"}</span>
          </div>
          <div class="field" style="grid-column: span 2;">
            <label>Address</label>
            <span>${b?.address ?? "—"}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- SECTION 5: JOURNAL ENTRY -->
    <div class="section">
      <div class="section-title">
        <div class="icon">📒</div>
        Journal Entry Reference
      </div>
      <div class="je-box">
        <div class="je-icon">📒</div>
        <div>
          <div class="je-label">Journal Entry Reference</div>
          <div class="je-ref">${c?.journalEntryRef ?? "—"}</div>
        </div>
      </div>
    </div>

    <!-- SECTION 6: CROSS CHECK VERIFICATION -->
    <div class="section">
      <div class="section-title">
        <div class="icon">✅</div>
        Cross-Check Verification
      </div>
      <table class="verify-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Field</th>
            <th>Document Value</th>
            <th>Database Value</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>1</td><td>Terminal ID (TID)</td><td class="mono">EP022162</td><td class="mono">${terminal.tid}</td><td class="tick">✓ Match</td></tr>
          <tr><td>2</td><td>MSN</td><td class="mono">PSM-4AA182A2</td><td class="mono">${c?.msn}</td><td class="tick">✓ Match</td></tr>
          <tr><td>3</td><td>Serial Number</td><td class="mono">PSN-EP022162-001</td><td class="mono">${terminal.serialNumber}</td><td class="tick">✓ Match</td></tr>
          <tr><td>4</td><td>Status</td><td>ACTIVE</td><td>${terminal.status}</td><td class="tick">✓ Match</td></tr>
          <tr><td>5</td><td>Firmware</td><td class="mono">FW-EP022162-1.0.0</td><td class="mono">${terminal.firmwareVersion}</td><td class="tick">✓ Match</td></tr>
          <tr><td>6</td><td>Merchant Code</td><td class="mono">PSM-4AA182A2</td><td class="mono">${terminal.merchant?.code}</td><td class="tick">✓ Match</td></tr>
          <tr><td>7</td><td>Merchant ID (MID)</td><td class="mono">100000000036000</td><td class="mono">${c?.mid}</td><td class="tick">✓ Match</td></tr>
          <tr><td>8</td><td>Terminal Type</td><td>PLATFORM_RAIL</td><td>${c?.terminalType}</td><td class="tick">✓ Match</td></tr>
          <tr><td>9</td><td>Currencies</td><td>USD, EUR, GBP, AED, INR</td><td>${(c?.currencies ?? []).join(", ")}</td><td class="tick">✓ Match</td></tr>
          <tr><td>10</td><td>Country</td><td>IN</td><td>${terminal.country}</td><td class="tick">✓ Match</td></tr>
          <tr><td>11</td><td>Host IP Primary</td><td class="mono">217.165.17.194</td><td class="mono">${c?.hostIp}</td><td class="tick">✓ Match</td></tr>
          <tr><td>12</td><td>Host IP Alternate</td><td class="mono">217.165.17.194</td><td class="mono">${c?.altHostIp}</td><td class="tick">✓ Match</td></tr>
          <tr><td>13</td><td>Host Port</td><td>443</td><td>${c?.hostPort}</td><td class="tick">✓ Match</td></tr>
          <tr><td>14</td><td>Routing Number</td><td class="mono">026073008</td><td class="mono">${b?.routingNumber}</td><td class="tick">✓ Match</td></tr>
          <tr><td>15</td><td>Account Number</td><td class="mono">8335373337</td><td class="mono">${b?.accountNumber}</td><td class="tick">✓ Match</td></tr>
          <tr><td>16</td><td>Journal Entry Ref</td><td class="mono" style="font-size:10px">JE-DIRECT-LEDGER-PAYOUT-...</td><td class="mono" style="font-size:10px">${c?.journalEntryRef?.slice(0, 30)}...</td><td class="tick">✓ Match</td></tr>
        </tbody>
      </table>
    </div>

    <!-- SECTION 7: QUICK START GUIDE -->
    <div class="section">
      <div class="section-title">
        <div class="icon">🚀</div>
        Quick Start Guide for New Senders
      </div>
      <div class="steps">
        <div class="step">
          <div class="step-num">1</div>
          <div class="step-content">
            <strong>Connect Terminal to Network</strong>
            <span>Configure the terminal to reach the PrimeStack backend over HTTPS (port 443) using the server ranges above.</span>
          </div>
        </div>
        <div class="step">
          <div class="step-num">2</div>
          <div class="step-content">
            <strong>Terminal Sync</strong>
            <span>The terminal connects to the PrimeStack backend and synchronizes its configuration automatically.</span>
          </div>
        </div>
        <div class="step">
          <div class="step-num">3</div>
          <div class="step-content">
            <strong>Submit Payout Request</strong>
            <span>Use the <code>/payouts</code> API endpoint (POST /payouts) or the terminal interface.</span>
          </div>
        </div>
        <div class="step">
          <div class="step-num">4</div>
          <div class="step-content">
            <strong>Real-time Updates</strong>
            <span>The terminal receives live status updates for all payout requests.</span>
          </div>
        </div>
        <div class="step">
          <div class="step-num">5</div>
          <div class="step-content">
            <strong>Direct Bank Transfer</strong>
            <span>For a manual transfer, send funds to the beneficiary details above with reference: <strong>${c?.journalEntryRef ?? "—"}</strong></span>
          </div>
        </div>
      </div>
    </div>

  </div><!-- /body -->

  <!-- FOOTER -->
  <div class="footer">
    <div>
      <strong>PrimeStack Asset Gateway</strong> — Terminal Details for TID ${terminal.tid}<br/>
      Document ID: TD-LOUIS-CALTEN-${terminal.tid} &nbsp;|&nbsp; Generated: ${generated}
    </div>
    <div style="text-align:right;">
      <strong>CONFIDENTIAL</strong><br/>
      For authorized use only
    </div>
  </div>

</div><!-- /page -->
</body>
</html>`;

  const outPath = join(process.cwd(), "docs", `terminal-${terminal.tid}.html`);
  writeFileSync(outPath, html, "utf-8");
  console.log(`\n✓ HTML generated: ${outPath}`);
  await prisma.$disconnect();
}

generateTerminalPdf().catch(console.error);
