export const adminHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Modulus licences</title>
<link rel="stylesheet" href="/admin.css">
</head>
<body>
<main id="signin" class="signin">
<form id="auth" class="card">
<h1>Modulus licences</h1>
<label for="token">Admin password</label>
<input id="token" type="password" autocomplete="off" required>
<button class="primary">Sign in</button>
<p id="signin-status" class="message" role="alert"></p>
</form>
</main>
<div id="app" hidden>
<header>
<h1>Modulus licences</h1>
<div class="actions">
<button id="open-issue" type="button" class="primary">New licence code</button>
<button id="open-resend" type="button">Email codes again</button>
<button id="refresh" type="button">Refresh</button>
<button id="signout" type="button">Sign out</button>
</div>
</header>
<main>
<div class="toolbar">
<div id="filters" class="filters" role="group" aria-label="Show"></div>
<input id="search" type="search" placeholder="Search email, purchase or licence ID" aria-label="Search licences">
</div>
<p id="status" class="message" role="status"></p>
<div class="card list">
<table>
<thead><tr><th scope="col">Customer</th><th scope="col">Licence</th><th scope="col">Activation</th><th scope="col">Feedback</th><th scope="col"><span class="hidden">Details</span></th></tr></thead>
<tbody id="rows"></tbody>
</table>
<p id="empty" class="empty" hidden></p>
</div>
<p class="note">Times are in your own time zone.</p>
</main>
</div>
<dialog id="details" aria-labelledby="details-title">
<div class="dialog-head"><h2 id="details-title"></h2><button type="button" data-close>Close</button></div>
<div id="details-body"></div>
</dialog>
<dialog id="issue" aria-labelledby="issue-title">
<div class="dialog-head"><h2 id="issue-title">New licence code</h2><button type="button" data-close>Close</button></div>
<div id="issue-choice">
<p>One code activates Modulus on one PC.</p>
<div class="choices">
<button id="issue-full" type="button"><strong>Full</strong><span>No end date, all updates</span></button>
<button id="issue-free" type="button"><strong>Free</strong><span>No end date, updates for one year</span></button>
</div>
</div>
<div id="issue-result" hidden>
<p id="issue-kind"></p>
<output id="issued" class="code"></output>
<p>Copy it now: it cannot be shown again.</p>
<button id="copy-code" type="button" class="primary">Copy code</button>
</div>
<p id="issue-status" class="message" role="status"></p>
</dialog>
<dialog id="resend-dialog" aria-labelledby="resend-title">
<div class="dialog-head"><h2 id="resend-title">Email codes again</h2><button type="button" data-close>Close</button></div>
<form id="resend">
<p>Sends every code of a purchase to the buyer's email address.</p>
<label for="purchase">Paddle transaction or subscription ID</label>
<input id="purchase" autocomplete="off" spellcheck="false" placeholder="txn_… or sub_…" required pattern="\\s*(txn|sub)_[a-z0-9]{26}\\s*" title="Starts with txn_ or sub_, followed by 26 letters and numbers">
<button class="primary">Send email</button>
<p id="resend-status" class="message" role="status"></p>
</form>
</dialog>
<script src="/admin.js"></script>
</body>
</html>`;

export const adminStyle = `
:root{color-scheme:light dark;--canvas:#f8fafc;--surface:#fff;--hover:#e2e8f0;--ink:#0f172a;--muted:#475569;--line:#e2e8f0;--field:#94a3b8;--primary:#4f46e5;--primary-hover:#4338ca;--danger:#b91c1c;--danger-soft:#fee2e2;--success:#166534;--success-soft:#dcfce7;--warning:#854d0e;--warning-soft:#fef9c3;--focus:#4f46e5}
@media (prefers-color-scheme:dark){:root{--canvas:#0b1220;--surface:#111a2e;--hover:#1f2b42;--ink:#e6edf7;--muted:#9fb0c9;--line:#22304a;--field:#5b6f91;--primary-hover:#6159ef;--danger:#f87171;--danger-soft:#3b1214;--success:#4ade80;--success-soft:#0d2818;--warning:#facc15;--warning-soft:#2d2306;--focus:#818cf8}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;font:15px/1.5 "Segoe UI",system-ui,-apple-system,sans-serif;color:var(--ink);background:var(--canvas)}
h1{margin:0;font-size:20px;font-weight:600}
h2{margin:0;font-size:18px;font-weight:600;overflow-wrap:anywhere}
h3{margin:24px 0 8px;font-size:15px;font-weight:600}
p{margin:0 0 12px}
button,input{font:inherit;color:inherit;min-height:40px;border-radius:8px}
button{padding:0 14px;border:1px solid var(--line);background:var(--surface);cursor:pointer;white-space:nowrap}
button:hover{background:var(--hover)}
button:disabled{opacity:.6;cursor:default}
button.primary{border-color:var(--primary);background:var(--primary);color:#fff;font-weight:600}
button.primary:hover{background:var(--primary-hover)}
button.danger{border-color:var(--danger);color:var(--danger)}
input{width:100%;padding:0 12px;border:1px solid var(--field);background:var(--surface)}
label{display:block;margin:0 0 6px;color:var(--muted)}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.card{border:1px solid var(--line);border-radius:12px;background:var(--surface)}
.message{min-height:22px;margin:12px 0;color:var(--muted)}
.message.error{color:var(--danger)}
.signin{min-height:100vh;display:grid;place-items:center;padding:20px}
.signin form{width:100%;max-width:360px;padding:28px}
.signin h1{margin-bottom:20px}
.signin button{width:100%;margin-top:16px}
.signin .message{margin-bottom:0}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:14px 24px;border-bottom:1px solid var(--line);background:var(--surface)}
.actions,.filters{display:flex;flex-wrap:wrap;gap:8px}
#app main{max-width:1160px;margin:0 auto;padding:20px 24px}
.toolbar{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between}
.toolbar input{flex:0 1 320px}
.filters button[aria-pressed=true]{border-color:var(--primary);box-shadow:inset 0 0 0 1px var(--primary);font-weight:600}
.count{margin-left:6px;color:var(--muted);font-variant-numeric:tabular-nums}
.list{overflow:hidden}
table{width:100%;border-collapse:collapse}
th{padding:10px 16px;text-align:left;font-size:13px;font-weight:600;color:var(--muted);border-bottom:1px solid var(--line)}
td{padding:12px 16px;vertical-align:top;border-bottom:1px solid var(--line)}
tbody tr:last-child td{border-bottom:0}
td:last-child{text-align:right}
.sub{display:block;font-size:13px;color:var(--muted);overflow-wrap:anywhere}
.badge{display:inline-block;margin:0 6px 2px 0;padding:1px 10px;border-radius:99px;font-size:13px;font-weight:600;background:var(--hover)}
.badge.good{background:var(--success-soft);color:var(--success)}
.badge.warn{background:var(--warning-soft);color:var(--warning)}
.badge.bad{background:var(--danger-soft);color:var(--danger)}
.empty{margin:0;padding:40px 16px;text-align:center;color:var(--muted)}
.note{margin:12px 0 0;font-size:13px;color:var(--muted)}
dialog{width:min(560px,calc(100vw - 32px));max-height:calc(100vh - 48px);padding:24px;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--ink)}
dialog::backdrop{background:rgb(15 23 42/.5)}
.dialog-head{display:flex;gap:16px;align-items:flex-start;justify-content:space-between;margin-bottom:16px}
#resend button.primary{margin-top:16px}
.choices{display:grid;gap:10px}
.choices button{display:block;padding:12px 16px;text-align:left;white-space:normal}
.choices span{display:block;color:var(--muted)}
.code{display:block;margin:0 0 12px;padding:14px;border:1px dashed var(--field);border-radius:8px;font:600 17px/1.4 Consolas,ui-monospace,monospace;overflow-wrap:anywhere;user-select:all}
ol,ul{margin:0;padding:0;list-style:none}
.events li{padding:8px 0 8px 14px;border-left:3px solid var(--line)}
.events li.good{border-color:var(--success)}
.events li.bad{border-color:var(--danger)}
.plain li{padding:8px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere;white-space:pre-wrap}
.confirm{margin-top:12px;padding:14px;border-radius:8px;background:var(--warning-soft)}
@media (max-width:720px){
header,#app main{padding-left:16px;padding-right:16px}
.toolbar input{flex:1 1 100%}
thead{display:none}
table,tbody,tr,td{display:block}
tr{padding:12px 16px;border-bottom:1px solid var(--line)}
tbody tr:last-child{border-bottom:0}
td{padding:4px 0;border:0}
td:last-child{text-align:left}
td.feedback-empty{display:none}
}
`;
