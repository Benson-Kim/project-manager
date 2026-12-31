const icon = (name: string) =>
  `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const brand = `<span class="brand"><img src="/admin-assets/mark.png" alt="" width="36" height="36"><span>Modulus<span class="pm">PM</span></span></span>`;

const dialogHead = (id: string, title: string) =>
  `<div class="dialog-head"><h2 id="${id}">${title}</h2><button type="button" class="square" aria-label="Close" data-close>${icon("x")}</button></div>`;

const sortHeader = (key: string, text: string) =>
  `<th scope="col" aria-sort="none"><button type="button" data-sort="${key}">${text}${icon("sort")}</button></th>`;

export const adminHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Modulus licences</title>
<link rel="icon" href="/admin-assets/mark.png">
<link rel="preload" href="/admin-assets/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/admin.css">
</head>
<body>
<svg hidden>
<symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></symbol>
<symbol id="i-x" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></symbol>
<symbol id="i-left" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></symbol>
<symbol id="i-right" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></symbol>
<symbol id="i-asc" viewBox="0 0 24 24"><path d="m18 15-6-6-6 6"/></symbol>
<symbol id="i-desc" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>
<symbol id="i-sort" viewBox="0 0 24 24"><path d="m7 15 5 5 5-5M7 9l5-5 5 5"/></symbol>
</svg>
<main id="signin" class="signin">
${brand}
<form id="auth" class="card">
<h1>Licence admin</h1>
<label for="token">Admin password</label>
<input id="token" class="field" type="password" autocomplete="off" required>
<button class="primary">Sign in</button>
<p id="signin-status" class="message" role="alert"></p>
</form>
</main>
<div id="app" hidden>
<header class="bar"><div class="wrap">${brand}<button id="signout" type="button" class="on-dark">Sign out</button></div></header>
<main class="wrap page">
<div class="title">
<div><h1>Licences</h1><p class="soft">Search and open licences. Times are in your own time zone.</p></div>
<div class="actions">
<button id="refresh" type="button">Refresh</button>
<button id="open-resend" type="button">Email codes again</button>
<button id="open-issue" type="button" class="primary">${icon("plus")}New licence code</button>
</div>
</div>
<p id="status" class="message" role="status"></p>
<p id="warnings" class="message error" role="status"></p>
<div class="toolbar">
<div class="search">
${icon("search")}
<input id="search" class="field" type="search" autocomplete="off" spellcheck="false" maxlength="120" placeholder="Search by email, purchase or licence ID" aria-label="Search licences">
<button id="clear-search" type="button" aria-label="Clear search" disabled>${icon("x")}</button>
</div>
<select id="filter-activation" class="field" aria-label="Activation">
<option value="all">All activations</option>
<option value="activated">Activated</option>
<option value="unused">Not activated</option>
<option value="attention">Needs a look</option>
</select>
<select id="filter-kind" class="field" aria-label="Licence type">
<option value="all">All types</option>
<option value="full">Full</option>
<option value="free">Free</option>
<option value="trial">Trial</option>
</select>
<button id="clear-filters" type="button" class="ghost small" hidden>Clear filters</button>
</div>
<div id="table-box" class="table-box">
<table id="table">
<thead><tr>${sortHeader("customer", "Customer")}${sortHeader("kind", "Licence")}${sortHeader("activation", "Activation")}${sortHeader("feedback", "Feedback")}<th scope="col">Actions</th></tr></thead>
<tbody id="rows"></tbody>
</table>
</div>
<div id="pager" class="pager" hidden>
<p id="range" class="soft" aria-live="polite"></p>
<nav aria-label="Pagination">
<button id="previous" type="button" class="page-step" aria-label="Previous page">${icon("left")}</button>
<div id="pages" class="pages"><span id="page-marker" class="page-marker" aria-hidden="true"></span></div>
<button id="next" type="button" class="page-step" aria-label="Next page">${icon("right")}</button>
<select id="page-size" class="field" aria-label="Items per page">
<option value="10">10 per page</option>
<option value="25">25 per page</option>
<option value="50">50 per page</option>
</select>
</nav>
</div>
<p id="capped" class="soft" hidden></p>
</main>
</div>
<dialog id="details" aria-labelledby="details-title">
${dialogHead("details-title", "")}
<div id="details-body" class="dialog-body"></div>
</dialog>
<dialog id="issue" aria-labelledby="issue-title">
${dialogHead("issue-title", "New licence code")}
<div class="dialog-body">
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
</div>
</dialog>
<dialog id="resend-dialog" aria-labelledby="resend-title">
${dialogHead("resend-title", "Email codes again")}
<form id="resend" class="dialog-body">
<p>Sends every code of a purchase to the buyer's email address.</p>
<label for="purchase">Paddle transaction or subscription ID</label>
<input id="purchase" class="field" autocomplete="off" spellcheck="false" placeholder="txn_… or sub_…" required pattern="\\s*(txn|sub)_[a-z0-9]{26}\\s*" title="Starts with txn_ or sub_, followed by 26 letters and numbers">
<button class="primary">Send email</button>
<p id="resend-status" class="message" role="status"></p>
</form>
</dialog>
<script src="/admin.js"></script>
</body>
</html>`;

