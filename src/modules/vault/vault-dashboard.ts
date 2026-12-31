/**
 * Vault Bank Integration Dashboard HTML
 *
 * Admin UI for managing bank connectors, viewing balances,
 * and initiating fund transfers. Supports ANY bank with API access.
 */
export const vaultBankDashboardHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>PrimeStack | Vault Bank Connectors</title>
  <style>
    :root{color-scheme:dark;--bg:#0B1020;--panel:#121A2B;--panel-raised:#151f33;--border:#1F2B44;--accent:#00D4FF;--success:#00C853;--warning:#FFB300;--risk:#FF5252;--text:#FFFFFF;--muted:#AEB6C4}
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text);font-size:13px;line-height:1.6;min-height:100vh}
    button,input,select,textarea{font:inherit}
    a{color:var(--accent);text-decoration:none}
    .container{max-width:1400px;margin:0 auto;padding:24px}
    
    /* Header */
    .header{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;padding-bottom:16px;border-bottom:1px solid var(--border)}
    .header-left h1{font-size:24px;font-weight:700;letter-spacing:-.02em;margin-bottom:4px}
    .header-left p{color:var(--muted);font-size:13px}
    .header-right{display:flex;gap:10px}
    
    /* Buttons */
    .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:38px;padding:0 16px;border:1px solid var(--border);border-radius:8px;background:#111a2b;color:#dce5f2;cursor:pointer;font-size:13px;font-weight:500;transition:all .15s}
    .btn:hover{border-color:#3c5577;background:#16243a}
    .btn.primary{border-color:#08677d;background:#083747;color:#dffaff}
    .btn.primary:hover{background:#0a4a5e}
    .btn.success{border-color:#2d7348;background:#1b3d2b;color:#c5ffc5}
    .btn.danger{border-color:#73484b;background:#2b1b24;color:#ffc5c5}
    .btn.small{height:32px;padding:0 12px;font-size:12px}
    .btn:disabled{opacity:.5;cursor:not-allowed}
    
    /* Notice */
    .notice{display:none;margin-bottom:20px;padding:12px 16px;border-radius:8px;font-size:13px}
    .notice.error{display:block;background:#2b1b24;border:1px solid #73484b;color:#ffc5c5}
    .notice.success{display:block;background:#1b2b24;border:1px solid #48734b;color:#c5ffc5}
    .notice.warning{display:block;background:#2b241b;border:1px solid #73484b;color:#ffc5c5}
    
    /* Stats */
    .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:24px}
    .stat{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:16px}
    .stat-label{font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:var(--muted);margin-bottom:6px}
    .stat-value{font-size:28px;font-weight:700;letter-spacing:-.02em}
    .stat-value.accent{color:var(--accent)}
    .stat-value.success{color:var(--success)}
    .stat-value.warning{color:var(--warning)}
    
    /* Cards */
    .card{background:var(--panel);border:1px solid var(--border);border-radius:12px;margin-bottom:20px}
    .card-header{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--border)}
    .card-title{font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px}
    .card-body{padding:20px}
    
    /* Bank Grid */
    .bank-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:16px}
    
    /* Bank Card */
    .bank-card{background:linear-gradient(145deg,#121A2B,#101727);border:1px solid var(--border);border-radius:12px;overflow:hidden}
    .bank-card-header{display:flex;align-items:flex-start;justify-content:space-between;padding:16px;background:rgba(0,212,255,.05);border-bottom:1px solid var(--border)}
    .bank-info{flex:1}
    .bank-name{font-size:16px;font-weight:600;margin-bottom:2px}
    .bank-label{color:var(--muted);font-size:12px}
    .bank-status{padding:4px 10px;border-radius:99px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px}
    .bank-status.active{background:rgba(0,200,83,.15);color:var(--success);border:1px solid rgba(0,200,83,.3)}
    .bank-status.inactive{background:rgba(255,179,0,.15);color:var(--warning);border:1px solid rgba(255,179,0,.3)}
    .bank-status.error{background:rgba(255,82,82,.15);color:var(--risk);border:1px solid rgba(255,82,82,.3)}
    
    .bank-card-body{padding:16px}
    .bank-details{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .detail-item{font-size:12px}
    .detail-label{color:var(--muted);font-size:10px;text-transform:uppercase;letter-spacing:.3px;margin-bottom:2px}
    .detail-value{color:var(--text);font-weight:500}
    
    /* API Badge */
    .api-badge{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:4px;font-size:10px;font-weight:600;text-transform:uppercase}
    .api-badge.configured{background:rgba(0,212,255,.1);color:var(--accent)}
    .api-badge.not-configured{background:rgba(255,179,0,.1);color:var(--warning)}
    
    /* Bank Actions */
    .bank-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;padding-top:16px;border-top:1px solid var(--border)}
    
    /* Balance Display */
    .balance-display{font-size:20px;font-weight:700;color:var(--success)}
    .balance-currency{font-size:12px;color:var(--muted);margin-left:4px}
    .balance-meta{font-size:11px;color:var(--muted);margin-top:4px}
    
    /* Empty State */
    .empty{text-align:center;padding:60px 20px;color:var(--muted)}
    .empty-icon{font-size:48px;margin-bottom:16px;opacity:.5}
    .empty-title{font-size:16px;font-weight:600;color:var(--text);margin-bottom:8px}
    .empty-desc{font-size:13px;margin-bottom:20px}
    
    /* Modal */
    .modal-overlay{position:fixed;inset:0;background:rgba(0,0,0,.75);display:none;place-items:center;z-index:100}
    .modal-overlay.visible{display:grid}
    .modal{background:var(--panel);border:1px solid var(--border);border-radius:16px;width:100%;max-width:560px;max-height:90vh;overflow:auto}
    .modal-header{display:flex;align-items:center;justify-content:space-between;padding:20px;border-bottom:1px solid var(--border)}
    .modal-title{font-size:18px;font-weight:600}
    .modal-close{background:none;border:none;color:var(--muted);font-size:24px;cursor:pointer;padding:0;line-height:1}
    .modal-close:hover{color:var(--text)}
    .modal-body{padding:20px}
    .modal-footer{display:flex;justify-content:flex-end;gap:10px;padding:16px 20px;border-top:1px solid var(--border)}
    
    /* Form */
    .form-group{margin-bottom:16px}
    .form-label{display:block;font-size:11px;color:var(--muted);margin-bottom:6px;font-weight:500;text-transform:uppercase;letter-spacing:.3px}
    .form-input{width:100%;height:42px;padding:0 12px;border:1px solid var(--border);border-radius:8px;background:#0e1728;color:var(--text);font-size:14px}
    .form-input:focus{outline:none;border-color:var(--accent)}
    textarea.form-input{height:auto;padding:12px;min-height:80px;resize:vertical;font-family:inherit}
    .form-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .form-hint{font-size:11px;color:var(--muted);margin-top:4px}
    
    /* Spinner */
    .spinner{display:inline-block;width:16px;height:16px;border:2px solid transparent;border-top-color:currentColor;border-radius:50%;animation:spin .8s linear infinite}
    @keyframes spin{to{transform:rotate(360deg)}}
    
    /* Routing Numbers */
    .routing-info{background:rgba(0,212,255,.05);border:1px solid rgba(0,212,255,.2);border-radius:8px;padding:12px;margin-top:12px}
    .routing-title{font-size:11px;font-weight:600;color:var(--accent);margin-bottom:8px;text-transform:uppercase;letter-spacing:.5px}
    .routing-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
    .routing-item{font-size:11px}
    .routing-label{color:var(--muted)}
    .routing-value{color:var(--text);font-weight:500;font-family:monospace}
  </style>
</head>
<body>
  <div class="container">
    <!-- Header -->
    <div class="header">
      <div class="header-left">
        <h1>🏦 Vault Bank Connectors</h1>
        <p>Connect external bank accounts for API integration, fund transfers, and balance inquiries</p>
      </div>
      <div class="header-right">
        <button class="btn" onclick="loadConnectors()">↻ Refresh</button>
        <button class="btn primary" onclick="showCreateModal()">+ Add Bank</button>
      </div>
    </div>
    
    <!-- Notice -->
    <div id="notice" class="notice"></div>
    
    <!-- Stats -->
    <div class="stats">
      <div class="stat">
        <div class="stat-label">Connected Banks</div>
        <div class="stat-value accent" id="stat-total">0</div>
      </div>
      <div class="stat">
        <div class="stat-label">API Configured</div>
        <div class="stat-value success" id="stat-api">0</div>
      </div>
      <div class="stat">
        <div class="stat-label">Manual Mode</div>
        <div class="stat-value warning" id="stat-manual">0</div>
      </div>
      <div class="stat">
        <div class="stat-label">Currencies</div>
        <div class="stat-value accent" id="stat-currencies">0</div>
      </div>
    </div>
    
    <!-- Bank Cards -->
    <div class="card">
      <div class="card-header">
        <span class="card-title">🏦 Bank Connectors</span>
        <span id="connector-count" style="color:var(--muted);font-size:12px">Loading...</span>
      </div>
      <div class="card-body">
        <div id="connectors" class="bank-grid">
          <div class="empty">
            <div class="spinner"></div>
            <div style="margin-top:12px">Loading connectors...</div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Create/Edit Modal -->
  <div id="modal" class="modal-overlay">
    <div class="modal">
      <div class="modal-header">
        <span class="modal-title" id="modal-title">Add Bank Connector</span>
        <button class="modal-close" onclick="closeModal()">&times;</button>
      </div>
      <div class="modal-body">
        <form id="connector-form">
          <input type="hidden" id="connector-id">
          
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Label *</label>
              <input type="text" class="form-input" id="label" placeholder="e.g., Wells Fargo - Operating">
            </div>
            <div class="form-group">
              <label class="form-label">Currency</label>
              <select class="form-input" id="currency">
                <option value="USD">USD - US Dollar</option>
                <option value="EUR">EUR - Euro</option>
                <option value="GBP">GBP - British Pound</option>
                <option value="AED">AED - UAE Dirham</option>
                <option value="NGN">NGN - Nigerian Naira</option>
                <option value="KES">KES - Kenyan Shilling</option>
              </select>
            </div>
          </div>
          
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Bank Name *</label>
              <input type="text" class="form-input" id="bankName" placeholder="Wells Fargo Bank, N.A.">
            </div>
            <div class="form-group">
              <label class="form-label">Country</label>
              <select class="form-input" id="country">
                <option value="US">United States</option>
                <option value="GB">United Kingdom</option>
                <option value="EU">European Union</option>
                <option value="AE">UAE</option>
                <option value="NG">Nigeria</option>
                <option value="KE">Kenya</option>
              </select>
            </div>
          </div>
          
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Account Number *</label>
              <input type="text" class="form-input" id="accountNumber" placeholder="1234567890">
            </div>
            <div class="form-group">
              <label class="form-label">SWIFT/BIC Code</label>
              <input type="text" class="form-input" id="swiftCode" placeholder="WFBIUS6S">
            </div>
          </div>
          
          <div class="form-group">
            <label class="form-label">Account Holder Name *</label>
            <input type="text" class="form-input" id="accountHolder" placeholder="Company or individual name">
          </div>
          
          <hr style="border:none;border-top:1px solid var(--border);margin:20px 0">
          
          <div class="form-group">
            <label class="form-label">API Endpoint URL</label>
            <input type="url" class="form-input" id="bankApiEndpoint" placeholder="https://api.bank.com/v1">
            <div class="form-hint">Your bank's API endpoint for balance inquiries and transfers</div>
          </div>
          
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">API Key</label>
              <input type="text" class="form-input" id="apiKey" placeholder="Your API key from the bank">
            </div>
            <div class="form-group">
              <label class="form-label">Secret Key</label>
              <input type="password" class="form-input" id="secretKey" placeholder="Your secret key for signing">
            </div>
          </div>
          
          <div class="form-group">
            <label class="form-label">Vault Ledger Account Code</label>
            <input type="text" class="form-input" id="vaultAccountCode" placeholder="VAULT:BANK-NAME:USD">
            <div class="form-hint">Ledger account code for tracking this vault's balance</div>
          </div>
        </form>
      </div>
      <div class="modal-footer">
        <button class="btn" onclick="closeModal()">Cancel</button>
        <button class="btn primary" onclick="saveConnector()">Save Connector</button>
      </div>
    </div>
  </div>

  <!-- Balance Modal -->
  <div id="balance-modal" class="modal-overlay">
    <div class="modal">
      <div class="modal-header">
        <span class="modal-title">Account Balance</span>
        <button class="modal-close" onclick="closeBalanceModal()">&times;</button>
      </div>
      <div class="modal-body" style="text-align:center;padding:32px">
        <div id="balance-content">
          <div class="spinner"></div>
          <div style="margin-top:12px;color:var(--muted)">Fetching balance...</div>
        </div>
      </div>
    </div>
  </div>

  <script>
    let connectors = [];
    
    async function loadConnectors() {
      try {
        const res = await api('/vault/connectors');
        connectors = res.data || [];
        renderConnectors();
        updateStats();
      } catch (err) {
        showNotice('Failed to load connectors: ' + err.message, 'error');
      }
    }
    
    function updateStats() {
      const total = connectors.length;
      const apiConfigured = connectors.filter(c => c.bankApiEndpoint).length;
      const manual = total - apiConfigured;
      const currencies = new Set(connectors.map(c => c.currency)).size;
      
      document.getElementById('stat-total').textContent = total;
      document.getElementById('stat-api').textContent = apiConfigured;
      document.getElementById('stat-manual').textContent = manual;
      document.getElementById('stat-currencies').textContent = currencies;
      document.getElementById('connector-count').textContent = total + ' connector' + (total !== 1 ? 's' : '');
    }
    
    function renderConnectors() {
      const container = document.getElementById('connectors');
      
      if (connectors.length === 0) {
        container.innerHTML = \`
          <div class="empty" style="grid-column:1/-1">
            <div class="empty-icon">🏦</div>
            <div class="empty-title">No Bank Connectors</div>
            <div class="empty-desc">Connect your first bank account to enable API integration, balance inquiries, and fund transfers.</div>
            <button class="btn primary" onclick="showCreateModal()">+ Add Your First Bank</button>
          </div>
        \`;
        return;
      }
      
      container.innerHTML = connectors.map(c => {
        const metadata = c.metadata || {};
        const routing = metadata.routingNumbers || {};
        return \`
          <div class="bank-card">
            <div class="bank-card-header">
              <div class="bank-info">
                <div class="bank-name">\${escapeHtml(c.bankName)}</div>
                <div class="bank-label">\${escapeHtml(c.label)}</div>
              </div>
              <span class="bank-status \${c.status.toLowerCase()}">\${c.status}</span>
            </div>
            <div class="bank-card-body">
              <div class="bank-details">
                <div class="detail-item">
                  <div class="detail-label">Account</div>
                  <div class="detail-value">\${escapeHtml(c.accountNumber)}</div>
                </div>
                <div class="detail-item">
                  <div class="detail-label">Holder</div>
                  <div class="detail-value">\${escapeHtml(c.accountHolder)}</div>
                </div>
                <div class="detail-item">
                  <div class="detail-label">Currency</div>
                  <div class="detail-value">\${c.currency}</div>
                </div>
                <div class="detail-item">
                  <div class="detail-label">SWIFT</div>
                  <div class="detail-value">\${c.swiftCode || '—'}</div>
                </div>
                <div class="detail-item">
                  <div class="detail-label">API Status</div>
                  <div class="detail-value">
                    \${c.bankApiEndpoint 
                      ? \`<span class="api-badge configured">✓ API Configured</span>\`
                      : \`<span class="api-badge not-configured">Manual</span>\`}
                  </div>
                </div>
                <div class="detail-item">
                  <div class="detail-label">Country</div>
                  <div class="detail-value">\${c.country}</div>
                </div>
              </div>
              
              \${routing.ach || routing.wire || routing.swift ? \`
                <div class="routing-info">
                  <div class="routing-title">Routing Numbers</div>
                  <div class="routing-grid">
                    \${routing.ach ? \`<div class="routing-item"><span class="routing-label">ACH: </span><span class="routing-value">\${routing.ach}</span></div>\` : ''}
                    \${routing.wire ? \`<div class="routing-item"><span class="routing-label">Wire: </span><span class="routing-value">\${routing.wire}</span></div>\` : ''}
                    \${routing.swift ? \`<div class="routing-item"><span class="routing-label">SWIFT: </span><span class="routing-value">\${routing.swift}</span></div>\` : ''}
                  </div>
                </div>
              \` : ''}
              
              <div class="bank-actions">
                \${c.bankApiEndpoint ? \`
                  <button class="btn small" onclick="testConnection('\${c.id}')">🧪 Test</button>
                  <button class="btn small" onclick="showBalance('\${c.id}')">💰 Balance</button>
                \` : ''}
                <button class="btn small primary" onclick="showEditModal('\${c.id}')">✏️ Edit</button>
                <button class="btn small danger" onclick="deleteConnector('\${c.id}')">🗑️ Delete</button>
              </div>
            </div>
          </div>
        \`;
      }).join('');
    }
    
    function showCreateModal() {
      document.getElementById('modal-title').textContent = 'Add Bank Connector';
      document.getElementById('connector-form').reset();
      document.getElementById('connector-id').value = '';
      document.getElementById('modal').classList.add('visible');
    }
    
    function showEditModal(id) {
      const c = connectors.find(x => x.id === id);
      if (!c) return;
      
      document.getElementById('modal-title').textContent = 'Edit Bank Connector';
      document.getElementById('connector-id').value = c.id;
      document.getElementById('label').value = c.label;
      document.getElementById('bankName').value = c.bankName;
      document.getElementById('accountNumber').value = '';
      document.getElementById('swiftCode').value = c.swiftCode || '';
      document.getElementById('accountHolder').value = c.accountHolder;
      document.getElementById('country').value = c.country;
      document.getElementById('currency').value = c.currency;
      document.getElementById('bankApiEndpoint').value = c.bankApiEndpoint || '';
      document.getElementById('vaultAccountCode').value = c.vaultAccountCode;
      
      document.getElementById('modal').classList.add('visible');
    }
    
    function closeModal() {
      document.getElementById('modal').classList.remove('visible');
    }
    
    async function saveConnector() {
      const id = document.getElementById('connector-id').value;
      const data = {
        label: document.getElementById('label').value,
        bankName: document.getElementById('bankName').value,
        accountNumber: document.getElementById('accountNumber').value,
        swiftCode: document.getElementById('swiftCode').value || undefined,
        accountHolder: document.getElementById('accountHolder').value,
        country: document.getElementById('country').value,
        currency: document.getElementById('currency').value,
        bankApiEndpoint: document.getElementById('bankApiEndpoint').value || undefined,
        apiKey: document.getElementById('apiKey').value || undefined,
        secretKey: document.getElementById('secretKey').value || undefined,
        vaultAccountCode: document.getElementById('vaultAccountCode').value,
      };
      
      if (!data.label || !data.bankName || !data.accountHolder) {
        showNotice('Please fill in all required fields', 'error');
        return;
      }
      
      try {
        if (id) {
          await api(\`/vault/connectors/\${id}\`, 'PATCH', data);
          showNotice('Connector updated successfully', 'success');
        } else {
          await api('/vault/connectors', 'POST', data);
          showNotice('Connector created successfully', 'success');
        }
        closeModal();
        loadConnectors();
      } catch (err) {
        showNotice('Failed to save: ' + err.message, 'error');
      }
    }
    
    async function deleteConnector(id) {
      if (!confirm('Delete this bank connector? This cannot be undone.')) return;
      
      try {
        await api(\`/vault/connectors/\${id}\`, 'DELETE');
        showNotice('Connector deleted', 'success');
        loadConnectors();
      } catch (err) {
        showNotice('Failed to delete: ' + err.message, 'error');
      }
    }
    
    async function testConnection(id) {
      showNotice('Testing connection...', 'success');
      try {
        const res = await api(\`/vault/connectors/\${id}/test\`, 'POST');
        if (res.data.success) {
          showNotice(\`✓ Connection successful! Latency: \${res.data.latencyMs}ms\`, 'success');
        } else {
          showNotice(\`✗ Connection failed: \${res.data.error}\`, 'error');
        }
      } catch (err) {
        showNotice('Test failed: ' + err.message, 'error');
      }
    }
    
    function showBalance(id) {
      document.getElementById('balance-modal').classList.add('visible');
      document.getElementById('balance-content').innerHTML = '<div class="spinner"></div><div style="margin-top:12px;color:var(--muted)">Fetching balance...</div>';
      
      api(\`/vault/connectors/\${id}/balance\`)
        .then(res => {
          document.getElementById('balance-content').innerHTML = \`
            <div class="balance-display">\${res.data.availableBalance}<span class="balance-currency">\${res.data.currency}</span></div>
            <div class="balance-meta">Available Balance</div>
            \${res.data.currentBalance ? \`<div style="margin-top:20px;color:var(--muted);font-size:12px">Current Balance: \${res.data.currentBalance}</div>\` : ''}
            <div style="margin-top:8px;color:var(--muted);font-size:11px">Last updated: \${new Date(res.data.lastUpdated).toLocaleString()}</div>
          \`;
        })
        .catch(err => {
          document.getElementById('balance-content').innerHTML = \`<div style="color:var(--risk)">Failed to fetch balance<br><small>\${err.message}</small></div>\`;
        });
    }
    
    function closeBalanceModal() {
      document.getElementById('balance-modal').classList.remove('visible');
    }
    
    async function api(path, method = 'GET', body = null) {
      const opts = { method, headers: { 'Content-Type': 'application/json' } };
      if (body) opts.body = JSON.stringify(body);
      const res = await fetch(path, opts);
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Request failed');
      return data;
    }
    
    function showNotice(msg, type = 'error') {
      const el = document.getElementById('notice');
      el.textContent = msg;
      el.className = 'notice ' + type;
      setTimeout(() => { el.className = 'notice'; }, 5000);
    }
    
    function escapeHtml(str) {
      return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    
    // Init
    loadConnectors();
  </script>
</body>
</html>`;
