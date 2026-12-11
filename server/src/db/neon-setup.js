import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const INIT_SCRIPT = path.join(__dirname, 'init.js');

const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const csrfToken = crypto.randomBytes(24).toString('hex');

function normalizeConnectionUri(rawValue) {
  let cleaned = String(rawValue || '')
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim();

  const match = cleaned.match(/(?:postgresql|postgres):\/\/[^\s'"<>`]+/i);
  if (match) {
    cleaned = match[0];
  } else {
    cleaned = cleaned.replace(/^['"]+|['"]+$/g, '').trim();
  }

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error('Invalid PostgreSQL URL format. Expected postgresql://USERNAME:PASSWORD@HOST/DATABASE?sslmode=require');
  }

  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'postgresql' && scheme !== 'postgres') {
    throw new Error(`Invalid PostgreSQL URL scheme ("${scheme}"). Expected postgresql:// or postgres://.`);
  }
  if (!parsed.hostname || parsed.hostname === 'base') {
    throw new Error('Invalid or missing database hostname.');
  }
  if (
    /YOUR_PASSWORD|YOUR-PASSWORD|<password>|\[YOUR-PASSWORD\]|\[password\]/i.test(cleaned) ||
    !parsed.password ||
    /^\*{3,}$/.test(parsed.password)
  ) {
    throw new Error('Connection string contains a missing or placeholder password. Enter your actual Neon password.');
  }

  return {
    uri: cleaned,
    host: parsed.hostname,
    database: parsed.pathname.replace(/^\/+/, '') || 'neondb',
  };
}

function runInitWithInMemoryEnv(connectionUri) {
  return new Promise((resolve) => {
    const childEnv = {
      ...process.env,
      DATABASE_URL: connectionUri,
      DATABASE_SSL: 'true',
    };

    const child = spawn(process.execPath, [INIT_SCRIPT], {
      cwd: path.resolve(__dirname, '../..'),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv,
    });

    // Clear password reference from parent's env object immediately after spawn copies it
    childEnv.DATABASE_URL = '';
    delete childEnv.DATABASE_URL;

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      resolve({ exitCode: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

function openBrowserUrl(url) {
  try {
    if (process.platform === 'win32') {
      // Use PowerShell Start-Process (ShellExecute) without hiding the launched browser window
      spawn(
        'powershell.exe',
        ['-NoProfile', '-Command', `Start-Process -FilePath '${url}'`],
        {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        }
      ).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    console.log(`[Neon Setup] Browser launch triggered for ${url}`);
  } catch (err) {
    console.warn(`[Neon Setup] Could not auto-open browser: ${err.message}`);
  }
}

function renderHtmlPage() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ForgeFlow — Secure Neon Database Setup</title>
  <style>
    :root { color-scheme: dark; }
    body {
      margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: #060b16; color: #e2e8f0; min-height: 100vh;
      display: grid; place-items: center; padding: 24px;
    }
    .card {
      width: 100%; max-width: 560px; background: #0d1527;
      border: 1px solid #1e293b; border-radius: 16px; padding: 28px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
    }
    h1 { margin: 0 0 8px; font-size: 20px; color: #f8fafc; }
    p { margin: 0 0 18px; font-size: 13px; line-height: 1.55; color: #94a3b8; }
    label { display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 8px; }
    input[type="password"] {
      width: 100%; box-sizing: border-box; padding: 12px 14px; font-size: 13px;
      background: #060b16; color: #f1f5f9; border: 1px solid #334155; border-radius: 10px;
      outline: none; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    input[type="password"]:focus { border-color: #3b82f6; }
    .actions { display: flex; gap: 10px; margin-top: 16px; }
    button {
      border: 0; border-radius: 10px; padding: 10px 18px; font-size: 13px;
      font-weight: 600; cursor: pointer;
    }
    .primary { background: linear-gradient(90deg, #2563eb, #7c3aed); color: #fff; }
    .primary:disabled { opacity: 0.6; cursor: not-allowed; }
    .secondary { background: #1e293b; color: #cbd5e1; }
    .status {
      margin-top: 18px; padding: 12px 14px; border-radius: 10px;
      font-size: 12px; line-height: 1.5; white-space: pre-wrap; display: none;
    }
    .status.ok { display: block; background: rgba(16,185,129,0.12); border: 1px solid rgba(16,185,129,0.35); color: #a7f3d0; }
    .status.err { display: block; background: rgba(244,63,94,0.12); border: 1px solid rgba(244,63,94,0.35); color: #fecdd3; }
    .note { margin-top: 14px; font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  <main class="card">
    <h1>ForgeFlow — Secure Neon PostgreSQL Setup</h1>
    <p>
      Enter your fresh Neon pooled connection string below
      (<code>postgresql://USERNAME:PASSWORD@HOST/DATABASE?sslmode=require</code>).
      Input is masked, kept strictly in Node.js process memory during initialization,
      never written to disk, and cleared immediately after verification.
    </p>
    <form id="neonForm" autocomplete="off">
      <label for="connInput">NEON_DATABASE_URL (masked)</label>
      <input id="connInput" name="connectionString" type="password" autocomplete="new-password" spellcheck="false" required placeholder="postgresql://neondb_owner:...@ep-...aws.neon.tech/neondb?sslmode=require" />
      <div class="actions">
        <button id="submitBtn" type="submit" class="primary">Authenticate &amp; Initialize Neon DB</button>
        <button id="cancelBtn" type="button" class="secondary">Cancel</button>
      </div>
    </form>
    <div id="statusBox" class="status" role="status"></div>
    <p class="note">One-time loopback session bound to 127.0.0.1 only. This server closes automatically upon completion.</p>
  </main>
  <script>
    const form = document.getElementById('neonForm');
    const input = document.getElementById('connInput');
    const submitBtn = document.getElementById('submitBtn');
    const cancelBtn = document.getElementById('cancelBtn');
    const statusBox = document.getElementById('statusBox');
    const token = ${JSON.stringify(csrfToken)};

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = input.value;
      if (!val.trim()) return;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Connecting & Initializing...';
      statusBox.className = 'status';
      statusBox.textContent = '';

      try {
        const res = await fetch('/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
          body: JSON.stringify({ connectionString: val }),
        });
        const data = await res.json();
        input.value = '';
        if (res.ok && data.ok) {
          statusBox.className = 'status ok';
          statusBox.textContent = data.summary + '\\n\\nYou may close this browser tab and return to Antigravity.';
          submitBtn.textContent = 'Completed';
        } else {
          statusBox.className = 'status err';
          statusBox.textContent = data.error || 'Initialization failed.';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Retry Initialize Neon DB';
        }
      } catch (err) {
        statusBox.className = 'status err';
        statusBox.textContent = 'Connection to local setup listener failed: ' + err.message;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Authenticate & Initialize Neon DB';
      }
    });

    cancelBtn.addEventListener('click', async () => {
      input.value = '';
      await fetch('/cancel', {
        method: 'POST',
        headers: { 'X-CSRF-Token': token },
      }).catch(() => {});
      statusBox.className = 'status err';
      statusBox.textContent = 'Setup canceled. You may close this tab.';
      submitBtn.disabled = true;
    });
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderHtmlPage());
    return;
  }

  if (req.method === 'POST' && (req.url === '/submit' || req.url === '/cancel')) {
    if (req.headers['x-csrf-token'] !== csrfToken) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid session token.' }));
      return;
    }

    if (req.url === '/cancel') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, canceled: true }));
      console.log('NEON_SETUP_CANCELED');
      setTimeout(() => {
        server.close(() => process.exit(1));
      }, 150);
      return;
    }

    let body = '';
    for await (const chunk of req) {
      body += chunk.toString('utf8');
      if (body.length > 16384) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Payload too large.' }));
        return;
      }
    }

    let rawConn = '';
    try {
      const parsedBody = JSON.parse(body);
      rawConn = String(parsedBody?.connectionString || '');
      if (parsedBody && typeof parsedBody === 'object') {
        parsedBody.connectionString = '';
      }
      body = '';

      const normalized = normalizeConnectionUri(rawConn);
      rawConn = '';

      console.log(`[Neon Setup] Validated host=${normalized.host}, database=${normalized.database}, ssl=true`);
      const result = await runInitWithInMemoryEnv(normalized.uri);
      normalized.uri = '';

      if (result.stdout) console.log(result.stdout);
      if (result.stderr) console.error(result.stderr);

      if (result.exitCode === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, summary: result.stdout }));
        setTimeout(() => {
          server.close(() => process.exit(0));
        }, 250);
      } else {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            error: result.stderr || 'Database initialization failed.',
          })
        );
      }
    } catch (err) {
      rawConn = '';
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

const timeoutTimer = setTimeout(() => {
  console.error('NEON_SETUP_TIMEOUT: No credential submitted within 5 minutes.');
  server.close(() => process.exit(1));
}, IDLE_TIMEOUT_MS);
timeoutTimer.unref();

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;
  console.log(`NEON_SETUP_LISTENING: ${url}`);
  openBrowserUrl(url);
});