export const adminStyle = `
@font-face{font-family:Inter;src:url("/admin-assets/inter.woff2") format("woff2");font-weight:100 900;font-display:swap}
:root{color-scheme:light;--navy:#0b1a33;--navy-2:#10264a;--cyan:#16b3d6;--cyan-light:#38c8e6;--cyan-pale:#7fdcef;--action:#1d63c9;--action-soft:#1d63c91a;--surface:#fff;--muted:#faf8f4;--ink:#0b1a33;--soft:#17335fbf;--line:#17335f26;--danger:#b91c1c;--ease:cubic-bezier(.2,0,0,1)}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;font:14px/20px Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--muted);-webkit-font-smoothing:antialiased}
h1,h2,h3,p{margin:0}
h1{font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.025em}
h2{font-size:16px;line-height:24px;font-weight:600;overflow-wrap:anywhere}
h3{margin:20px 0 6px;font-size:14px;font-weight:600}
.soft{color:var(--soft)}
.icon{width:16px;height:16px;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
button{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 16px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);font:600 14px/20px Inter,system-ui,sans-serif;white-space:nowrap;cursor:pointer;transition:background-color 150ms var(--ease),color 150ms var(--ease),transform 150ms var(--ease)}
button:hover{background:var(--muted)}
button:active{transform:scale(.975)}
button:disabled{opacity:.5;cursor:not-allowed}
button.primary{border-color:transparent;background:var(--cyan);color:var(--navy)}
button.primary:hover{background:var(--cyan-light)}
button.danger{border-color:transparent;background:var(--danger);color:#fff}
button.danger:hover{background:#b91c1ce6}
button.ghost{border-color:transparent;background:none;color:var(--action)}
button.ghost:hover{background:var(--action-soft)}
button.small{height:32px;padding:0 12px;border-radius:6px;font-size:13px}
button.square{width:36px;padding:0;border-color:transparent;background:none;color:var(--soft)}
button.square:hover{background:var(--muted);color:var(--ink)}
button.square .icon{width:20px;height:20px}
button.on-dark{border-color:#ffffff40;background:#ffffff0d;color:#fff}
button.on-dark:hover{background:#ffffff1a}
:focus-visible{outline:2px solid var(--action);outline-offset:2px}
.on-dark:focus-visible{outline-color:var(--cyan-pale)}
.field{width:100%;height:36px;padding:0 12px;border:1px solid #17335f33;border-radius:8px;background:var(--surface);color:var(--ink);font:12px/16px Inter,system-ui,sans-serif;transition:border-color 150ms var(--ease),box-shadow 150ms var(--ease)}
.field::placeholder{color:var(--soft)}
.field:focus{border-color:var(--action);outline:none;box-shadow:0 0 0 2px #16b3d666}
label{display:block;margin:0 0 6px;font-weight:500}
.wrap{width:100%;max-width:1152px;margin:0 auto;padding:0 32px}
.brand{display:inline-flex;align-items:center;gap:10px;color:#fff;font-size:18px;line-height:28px;font-weight:700;letter-spacing:-.025em}
.brand .pm{color:var(--cyan-pale)}
.message{color:var(--soft)}
.message:empty{display:none}
.message.error{color:var(--danger)}
.card{border:1px solid #17335f1a;border-radius:16px;background:var(--surface);box-shadow:0 1px 2px #0000000d}
.signin{position:relative;isolation:isolate;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;padding:20px;background:radial-gradient(60% 50% at 80% 0%,#16b3d638,transparent),radial-gradient(50% 40% at 0% 100%,#2a74e040,transparent),var(--navy)}
.signin::before{content:"";position:absolute;inset:0;z-index:-1;opacity:.07;background-image:linear-gradient(to right,#fff 1px,transparent 1px),linear-gradient(to bottom,#fff 1px,transparent 1px);background-size:48px 48px}
.signin .brand{font-size:22px}
.signin form{width:100%;max-width:380px;padding:32px}
.signin h1{margin-bottom:20px}
.signin .field{height:44px;font-size:16px}
.signin button{width:100%;height:44px;margin-top:16px}
.signin .message{margin-top:12px}
.bar{position:sticky;top:0;z-index:20;border-bottom:1px solid #ffffff1a;background:#0b1a33f2;backdrop-filter:blur(8px);box-shadow:0 10px 15px -3px #0b1a3333}
.bar .wrap{display:flex;align-items:center;justify-content:space-between;height:64px}
.page{display:grid;grid-template-columns:minmax(0,1fr);gap:24px;padding-top:32px;padding-bottom:48px}
.title{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px}
.actions{display:flex;flex-wrap:wrap;gap:8px}
.toolbar{display:flex;gap:12px}
.search{position:relative;flex:1}
.search>.icon{position:absolute;left:14px;top:10px;color:var(--soft);pointer-events:none}
.search .field{padding:0 36px 0 40px}
.search .field::-webkit-search-cancel-button{appearance:none}
#clear-search{position:absolute;right:8px;top:7px;width:22px;height:22px;padding:0;border:0;border-radius:4px;background:none;color:var(--soft);transition:all 150ms var(--ease)}
#clear-search:hover{background:var(--muted);color:var(--ink)}
#clear-search:disabled{opacity:0;transform:scale(.75);pointer-events:none}
#clear-search .icon{width:14px;height:14px}
#filter-activation{width:224px}
#filter-kind{width:192px}
#clear-filters{align-self:center}
@supports (appearance:base-select){
select.field,select.field::picker(select){appearance:base-select}
select.field{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer}
select.field::picker-icon{content:"";width:7px;height:7px;margin:-4px 3px 0 0;border:solid var(--soft);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);transition:transform 150ms var(--ease)}
select.field:open::picker-icon{margin-top:3px;transform:rotate(225deg)}
select.field::picker(select){margin:4px 0;padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--surface);box-shadow:0 10px 15px -3px #0000001a,0 4px 6px -4px #0000001a}
select.field option{display:flex;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:8px;font-size:12px;cursor:pointer}
select.field option:is(:hover,:focus){background:var(--muted);outline:none}
select.field option::checkmark{order:1;color:var(--action)}
}
.table-box{border:1px solid var(--line);border-radius:12px;background:var(--surface);overflow:clip}
.table-box.wide{overflow-x:auto}
table{width:100%;border-collapse:separate;border-spacing:0;font-size:12px;line-height:16px;text-align:left}
th{position:sticky;top:64px;z-index:10;padding:8px 16px;background:color-mix(in srgb,var(--muted) 60%,var(--surface));color:var(--soft);font-size:11px;font-weight:500;white-space:nowrap;box-shadow:inset 0 -1px 0 var(--line);transition:box-shadow 150ms var(--ease)}
.wide th{top:0}
.stuck th{box-shadow:inset 0 -1px 0 var(--line),0 4px 6px -4px #0000001f}
th button{height:auto;gap:4px;margin:0 -4px;padding:0 4px;border:0;border-radius:4px;background:none;color:inherit;font:inherit}
th button:hover,th[aria-sort$=ending] button{background:none;color:var(--ink)}
th .icon{width:12px;height:12px}
th[aria-sort=none] .icon{opacity:.4;transition:opacity 150ms var(--ease)}
th[aria-sort=none] button:is(:hover,:focus-visible) .icon{opacity:.8}
td{padding:10px 16px}
tr+tr>td{border-top:1px solid var(--line)}
tr[tabindex]{cursor:pointer}
tr[tabindex]:hover{background:#faf8f499}
tr[tabindex]:focus-visible{outline-offset:-2px}
td.empty{padding:48px 16px;text-align:center;color:var(--soft)}
.main{display:block;font-weight:500;overflow-wrap:anywhere}
.sub{display:block;margin-top:2px;font-size:11px;line-height:16px;color:var(--soft);overflow-wrap:anywhere}
.pills{display:flex;flex-wrap:wrap;gap:4px}
.pill{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:99px;background:#f3efe7;color:var(--soft);font-size:11px;line-height:16px;font-weight:500;white-space:nowrap}
.pill::before{content:"";width:6px;height:6px;border-radius:99px;background:currentColor}
.pill.good{background:#d9f6fc;color:#0b6175}
.pill.warn{background:#d9962b26;color:#835308}
.pill.bad{background:#b91c1c1a;color:var(--danger)}
.pager{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:-8px}
.pager strong{color:var(--ink);font-weight:500}
.pager nav,.pages{display:flex;align-items:center;gap:6px}
.pages{position:relative}
.page-step{width:32px;height:32px;padding:0;border-radius:6px;background:none;color:var(--soft)}
.page-step:disabled{opacity:.4}
.pages button{position:relative;min-width:32px;height:32px;padding:0 6px;border-radius:6px;background:none;font-weight:500;font-variant-numeric:tabular-nums}
.pages button:hover{background:var(--muted)}
.pages button[aria-current]{border-color:transparent;background:none;color:var(--action)}
.pages .gap{padding:0 4px;color:var(--soft)}
.page-marker{position:absolute;inset:0 auto 0 0;border:1px solid var(--action);border-radius:6px;background:var(--action-soft);pointer-events:none;transition:transform 190ms var(--ease),width 190ms var(--ease)}
#page-size{width:auto;height:32px;margin-left:8px;padding:0 8px;border-radius:6px;font-size:14px}
.digits{position:relative;display:inline-flex;height:1lh;overflow:hidden;vertical-align:bottom;color:var(--ink);font-weight:500;font-variant-numeric:tabular-nums}
.digit{display:inline-block;height:1lh;overflow:hidden}
.digit>span{display:flex;flex-direction:column;transition:transform 380ms var(--ease)}
.digit>span>span{height:1lh}
.spoken{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
dialog{width:min(512px,calc(100vw - 32px));max-height:90vh;padding:0;border:0;border-radius:12px;background:var(--surface);color:var(--ink);box-shadow:0 20px 25px -5px #0000001a,0 8px 10px -6px #0000001a}
dialog[open]{animation:dialog-in 200ms var(--ease)}
dialog::backdrop{background:#0b1a3366;animation:fade-in 260ms ease-out}
.dialog-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 24px;border-bottom:1px solid var(--line)}
.dialog-body{padding:20px 24px}
.dialog-body p{margin-bottom:12px}
.dialog-body .message{margin:12px 0 0}
.dialog-body h3:first-child{margin-top:0}
#resend button.primary{margin-top:16px}
.choices{display:grid;gap:8px}
.choices button{display:block;height:auto;padding:12px 16px;text-align:left}
.choices button:hover{border-color:var(--action)}
.choices span{display:block;color:var(--soft);font-weight:400}
.code{display:block;margin:0 0 12px;padding:14px;border:1px dashed #17335f66;border-radius:8px;background:var(--muted);font:600 16px/24px Consolas,ui-monospace,monospace;overflow-wrap:anywhere;user-select:all}
ol,ul{margin:0;padding:0;list-style:none}
.events li{padding:6px 0 6px 14px;border-left:2px solid var(--line)}
.events li.good{border-color:var(--cyan)}
.events li.bad{border-color:var(--danger)}
.plain li{padding:8px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere;white-space:pre-wrap}
.confirm{width:100%;padding:14px;border:1px solid #d9962b66;border-radius:8px;background:#d9962b1a}
.row-in{transform-origin:top center;animation:row-in 360ms cubic-bezier(.34,1.56,.64,1) var(--row-delay,0ms) backwards}
@keyframes row-in{from{opacity:0;transform:translateY(-6px) scaleY(.92)}}
@keyframes dialog-in{from{opacity:0;transform:translateY(8px) scale(.96)}}
@keyframes fade-in{from{opacity:0}}
@media (max-width:767px){
.wrap{padding-left:20px;padding-right:20px}
.toolbar{flex-direction:column}
table{min-width:700px}
#filter-activation,#filter-kind{width:100%}
#clear-filters{align-self:flex-start}
}
@media (max-width:639px){.pager{flex-direction:column}.pager nav{flex-wrap:wrap;justify-content:center}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after,::backdrop{animation-duration:.01ms!important;transition-duration:.01ms!important}}
`;
