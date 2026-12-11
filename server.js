// Servidor da Bomba Tática 3D (modo bomba online) — Node.js + ws
// Uso: npm install ws && node server.js
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000;
const HTML = path.join(__dirname, 'bomba-tatica-soldados3d.html');

const lanIPs = () => {
  const r = [];
  for (const n of Object.values(require('os').networkInterfaces())) for (const i of n)
    if (i.family === 'IPv4' && !i.internal) r.push(i.address);
  return r;
};


// Ajustes para celular, injetados ao servir o HTML (tela cheia, paisagem, tela sempre ligada, ícone)
const MOBILE_HEAD = `
<link rel="manifest" href="/manifest.json">
<link rel="apple-touch-icon" href="/icon.png">
<meta name="theme-color" content="#111111">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Bomba Tática">
<style>html,body{overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}</style>
<script>
(function(){
  if(!(('ontouchstart' in window)||navigator.maxTouchPoints>0))return;
  var wl=null;
  function go(){
    var de=document.documentElement,rf=de.requestFullscreen||de.webkitRequestFullscreen;
    try{ if(rf&&!document.fullscreenElement&&!document.webkitFullscreenElement){ var pr=rf.call(de,{navigationUI:'hide'});
      var lock=function(){ try{ screen.orientation&&screen.orientation.lock&&screen.orientation.lock('landscape').catch(function(){}); }catch(e){} };
      if(pr&&pr.then)pr.then(lock).catch(function(){}); else lock(); } }catch(e){}
    try{ if(navigator.wakeLock&&!wl) navigator.wakeLock.request('screen').then(function(l){wl=l;l.addEventListener('release',function(){wl=null;});}).catch(function(){}); }catch(e){}
  }
  document.addEventListener('touchend',go,{passive:true});
  document.addEventListener('click',go);
  document.addEventListener('visibilitychange',function(){ if(document.visibilityState==='visible') go(); });
  document.addEventListener('contextmenu',function(e){e.preventDefault();});
})();
</script>`;

const MANIFEST = JSON.stringify({
  name: 'Bomba Tática 3D', short_name: 'Bomba Tática', start_url: '/?online=1',
  display: 'fullscreen', orientation: 'landscape', background_color: '#111111', theme_color: '#111111',
  icons: [{ src: '/icon.png', sizes: '192x192', type: 'image/png' }]
});

// Lê o HTML uma vez: guarda em memória e extrai os dados do mapa (bombsites e spawns) para o servidor validar plantar/desarmar
let MAPJ = null, HTML_BUF = null;
try {
  const raw = fs.readFileSync(HTML, 'utf8');
  const i = raw.indexOf('const MAPJ='), j = raw.indexOf('\n', i);
  if (i >= 0) MAPJ = JSON.parse(raw.slice(i + 11, j).trim().replace(/;$/, ''));
  HTML_BUF = Buffer.from(raw.replace('</head>', MOBILE_HEAD + '</head>'), 'utf8');
} catch (e) { console.log('AVISO: não consegui ler o HTML/mapa:', e.message); }
const NSP = { T: MAPJ ? MAPJ.T.length : 0, CT: MAPJ ? MAPJ.CT.length : 0 };

// Página de convite: botão "Jogar" + QR code para celulares/outros PCs
const convitePage = () => {
  const urls = lanIPs().map(ip => 'http://' + ip + ':' + PORT + '/');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Bomba Tática 3D</title>
<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;text-align:center;padding:24px}
a.btn{display:inline-block;background:#2e9e4f;color:#fff;font-size:22px;padding:14px 32px;border-radius:10px;text-decoration:none;margin:16px}
.box{background:#1d1d1d;border-radius:12px;padding:16px;margin:16px auto;max-width:420px}
.qr{background:#fff;display:inline-block;padding:10px;border-radius:8px;margin:8px}code{font-size:18px;color:#9f9;word-break:break-all}</style></head><body>
<h1>Bomba Tática 3D</h1>
<a class="btn" href="/?online=1">▶ Jogar neste aparelho</a>
<p id="dica" style="display:none;color:#aaa;max-width:420px;margin:0 auto">Dica: no menu do navegador toque em <b>Adicionar à tela inicial</b> para abrir o jogo em tela cheia, como um app.</p>
<h3>Convide outros (mesma rede Wi-Fi)</h3>
<div id="lista"></div>
<p style="color:#888">Mantenha a janela do servidor aberta.</p>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
<script>
var urls=${JSON.stringify(urls)};var el=document.getElementById('lista');
if(('ontouchstart' in window)||navigator.maxTouchPoints>0){document.getElementById('dica').style.display='block';}
if(!urls.length)el.textContent='Nenhuma rede encontrada. Conecte-se ao Wi-Fi.';
urls.forEach(function(u){var full=u+'?online=1';var b=document.createElement('div');b.className='box';
b.innerHTML='<div class="qr"></div><div>Ou digite:</div><code>'+full+'</code>';el.appendChild(b);
try{new QRCode(b.querySelector('.qr'),{text:full,width:180,height:180});}catch(e){b.querySelector('.qr').remove();}});
</script></body></html>`;
};

const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/convidar') {
    r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return r.end(convitePage());
  }
  // Acessar só o IP já entra no modo online (não precisa digitar ?online=1)
  if (u.pathname === '/' && !u.searchParams.has('online')) {
    r.writeHead(302, { Location: '/?online=1' }); return r.end();
  }
  if (u.pathname === '/manifest.json') {
    r.writeHead(200, { 'Content-Type': 'application/manifest+json' }); return r.end(MANIFEST);
  }
  if (u.pathname === '/icon.png') {
    return fs.readFile(path.join(__dirname, 'icon.png'), (e, d) => {
      if (e) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': 'image/png' }); r.end(d);
    });
  }
  // Arquivos do mapa (ficam na raiz do repositório)
  const MAPA = { '/mapa.json': 'application/json', '/mapa.bin': 'application/octet-stream', '/tex.bin': 'application/octet-stream', '/radar.png': 'image/png' };
  if (MAPA[u.pathname]) {
    return fs.readFile(path.join(__dirname, u.pathname.slice(1)), (e, d) => {
      if (e) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': MAPA[u.pathname], 'Cache-Control': 'no-cache' }); r.end(d);
    });
  }
  if (!HTML_BUF) { r.writeHead(500); return r.end('HTML nao encontrado'); }
  r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  r.end(HTML_BUF);
});
const wss = new WebSocketServer({ server: srv });

// ===== Modo bomba online: o SERVIDOR manda nas rodadas, no relógio, na bomba e no placar =====
const WP = [{ n: 'Faca', dmg: 45, rate: 0.55, rng: 2.6 }, { n: 'Colt 1911', dmg: 32, rate: 0.22, rng: 120 },
            { n: 'Rifle', dmg: 30, rate: 0.1, rng: 150 }, { n: 'Sniper', dmg: 110, rate: 1.3, rng: 250 },
            // armas novas (mesma ordem da tabela W do jogo); pel = projéteis por tiro (escopetas)
            { n: 'Colt 1911', dmg: 32, rate: 0.22, rng: 120 }, { n: 'Colt SAA', dmg: 65, rate: 0.75, rng: 130 },
            { n: 'MP5', dmg: 22, rate: 0.075, rng: 100 }, { n: 'M4A1', dmg: 29, rate: 0.09, rng: 150 },
            { n: 'AK-47', dmg: 36, rate: 0.1, rng: 150 }, { n: 'SCAR-H', dmg: 40, rate: 0.11, rng: 170 },
            { n: 'M249 SAW', dmg: 28, rate: 0.075, rng: 140 }, { n: 'Mossberg 500', dmg: 15, rate: 0.9, rng: 45, pel: 8 },
            { n: 'Remington 870', dmg: 18, rate: 0.85, rng: 50, pel: 8 }, { n: 'Sniper Bolt', dmg: 115, rate: 1.45, rng: 280 },
            { n: 'Dragunov SVD', dmg: 72, rate: 0.38, rng: 230 }];
const MUL = { head: 4, body: 1, legs: 0.75 };
const BUY_S = 15, LIVE_S = 115, END_S = 6, OVER_S = 8, BOMB_S = 40, PLANT_S = 3, WIN_R = 13, MAX_R = 24, BOOM_R = 40;
const players = new Map(); let nextId = 1;

// índice da arma (tabela W do cliente) que o jogador ou bot está segurando; vai no snapshot para todos verem
const wIdx = p => {
  if (!p.bot) return p.w | 0;
  const B = p.B; if (!B) return 1;
  if (p.X && p.X.w === 0) return 0;
  if (p.X && p.X.w === 1) return B.sc || 1;
  return B.pw || B.sc || 1;
};
const send = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
const all = o => players.forEach(p => send(p.ws, o));

// G.ph: lobby (sala de espera) | wait (menos de 2 jogadores) | buy (compra) | live (rodada) | end (fim da rodada)
const G = { ph: 'lobby', t: 0, n: 1, s: { T: 0, CT: 0 }, over: false, b: { s: 'idle', x: 0, y: 0, z: 0, t: BOMB_S, site: '' }, bc: { T: 0, CT: 0 }, bd: 1 };   // bc = quantos bots em cada time (o dono escolhe no lobby)
const list = tm => [...players.values()].filter(p => p.team === tm);
const alive = tm => list(tm).filter(p => p.hp > 0).length;
const r1 = n => Math.round(n * 10) / 10;
const gstate = () => ({ ph: G.ph, t: r1(Math.max(0, G.t)), n: G.n, s: G.s,
  b: { s: G.b.s, t: r1(Math.max(0, G.b.t)), site: G.b.site, x: G.b.x, y: G.b.y, z: G.b.z } });
const siteAt = p => MAPJ && MAPJ.sites.find(s => p.x > s.x0 - 0.3 && p.x < s.x1 + 0.3 && p.z > s.z0 - 0.3 && p.z < s.z1 + 0.3);
const shuffled = tm => { const a = [...Array(NSP[tm] || 0).keys()];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

function damage(p, v, dm, wname, hs) {                  // aplica dano (com colete) e trata a morte
  const a = Math.min(v.arm, dm * 0.5); v.arm -= a; v.hp = Math.max(0, v.hp - (dm - a));
  if (v.hp <= 0) {
    v.d++; p.k++; v.use = false; v.prog = 0; xKill(v);
    if (p.bot && p.B && v !== p) p.B.mon = Math.min(16000, p.B.mon + 300);
    all({ t: 'kill', by: p.id, vic: v.id, w: wname, hs: !!hs });
    checkElim();
  }
}
function startRound(o) {
  o = o || {}; syncBots();
  G.b = { s: 'idle', x: 0, y: 0, z: 0, t: BOMB_S, site: '' };
  const wait = players.size < 2;
  G.ph = wait ? 'wait' : 'buy'; G.t = wait ? 0 : BUY_S;
  const full = !!o.full || (!wait && G.n === 1 && !G.s.T && !G.s.CT);
  const sp = { T: shuffled('T'), CT: shuffled('CT') }, ix = { T: 0, CT: 0 };
  players.forEach(p => {
    if (full || (p.hp <= 0 && !wait)) p.arm = 0;         // quem morreu perde o colete
    if (full) { p.k = 0; p.d = 0; if (p.bot) p.B = null; }
    p.hp = 100; p.use = false; p.prog = 0; p.guard = false; p.defuse = false;
    const a = sp[p.team];
    if (p.bot) { botRound(p, a.length ? a[ix[p.team]++ % a.length] : -1); return; }
    send(p.ws, { t: 'round', team: p.team, sp: a.length ? a[ix[p.team]++ % a.length] : -1,
                 ph: G.ph, full, swap: !!o.swap, g: gstate() });
  });
  if (full) { BLS.T = 0; BLS.CT = 0; }
  botBuyAll();
  XPLANNED = false; if (xOn() && !wait) xPlan();
}
function roundEnd(w, why) {
  if (G.ph !== 'live') return;
  botRoundEnd(w);
  xLearn(w);
  G.ph = 'end'; G.t = END_S; G.s[w]++;
  G.over = G.s[w] >= WIN_R || G.n >= MAX_R;
  if (G.over) G.t = OVER_S;
  players.forEach(p => { p.use = false; p.prog = 0; });
  all({ t: 'end', w, why, s: G.s, over: G.over });
}
// ===== Lobby: lista de jogadores, nome, time, pronto; o dono da sala (quem entrou primeiro) inicia =====
const hostId = () => { for (const p of players.values()) if (!p.bot) return p.id; return 0; };
const canStart = () => { const h = hostId(), ps = humans();
  return ps.length >= 1 && ps.every(p => p.id === h || p.rd) && list('T').length >= 1 && list('CT').length >= 1; };
const MAXT = 5;                                           // até 5 por time (5v5)
function entraNoTime(p, tm) {                             // jogador entrou num time: se tiver bot lá, ele substitui um bot
  p.team = tm;
  if (G.bc[tm] > 0) G.bc[tm]--;
  if (G.ph === 'lobby') syncBots();                       // no lobby troca na hora; na partida, na próxima rodada
}
function lobbyMsg() {
  all({ t: 'lobby', host: hostId(), ok: canStart(), bc: G.bc, bd: G.bd, nav: !!NAV, max: MAXT,
        p: [...players.values()].map(p => ({ id: p.id, n: p.name, tm: p.team, rd: !!(p.rd || p.bot), bot: !!p.bot })) });
}
function toLobby() {
  G.ph = 'lobby'; G.t = 0; G.n = 1; G.s = { T: 0, CT: 0 }; G.over = false;
  G.b = { s: 'idle', x: 0, y: 0, z: 0, t: BOMB_S, site: '' };
  syncBots();                                            // os bots continuam no lobby
  players.forEach(p => { p.rd = !!p.bot; p.hp = 100; p.use = false; p.prog = 0; p.arm = 0; });
  XPLANNED = false;
  all({ t: 'tolobby', g: gstate() }); lobbyMsg();
}
function afterEnd() {
  if (G.over) { toLobby(); return; }                     // fim da partida: todo mundo volta ao lobby
  let full = false, swap = false;
  if (G.over) { G.s = { T: 0, CT: 0 }; G.n = 1; G.over = false; full = true; }
  else {
    G.n++;
    if (G.n === 13) { swap = true; players.forEach(p => { p.team = p.team === 'T' ? 'CT' : 'T'; }); G.s = { T: G.s.CT, CT: G.s.T }; G.bc = { T: G.bc.CT, CT: G.bc.T }; }
  }
  startRound({ full, swap });
}
function plantBomb(p) {
  const s = siteAt(p); if (!s) return;
  G.b = { s: 'planted', x: p.x, y: p.y, z: p.z, t: BOMB_S, site: s.n }; xPlant(s.n);
  p.use = false; p.prog = 0;
  all({ t: 'plant', by: p.id, site: s.n, x: p.x, y: p.y, z: p.z, bt: BOMB_S });
}
function defuseBomb(p) {
  G.b.s = 'defused'; p.use = false; p.prog = 0;
  all({ t: 'defuse', by: p.id });
  roundEnd('CT', 'defuse');
}
function explode() {
  G.b.s = 'exploded';
  players.forEach(v => {
    if (v.hp <= 0) return;
    const d = Math.hypot(v.x - G.b.x, v.z - G.b.z); if (d >= BOOM_R) return;
    const dm = Math.round(400 * (1 - d / BOOM_R)), a = Math.min(v.arm, dm * 0.5);
    v.arm -= a; v.hp = Math.max(0, v.hp - (dm - a));
    if (v.hp <= 0) { v.d++; all({ t: 'kill', by: 0, vic: v.id, w: 'Bomba', hs: false }); }
  });
  all({ t: 'boom' });
  roundEnd('T', 'bomb');
}
function useTick(p, dt) {                                 // segurar E para plantar/desarmar (progresso contado aqui)
  if (G.ph !== 'live' || !p.use || p.hp <= 0) { p.prog = 0; return; }
  if (p.team === 'T' && G.b.s === 'idle') {
    if (!siteAt(p)) { p.prog = 0; return; }
    p.prog += dt; if (p.prog >= PLANT_S - 0.3) plantBomb(p);
  } else if (p.team === 'CT' && G.b.s === 'planted') {
    if (Math.hypot(p.x - G.b.x, p.z - G.b.z) > 3.6) { p.prog = 0; return; }
    p.prog += dt; if (p.prog >= (p.kit ? 5 : 10) - 0.3) defuseBomb(p);
  } else p.prog = 0;
}
function checkElim() {
  if (G.ph !== 'live') return;
  if (alive('CT') === 0) roundEnd('T', 'elim');
  else if (alive('T') === 0 && G.b.s !== 'planted') roundEnd('CT', 'elim');
}
// ===== Bots no online (o servidor controla): completam os times =====
let NAV = null, HULL = null;
try {                                                     // grafo de navegação (MAPNAV no HTML) e colisão (mapa.bin)
  const raw = fs.readFileSync(HTML, 'utf8'), i = raw.indexOf("const MAPNAV='");
  const ie = raw.indexOf('MAPJ.ents=');            // caixas/grades (func_wall) também bloqueiam a visão
  MAPJ.ents = ie >= 0 ? JSON.parse(raw.slice(ie + 10, raw.indexOf(';', ie))) : [];
  const b = Buffer.from(raw.slice(i + 14, raw.indexOf("'", i + 14)), 'base64'), K = b.length / 20, NX = 150, NZ = 156;
  NAV = { K, X0: -75, Z0: -78, NX, NZ, ix: new Uint8Array(K), iz: new Uint8Array(K), y: new Float32Array(K), e: new Uint16Array(K * 8), col: new Array(NX * NZ) };
  for (let n = 0; n < K; n++) { const o = n * 20; NAV.ix[n] = b[o]; NAV.iz[n] = b[o + 1]; NAV.y[n] = b.readInt16LE(o + 2) / 100;
    for (let k = 0; k < 8; k++) NAV.e[n * 8 + k] = b.readUInt16LE(o + 4 + k * 2);
    const c = NAV.iz[n] * NX + NAV.ix[n]; (NAV.col[c] = NAV.col[c] || []).push(n); }
  const mb = fs.readFileSync(path.join(__dirname, 'mapa.bin')), ab = mb.buffer.slice(mb.byteOffset, mb.byteOffset + mb.length);
  HULL = { PL: new Float32Array(ab, MAPJ.planes[0], MAPJ.planes[1] * 4), NO: new Int32Array(ab, MAPJ.nodes[0], MAPJ.nodes[1] * 3) };
} catch (e) { console.log('AVISO: bots online desligados:', e.message); NAV = null; }
function hull0(c, x, y, z) { const P = HULL.PL, N = HULL.NO; while (c >= 0) { const p = N[c * 3] * 4; c = (P[p] * x + P[p + 1] * y + P[p + 2] * z - P[p + 3] >= 0) ? N[c * 3 + 1] : N[c * 3 + 2]; } return c; }
function solidPt(x, y, z) { const J = MAPJ, qx = (x + J.CX) / J.k, qy = -(z + J.CZ) / J.k, qz = y / J.k + J.Z0, c = hull0(J.nodes[2], qx, qy, qz);
  if (c === -2 || c === -6) return true;
  for (const e of J.ents) if (qx > e[3] && qx < e[6] && qy > e[4] && qy < e[7] && qz > e[5] && qz < e[8] && hull0(e[0], qx, qy, qz) === -2) return true;
  return false; }
function los(a, b) { const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), n = Math.ceil(d / 0.4);
  for (let i = 1; i < n; i++) { const t = i / n; if (solidPt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t)) return false; } return true; }
const navCol = (cx, cz) => (cx < 0 || cz < 0 || cx >= NAV.NX || cz >= NAV.NZ) ? null : NAV.col[cz * NAV.NX + cx];
function navAt(x, z, yy) { const N = NAV, cx = Math.floor(x - N.X0), cz = Math.floor(z - N.Z0); let b = -1, bd = 1e9;
  for (let r = 0; r < 5 && b < 0; r++) for (let a = -r; a <= r; a++) for (let c = -r; c <= r; c++) {
    if (Math.max(Math.abs(a), Math.abs(c)) !== r) continue; const l = navCol(cx + a, cz + c); if (!l) continue;
    for (const i of l) { const d = Math.abs(N.y[i] - yy) + (N.y[i] > yy + 0.7 ? 5 : 0) + r; if (d < bd) { bd = d; b = i; } } }
  return b; }
const navPt = i => ({ x: NAV.X0 + NAV.ix[i] + 0.5, z: NAV.Z0 + NAV.iz[i] + 0.5, y: NAV.y[i] });
function navPath(a, t0) { const N = NAV, s = navAt(a.x, a.z, a.y), t = navAt(t0.x, t0.z, t0.y); if (s < 0 || t < 0) return [];
  const g = new Float32Array(N.K).fill(1e9), fr = new Int32Array(N.K).fill(-1), cl = new Uint8Array(N.K), H = [], hx = N.ix[t], hz = N.iz[t];
  const h = i => Math.hypot(N.ix[i] - hx, N.iz[i] - hz);
  const push = (f, i) => { H.push([f, i]); let k = H.length - 1; while (k > 0) { const q = (k - 1) >> 1; if (H[q][0] <= H[k][0]) break; [H[q], H[k]] = [H[k], H[q]]; k = q; } };
  const pop = () => { const top = H[0], l = H.pop(); if (H.length) { H[0] = l; let k = 0; for (;;) { const a = 2 * k + 1, b = a + 1; let m = k;
    if (a < H.length && H[a][0] < H[m][0]) m = a; if (b < H.length && H[b][0] < H[m][0]) m = b; if (m === k) break; [H[m], H[k]] = [H[k], H[m]]; k = m; } } return top[1]; };
  g[s] = 0; push(h(s), s);
  while (H.length) { const c = pop(); if (cl[c]) continue; cl[c] = 1; if (c === t) break;
    for (let k = 0; k < 8; k++) { const n = N.e[c * 8 + k]; if (n === 65535 || cl[n]) continue;
      const ng = g[c] + (k < 4 ? 1 : 1.414) + Math.max(0, N.y[n] - N.y[c]); if (ng < g[n]) { g[n] = ng; fr[n] = c; push(ng + h(n), n); } } }
  if (s !== t && fr[t] < 0) return []; const out = []; let c = t; while (c !== s && c >= 0) { out.push(navPt(c)); c = fr[c]; } return out.reverse(); }
function navRand(cx, cz, r) { for (let k = 0; k < 40; k++) { const l = navCol(Math.floor(cx + (Math.random() * 2 - 1) * r - NAV.X0), Math.floor(cz + (Math.random() * 2 - 1) * r - NAV.Z0));
  if (l) return navPt(l[Math.random() * l.length | 0]); } const i = navAt(cx, cz, 99); return i < 0 ? { x: cx, y: 0, z: cz } : navPt(i); }
const siteC = s => ({ x: (s.x0 + s.x1) / 2, z: (s.z0 + s.z1) / 2 });

const BOT_NOMES = ['Carlos', 'Bia', 'Duda', 'Léo', 'Rafa', 'Nina', 'Téo', 'Gabi', 'Juca', 'Lia', 'Caio', 'Mari'];
const BOT_DIF = [{ acc: 0.3, react: 0.9, hs: 0.08 }, { acc: 0.45, react: 0.6, hs: 0.14 }, { acc: 0.62, react: 0.38, hs: 0.22 }];
const humans = () => [...players.values()].filter(p => !p.bot);
function syncBots() {                                     // deixa cada time com G.bc bots
  for (const tm of ['T', 'CT']) {
    const want = NAV ? G.bc[tm] : 0;
    let bs = list(tm).filter(p => p.bot);
    while (bs.length > want) { const b = bs.pop(); players.delete(b.id); }
    while (bs.length < want) {
      const used = new Set([...players.values()].map(p => p.name)), nm = BOT_NOMES.find(n => !used.has('BOT ' + n)) || ('' + nextId);
      const b = { ws: null, bot: true, id: nextId++, team: tm, name: 'BOT ' + nm, x: 0, y: 0, z: 0, yaw: 0, hp: 100, arm: 0, k: 0, d: 0,
                  lastShot: 0, use: false, kit: false, prog: 0, rd: true };
      players.set(b.id, b); bs.push(b);
    }
  }
}
function botRound(b, sp) {                                // início de rodada: posição e plano
  const L = MAPJ[b.team], s = L[(sp >= 0 ? sp : Math.random() * L.length | 0) % L.length];
  b.x = s[0]; b.y = s[1]; b.z = s[2]; b.yaw = s[3]; b.arm = 100; b.kit = b.team === 'CT' && Math.random() < 0.5;
  b.site = MAPJ.sites[Math.random() * MAPJ.sites.length | 0]; const c = siteC(b.site);
  b.goal = navRand(c.x, c.z, b.team === 'T' ? 2 : 5); b.path = null; b.rp = 0; b.tgt = null; b.th = Math.random() * 0.2; b.fire = 0; b.react = 0;
  b.wait = b.team === 'CT' ? 0 : Math.random() * 4;       // os T saem em tempos diferentes
}
// ===== IA "EXTREMO" (online, dificuldade 3) =====
// Armas por distância, pulo/deslize para desviar, formações (espalhar, flanco, emboscada), comunicação de time
// e aprendizado persistente (ai-memory.json): estratégias que vencem, onde os humanos jogam, onde os bots morrem.
const XC = { acc: 0.6, react: 0.15, hs: 0.25, walk: 4.4, run: 6.2, jump: 6.8, slideSp: 9.5, slideT: 0.7,
  W: [{ n: 'Faca', rate: 0.55, dmg: 45, mag: 99, ac: 1, sw: 0.3, rl: 0 }, { n: 'Colt 1911', rate: 0.22, dmg: 28, mag: 7, ac: 0.92, sw: 0.3, rl: 1.6 },
      { n: 'Rifle', rate: 0.1, dmg: 26, mag: 30, ac: 1, sw: 0.45, rl: 2.2 }, { n: 'Sniper', rate: 1.25, dmg: 105, mag: 5, ac: 1.2, sw: 0.7, rl: 2.6 }] };
// ===== Compras dos bots =====
// Cada bot tem dinheiro próprio (800 no início da partida, +300 por abate, prêmio no fim da rodada). A cada rodada ele
// escolhe o que comprar por CUSTO-BENEFÍCIO: arma principal (varia entre bots e entre rodadas), pistola melhor,
// kit de desarme (CT) e granadas (fumaça, flash, explosiva) que o time ainda precisa. Quem morre perde o equipamento.
const BW={
 1:{n:'Colt 1911',k:'s',c:'pistol',p:0,dmg:28,rate:0.22,mag:7,rl:1.6,ac:0.92,sw:0.3,lo:0,hi:35,fo:60,val:3.0},
 5:{n:'Colt SAA',k:'s',c:'pistol',p:700,dmg:57,rate:0.75,mag:6,rl:2.6,ac:0.95,sw:0.35,lo:0,hi:45,fo:80,val:4.0},
 6:{n:'MP5',k:'p',c:'smg',p:1500,dmg:19,rate:0.075,mag:30,rl:2.0,ac:0.92,sw:0.35,lo:0,hi:32,fo:70,val:4.3},
 11:{n:'Mossberg 500',k:'p',c:'sg',p:1200,dmg:13,pel:8,rate:0.9,mag:8,rl:3.0,ac:0.9,sw:0.5,lo:0,hi:14,fo:30,val:4.0},
 12:{n:'Remington 870',k:'p',c:'sg',p:1700,dmg:16,pel:8,rate:0.85,mag:6,rl:2.8,ac:0.9,sw:0.5,lo:0,hi:17,fo:34,val:4.4},
 8:{n:'AK-47',k:'p',c:'rifle',p:2500,dmg:32,rate:0.1,mag:30,rl:2.4,ac:1.0,sw:0.45,lo:6,hi:70,fo:115,val:6.8},
 2:{n:'Rifle',k:'p',c:'rifle',p:2700,dmg:26,rate:0.1,mag:30,rl:2.2,ac:1.0,sw:0.45,lo:6,hi:70,fo:115,val:6.0},
 7:{n:'M4A1',k:'p',c:'rifle',p:3100,dmg:26,rate:0.09,mag:30,rl:2.3,ac:1.03,sw:0.45,lo:6,hi:75,fo:120,val:7.0},
 9:{n:'SCAR-H',k:'p',c:'rifle',p:4200,dmg:35,rate:0.11,mag:20,rl:2.6,ac:1.03,sw:0.5,lo:8,hi:85,fo:135,val:7.4},
 10:{n:'M249 SAW',k:'p',c:'lmg',p:5200,dmg:25,rate:0.075,mag:100,rl:5.0,ac:0.93,sw:0.7,lo:4,hi:60,fo:100,val:6.2},
 14:{n:'Dragunov SVD',k:'n',c:'dmr',p:4300,dmg:66,rate:0.38,mag:10,rl:3.4,ac:1.1,sw:0.6,lo:16,hi:140,fo:420,val:6.8},
 13:{n:'Sniper Bolt',k:'n',c:'snipe',p:3500,dmg:109,rate:1.45,mag:5,rl:3.2,ac:1.2,sw:0.7,lo:14,hi:200,fo:420,val:7.0},
 3:{n:'Sniper',k:'n',c:'snipe',p:4750,dmg:105,rate:1.25,mag:5,rl:2.6,ac:1.2,sw:0.7,lo:14,hi:200,fo:420,val:7.2}};
const BG={s:{p:300,max:1},f:{p:200,max:2},h:{p:300,max:1}};
const BSTY={balanced:{},rifler:{rifle:1.35,smg:0.8,sg:0.6,lmg:0.9,dmr:0.9,snipe:0.5},rusher:{smg:1.6,sg:1.5,rifle:0.95,lmg:0.7,dmr:0.5,snipe:0.2},
 sniper:{snipe:1.8,dmr:1.5,rifle:0.9,smg:0.6,sg:0.4,lmg:0.6},support:{lmg:1.7,rifle:1.0,smg:1.0,sg:0.9,dmr:0.8,snipe:0.6}};
const BE={ls:{T:0,CT:0}};
function bbNew(){const r=Math.random();return {mon:800,pw:0,sc:1,gs:{s:0,f:0,h:0},kit:false,hist:[],sty:r<0.3?'balanced':r<0.6?'rifler':r<0.75?'rusher':r<0.85?'sniper':'support'};}
function bbFit(w,d){if(d<w.lo)return 0.55+0.45*d/Math.max(1,w.lo);if(d<=w.hi)return 1;return Math.max(0.1,1-(d-w.hi)/w.hi);}
function bbPick(B,dist){const s=BW[B.sc]||BW[1],p=B.pw?BW[B.pw]:null;if(!p)return s;if(p.k==='n'&&dist<9)return s;return(bbFit(p,dist)<0.3&&bbFit(s,dist)>0.6)?s:p;}
function bbDmg(w,dist){return w.dmg*(w.pel?Math.max(1,Math.round(w.pel*Math.max(0,1-dist/(w.hi*1.25)))):1)/26;}
// compra de um bot; mates = Bs dos colegas que já compraram nesta rodada; ls = derrotas seguidas do time; util = bot usa granadas
function bbBuy(B,tm,mates,ls,util){
 const st=BSTY[B.sty]||{},cur=B.pw?BW[B.pw]:null;
 // 1) arma principal: só se não tem (morreu) ou se tem uma fraca e está rico
 if(!cur||(cur.val<5&&B.mon>=4800&&Math.random()<0.5)){
  const cnt={},sn=mates.filter(function(o){return o.pw&&BW[o.pw].k==='n';}).length;
  mates.forEach(function(o){if(o.pw)cnt[o.pw]=(cnt[o.pw]||0)+1;});
  const save=B.mon<2000&&Math.random()<(ls>=2?0.15:0.6);          // economiza em vez de comprar arma fraca
  let best=0,bs=0;
  if(!save)Object.keys(BW).forEach(function(k){const i=+k,w=BW[i];if(w.k==='s'||w.p>B.mon)return;
   const eff=w.p*Math.min(1,3500/Math.max(B.mon,1500));              // rico: o preço pesa menos
   let s=(w.val-3)/(eff/1000+0.8)*(st[w.c]||1)/(1+0.6*(cnt[i]||0));  // ganho sobre a pistola / custo; evita time todo igual
   s/=1+0.4*B.hist.filter(function(x){return x===i;}).length;          // evita repetir a própria arma
   if(w.k==='n'&&sn>=1)s*=0.06;                                       // no máximo 1 atirador de elite por time
   s*=0.85+Math.random()*0.3;if(s>bs){bs=s;best=i;}});
  if(best){B.mon-=BW[best].p;B.pw=best;}}
 // 2) kit de desarme (CT)
 if(tm==='CT'&&!B.kit&&B.mon>=400&&(B.pw||B.mon>=900)&&Math.random()<0.8){B.kit=true;B.mon-=400;}
 // 3) granadas: só o que o time ainda precisa, pelo melhor benefício/preço
 if(util&&(B.pw||B.mon>=900)){
  const need=tm==='T'?{s:2,f:3,h:2}:{s:2,f:2,h:2},has={s:0,f:0,h:0},base={s:2.4,f:2.2,h:1.9},side=tm==='T'?{s:1.1,f:1.2,h:0.9}:{s:0.9,f:0.8,h:1.15},sup=B.sty==='support'?1.3:1;
  mates.forEach(function(o){['s','f','h'].forEach(function(k){has[k]+=o.gs[k];});});
  const maxN=B.pw?4:1;
  for(let n=0;n<maxN;n++){let bk=null,bs=0;
   ['s','f','h'].forEach(function(k){const g=BG[k];if(B.mon<g.p||B.gs[k]>=g.max)return;
    const s=base[k]*side[k]*Math.max(0.1,1-has[k]/need[k])*sup*(B.gs[k]>0?0.5:1)*(0.8+Math.random()*0.4)/(g.p/1000+0.5);
    if(s>bs){bs=s;bk=k;}});
   if(!bk||bs<1.5)break;B.gs[bk]++;has[bk]++;B.mon-=BG[bk].p;}}
 // 4) pistola melhor, se sobrou bastante dinheiro
 if(B.sc===1&&B.mon>=2200&&Math.random()<0.5){B.sc=5;B.mon-=700;}
 if(B.pw){B.hist.push(B.pw);if(B.hist.length>3)B.hist.shift();}}
function bbEnd(B,won,alive,ls){
 if(!alive){B.pw=0;B.sc=1;B.gs={s:0,f:0,h:0};B.kit=false;}
 B.mon=Math.min(16000,B.mon+(won?3250:1400+500*Math.min(4,ls||0)));}

const BLS = BE.ls;
function botBuyAll() { ['T', 'CT'].forEach(tm => { const mates = []; [...players.values()].filter(p => p.bot && p.team === tm).forEach(b => { if (!b.B) b.B = bbNew(); bbBuy(b.B, tm, mates, BLS[tm], xOn()); mates.push(b.B); }); }); }
function botRoundEnd(w) { players.forEach(p => { if (p.bot && p.B) bbEnd(p.B, p.team === w, p.hp > 0, BLS[p.team]); }); ['T', 'CT'].forEach(tm => { BLS[tm] = tm === w ? 0 : Math.min(4, BLS[tm] + 1); }); }
function xLoad(b) { const X = b.X, B = b.B || (b.B = bbNew()), sec = BW[B.sc] || BW[1], pw = B.pw ? BW[B.pw] : null;
  X.W = XC.W.slice(); X.W[1] = sec; X.has = [true, true, false, false]; X.mag = [99, sec.mag, 30, 5]; X.w = 1;
  if (pw) { const sl = pw.k === 'n' ? 3 : 2; X.W[sl] = pw; X.has[sl] = true; X.mag[sl] = pw.mag; X.w = sl; }
  X.gr = B.gs; b.kit = b.team === 'CT' ? B.kit : false; }
const XFILE = path.join(__dirname, 'ai-memory.json');
let XM = null, XGEO = null, XCLK = 0, XACC = 0, XREC = { fast: false }, XTP = { T: null, CT: null }, XINT = { T: [], CT: [] }, XPLANNED = false;
const xOn = () => G.bd === 3 && !!NAV && !!MAPJ;
function xMem() {
  if (XM) return XM;
  try { XM = JSON.parse(fs.readFileSync(XFILE, 'utf8')); } catch (e) { XM = null; }
  if (!XM || XM.v !== 1) XM = { v: 1, rounds: 0, site: { A: 0, B: 0 }, rushT: 70, liveT: 0, campT: 0, plant: { A: 0, B: 0 }, danger: {}, st: { T: {}, CT: {} }, opp: { T: {}, CT: {} }, last: { T: '', CT: '' } };
  return XM;
}
let xSaveT = null;
const xSave = () => { if (xSaveT) return; xSaveT = setTimeout(() => { xSaveT = null; try { fs.writeFileSync(XFILE, JSON.stringify(XM)); } catch (e) { } }, 2000); };
const xCell = (x, z) => Math.floor(x / 6) + ',' + Math.floor(z / 6);
const xAlive = tm => [...players.values()].filter(p => p.bot && p.team === tm && p.hp > 0);
const xShuf = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const xHere = (x, z, y) => { const l = navCol(Math.floor(x - NAV.X0), Math.floor(z - NAV.Z0)); if (!l) return false; for (const i of l) if (Math.abs(NAV.y[i] - y) < 1.1) return true; return false; };
const xEye = (q, h) => ({ x: q.x, y: (q.y || 0) + (h || 1.5), z: q.z });
const xFree = (cx, cz, r) => navRand(cx, cz, r);

function xGeom() {
  if (XGEO) return XGEO;
  const m = xMem(), g = { sites: [] }, t0 = MAPJ.T[Math.min(2, MAPJ.T.length - 1)];
  const dng = q => (m.danger[xCell(q.x, q.z)] || 0) * 2;
  MAPJ.sites.forEach(st => {
    const cc = siteC(st), c = xFree(cc.x, cc.z, 1.5), S = { st, c, path: [], hold: [], amb: [], lanes: [], smk: [c, c], stage: c };
    S.path = navPath({ x: t0[0], y: t0[1], z: t0[2] }, c) || [];
    const pa = S.path, L = pa.length, at = f => pa[Math.max(0, Math.min(L - 1, Math.floor(L * f)))] || c;
    if (L > 10) { S.stage = at(0.55); S.smk = [at(0.8), at(0.9)]; }
    const cE = xEye(c, 1.2), vis = []; for (let f = 0.6; f <= 0.98; f += 0.08) vis.push(xEye(at(f), 1.2));
    const cand = []; for (let k = 0; k < 60; k++) { const s = xFree(c.x, c.z, 15), e = xEye(s); let sc = (los(e, cE) ? 3 : 0) - Math.hypot(s.x - c.x, s.z - c.z) * 0.05 - dng(s); vis.forEach(v => { if (los(e, v)) sc += 0.6; }); cand.push({ s, sc }); }
    cand.sort((a, b) => b.sc - a.sc);
    cand.forEach(q => { if (S.hold.length < 6 && S.hold.every(h => Math.hypot(h.x - q.s.x, h.z - q.s.z) > 4)) S.hold.push(q.s); });
    if (!S.hold.length) S.hold.push(c);
    if (L > 30) for (let f = 0.55; f <= 0.95; f += 0.1) { const i = Math.floor(L * f), q = pa[i], back = xEye(pa[Math.max(0, i - 16)], 1.2), qe = xEye(q, 1.2); let got = 0;
      for (let k = 0; k < 20 && got < 2; k++) { const s = xFree(q.x, q.z, 9), dd = Math.hypot(s.x - q.x, s.z - q.z); if (dd < 2.5 || dd > 9) continue; const e = xEye(s); if (los(e, qe) && !los(e, back)) { S.amb.push(s); got++; } } }
    if (!S.amb.length) S.amb = S.hold.slice(0, 3);
    if (L > 30) { const a = at(0.4), b = at(0.6), mid = at(0.5); let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      [-1, 1].forEach(sg => { const w = xFree(mid.x - dz * sg * 16, mid.z + dx * sg * 16, 4), p1 = navPath({ x: t0[0], y: t0[1], z: t0[2] }, w), p2 = navPath(w, c);
        if (p1.length && p2.length && p1.length + p2.length < L * 1.7 && p1.length > 8) S.lanes.push(w); }); }
    g.sites.push(S); });
  XGEO = g; return g;
}
const XSTR = { T: ['rush', 'split', 'slow', 'fake', 'lurk'], CT: ['std', 'stack', 'amb', 'aggr'] };
const XCOUNTER = { CT: { rush: { amb: 0.3, stack: 0.2 }, slow: { aggr: 0.3 }, fake: { std: 0.25 }, split: { std: 0.2 }, lurk: { std: 0.15, amb: 0.1 } },
                   T: { stack: { split: 0.3, fake: 0.2 }, amb: { slow: 0.3, fake: 0.1 }, aggr: { slow: 0.2, rush: 0.15 }, std: { rush: 0.1, split: 0.1 } } };
function xChoose(tm) {
  const m = xMem(), names = XSTR[tm], tab = m.st[tm], opp = tm === 'T' ? 'CT' : 'T', bias = {}; let N = 0;
  names.forEach(n => { N += tab[n] ? tab[n].n : 0; });
  const lo = m.last[opp]; if (lo && XCOUNTER[tm][lo]) for (const k in XCOUNTER[tm][lo]) bias[k] = (bias[k] || 0) + XCOUNTER[tm][lo][k];
  const tot = m.site.A + m.site.B, skew = tot > 8 ? Math.max(m.site.A, m.site.B) / (tot + 1) : 0, camper = m.liveT > 20 ? m.campT / m.liveT : 0.3, fastH = m.rushT < 40;
  const humT = humans().some(p => p.team === 'T'), humCT = humans().some(p => p.team === 'CT');
  if (tm === 'CT' && humT) { if (fastH) { bias.amb = (bias.amb || 0) + 0.25; bias.stack = (bias.stack || 0) + 0.1; } else bias.aggr = (bias.aggr || 0) + 0.2; if (skew > 0.65) bias.stack = (bias.stack || 0) + 0.25; }
  if (tm === 'T' && humCT) { if (skew > 0.65) { bias.fake = (bias.fake || 0) + 0.15; bias.split = (bias.split || 0) + 0.1; } if (camper > 0.45) { bias.slow = (bias.slow || 0) + 0.2; bias.rush = (bias.rush || 0) - 0.1; } }
  let best = names[0], bs = -9;
  names.forEach(n => { const s = tab[n] || { n: 0, w: 0 }, sc = (s.w + 1) / (s.n + 2) + 0.3 * Math.sqrt(Math.log(N + 2) / (s.n + 1)) + (bias[n] || 0) + Math.random() * 0.1; if (sc > bs) { bs = sc; best = n; } });
  return best;
}
function xLearn(w) {
  if (!xOn() || !XPLANNED) return;
  const m = xMem(); m.rounds++;
  ['T', 'CT'].forEach(tm => { const t = XTP[tm]; if (!t) return; const tab = m.st[tm];
    for (const k in tab) { tab[k].n *= 0.97; tab[k].w *= 0.97; }
    const s = tab[t.name] = tab[t.name] || { n: 0, w: 0 }; s.n++; if (w === tm) s.w++;
    const opp = tm === 'T' ? 'CT' : 'T', on = XTP[opp] && XTP[opp].name; if (on) { m.opp[opp][on] = (m.opp[opp][on] || 0) + 1; m.last[opp] = on; } });
  for (const k in m.danger) { m.danger[k] *= 0.85; if (m.danger[k] < 0.1) delete m.danger[k]; }
  m.site.A *= 0.97; m.site.B *= 0.97; m.liveT *= 0.98; m.campT *= 0.98; xSave(); XPLANNED = false; XTP = { T: null, CT: null };
}
const xKill = v => { if (!xOn()) return; const m = xMem(), k = xCell(v.x, v.z); m.danger[k] = (m.danger[k] || 0) + 1; };
const xPlant = n => { if (!xOn()) return; const m = xMem(); if (m.plant[n] !== undefined) m.plant[n]++; };
const xReport = (tm, x, z, y) => { const a = XINT[tm]; a.push({ x, z, y: y || 0, t: XCLK }); if (a.length > 6) a.shift(); };
const xIntel = (tm, age) => { const a = XINT[tm]; for (let i = a.length - 1; i >= 0; i--) if (XCLK - a[i].t < age) return a[i]; return null; };
function xObserve(dt) {                                   // aprende como os humanos jogam; "escuta" passos
  XCLK += dt; XACC += dt; if (XACC < 0.5) return; const h = XACC; XACC = 0;
  const m = xMem(), el = LIVE_S - G.t;
  humans().forEach(p => {
    if (p.hp <= 0) return; const sp = p.spd || 0; m.liveT += h; if (sp < 0.8) m.campT += h;
    MAPJ.sites.forEach(s => { const c = siteC(s); if (Math.hypot(p.x - c.x, p.z - c.z) < 28) m.site[s.n] = (m.site[s.n] || 0) + h; });
    if (p.team === 'T' && !XREC.fast) { if (MAPJ.sites.some(s => { const c = siteC(s); return Math.hypot(p.x - c.x, p.z - c.z) < 25; })) { XREC.fast = true; m.rushT = m.rushT * 0.7 + Math.min(LIVE_S, el) * 0.3; } }
    if (sp > 5.2) { const et = p.team === 'T' ? 'CT' : 'T'; xAlive(et).forEach(b => { if (Math.hypot(p.x - b.x, p.z - b.z) < 30 && Math.random() < 0.5) xReport(et, p.x + (Math.random() - 0.5) * 6, p.z + (Math.random() - 0.5) * 6, p.y); }); }
  });
}
function xNewX() { return { r: '', site: null, goal: null, stage: null, watch: null, tx: 0, lane: null, laneDone: false, hold: null, post: null, rt: null,
  w: 1, mag: [99, 7, 30, 5], has: [true, true, false, false], W: XC.W.slice(), gr: { s: 0, f: 0, h: 0 }, rl: 0, sw: 0, nf: 0, burst: 0, bl: 4, bp: 0, idle: 0, pend: -1, jo: 0, jv: 0, cd: { j: 0, s: 0 }, sl: 0, sdx: 0, sdz: 0,
  pk: 0, mv: false, sd: 1, still: 0, lastHp: 100, hurtT: 0, lastFight: -99, spd: 0, px: 0, pz: 0, back: null }; }
const xSpread = (S, i, n, r) => { const an = (i / Math.max(1, n)) * 6.2832 + Math.random() * 0.6; return xFree(S.c.x + Math.cos(an) * (r || 4), S.c.z + Math.sin(an) * (r || 4), 2.5); };
function xPlan() {
  XPLANNED = true; XCLK = 0; XACC = 0; XINT = { T: [], CT: [] }; XREC = { fast: false }; XTP = { T: null, CT: null };
  let geo; try { geo = xGeom(); } catch (e) { console.log('IA extrema: geometria falhou', e.message); return; }
  ['T', 'CT'].forEach(tm => {
    const bots = xShuf(xAlive(tm)); if (!bots.length) return;
    bots.forEach(b => { b.X = xNewX(); b.tgt = null; b.path = null; b.vis = false; b.seen = 0; b.react = 0; b.th = Math.random() * 0.2; b.last = null; b.rp = 0; });
    bots.forEach(b => xLoad(b));
    const nm = xChoose(tm); XTP[tm] = { name: nm, go: false };
    if (tm === 'T') xPlanT(bots, nm, geo); else xPlanCT(bots, nm, geo);
  });
  console.log('[IA Extremo] T:', XTP.T && XTP.T.name, '| CT:', XTP.CT && XTP.CT.name, '| rodadas aprendidas:', xMem().rounds);
}
function xPlanT(bots, nm, geo) {
  const m = xMem(), tot = m.site.A + m.site.B; let si = Math.random() < 0.5 ? 0 : 1;
  if (humans().some(p => p.team === 'CT') && tot > 8) si = m.site.A > m.site.B ? 1 : 0;   // ataca onde o humano defende menos
  const P1 = geo.sites[si], P2 = geo.sites[1 - si] || geo.sites[si], n = bots.length;
  bots.forEach((b, i) => { const X = b.X; X.site = P1.st; X.goal = xSpread(P1, i, n, 5); X.watch = P1.c; });
  if (nm === 'rush') bots.forEach((b, i) => { b.X.r = i < 2 ? 'entry' : 'sup'; b.X.tx = 1.5 + i * 0.5; });
  else if (nm === 'split') { const a = Math.max(1, Math.ceil(n * 0.6));
    bots.forEach((b, i) => { const X = b.X; if (i < a) { X.r = i < 2 ? 'entry' : 'sup'; X.tx = 4 + i * 0.5; } else { const k = i - a; X.r = 'entry'; X.site = P2.st; X.goal = xSpread(P2, k, n - a, 5); X.watch = P2.c; X.tx = 4 + k * 0.5; } }); }
  else if (nm === 'slow') { const lurk = n >= 4 ? bots[n - 1] : null;
    bots.forEach((b, i) => { const X = b.X; X.r = b === lurk ? 'lurk' : (i < 2 ? 'entry' : 'sup'); X.stage = xFree(P1.stage.x, P1.stage.z, 6); X.tx = 42 + Math.random() * 10;
      if (b === lurk && P1.lanes.length) { X.lane = P1.lanes[0]; X.tx = 48; X.stage = P1.lanes[0]; } }); }
  else if (nm === 'fake') { const f = Math.min(2, Math.max(1, n - 2));
    bots.forEach((b, i) => { const X = b.X; if (i < f) { X.r = 'fake'; X.site = P2.st; X.goal = xSpread(P2, i, f, 6); X.watch = P2.c; X.tx = 2; } else { X.r = i === f ? 'entry' : 'sup'; X.stage = xFree(P1.stage.x, P1.stage.z, 6); X.tx = 24 + Math.random() * 4; } }); }
  else { const lurk = bots[n - 1];
    bots.forEach((b, i) => { const X = b.X; if (b === lurk && n > 2) { X.r = 'lurk'; X.tx = 28; X.stage = P1.lanes[0] || P1.stage; X.lane = P1.lanes[P1.lanes.length - 1] || null; } else { X.r = i < 2 ? 'entry' : 'sup'; X.tx = 16 + i * 0.5; X.stage = xFree(P1.stage.x, P1.stage.z, 6); } }); }
  bots.forEach(b => { if (!b.X.stage && b.X.tx > 8) b.X.stage = b.X.goal; });
}
function xPlanCT(bots, nm, geo) {
  const n = bots.length, H = (si, i) => geo.sites[si].hold[i % geo.sites[si].hold.length], AM = (si, i) => geo.sites[si].amb[(i * 2 + 1) % geo.sites[si].amb.length];
  const set = (b, r, si, pt) => { const X = b.X, S = geo.sites[si]; X.r = r; X.site = S.st; X.hold = pt; X.goal = pt; X.watch = S.stage; X.stage = pt; X.tx = 0; };
  if (nm === 'std') bots.forEach((b, i) => { const si = i % Math.max(1, geo.sites.length); set(b, i === n - 1 && n > 3 ? 'rover' : 'anchor', si, H(si, Math.floor(i / 2))); });
  else if (nm === 'stack') { const pl = xMem().plant; let si = pl.A > pl.B ? 0 : pl.B > pl.A ? 1 : (Math.random() < 0.5 ? 0 : 1), o = (si + 1) % geo.sites.length;
    bots.forEach((b, i) => { if (i < 3) set(b, i === 2 ? 'amb' : 'anchor', si, i === 2 ? AM(si, i) : H(si, i)); else if (i === 3) set(b, 'anchor', o, H(o, 0)); else set(b, 'rover', o, H(o, 1)); }); }
  else if (nm === 'amb') bots.forEach((b, i) => { const si = i % geo.sites.length; set(b, 'amb', si, AM(si, Math.floor(i / 2) + i)); });
  else bots.forEach((b, i) => { const si = i % geo.sites.length, S = geo.sites[si]; if (i < 2) { set(b, 'aggr', si, S.stage); b.X.back = H(si, i); b.X.tx = 30; } else set(b, 'anchor', si, H(si, Math.floor(i / 2))); });
}
// ---------- luta e movimento ----------
function xWeapon(b, dist) {
  const X = b.X, has = X.has; let want = has[3] ? 3 : (has[2] ? 2 : 1);
  if (want > 1) { if (want === 3 && dist < 9) want = 1; else if (bbFit(X.W[want], dist) < 0.3 && bbFit(X.W[1], dist) > 0.6) want = 1; }   // sniper perto / escopeta longe: pistola
  if (dist < 1.8 && X.mag[1] <= 0 && (!has[2] || X.mag[2] <= 0) && (!has[3] || X.mag[3] <= 0)) want = 0;
  if (X.mag[want] <= 0 && X.pend !== want) { const alt = [2, 1, 3, 0].find(i => has[i] && X.mag[i] > 0 && (i !== 0 || dist < 3) && (i !== 3 || dist > 14)); if (alt !== undefined) want = alt; }
  if (want !== X.w && X.sw <= 0) { X.w = want; X.sw = X.W[want].sw; X.burst = 0; }
}
function xAimed(t, b) {                                    // o inimigo está mirando em mim? (só sabemos a direção horizontal)
  const fx = -Math.sin(t.yaw), fz = -Math.cos(t.yaw), qx = b.x - t.x, qz = b.z - t.z, l = Math.hypot(qx, qz) || 1;
  return (fx * qx + fz * qz) / l > 0.985;
}
function xShoot(b, t, dist, spd) {
  const X = b.X, w = X.W[X.w];
  if (X.sw > 0 || X.rl > 0 || X.nf > 0 || X.bp > 0 || b.react > 0) return;
  if (X.mag[X.w] <= 0) { if (X.pend < 0) { X.pend = X.w; X.rl = w.rl; } return; }
  if (X.w === 0 && dist > 2.6) return;
  if (X.w === 3 && X.still < 0.2 && dist > 12) return;
  if (X.w === 2 && !w.pel && X.burst >= X.bl) { X.burst = 0; X.bl = 3 + (Math.random() * 3 | 0); X.bp = 0.2 + Math.random() * 0.25 + (dist > 40 ? 0.2 : 0); return; }
  if (dist > 14 && spd > 2.2 && X.w !== 3 && Math.random() < 0.8) return;
  X.nf = w.rate * (0.9 + Math.random() * 0.2); X.mag[X.w]--; X.burst++;
  let pr = XC.acc * w.ac;
  let dmu = 1;
  if (w.pel) { const f = Math.max(0, 1 - dist / (w.hi * 1.25)); pr *= Math.min(1, 0.2 + f * 1.1); dmu = Math.max(1, Math.round(w.pel * f)); }
  else if (X.w === 2) pr *= Math.max(0.3, 1 - dist / (w.fo || 115)) * Math.max(0.55, 1 - 0.07 * X.burst);
  else if (X.w === 1) pr *= Math.max(0.25, 1 - dist / (w.fo || 60));
  else if (X.w === 3) pr *= Math.max(0.75, 1 - dist / 420);
  if (spd > 2.2) pr *= 0.5; if (X.jo > 0.05) pr *= 0.42; if (X.sl > 0) pr *= 0.55;
  if (!t.bot) { if ((t.spd || 0) > 4) pr *= 0.72; if (t.air) pr *= 0.62; } else if (t.X) { if (t.X.sl > 0) pr *= 0.6; if (t.X.jo > 0.05) pr *= 0.5; if (t.X.mv) pr *= 0.85; }
  pr = Math.min(0.97, pr);
  const hit = Math.random() < pr, to = { x: t.x + (hit ? 0 : (Math.random() - 0.5) * 3), y: t.y + 1.2 + (hit ? 0 : (Math.random() - 0.5) * 2), z: t.z + (hit ? 0 : (Math.random() - 0.5) * 3) };
  all({ t: 'bs', id: b.id, x: r1(to.x), y: r1(to.y), z: r1(to.z) });
  if (hit) { const hs = Math.random() < XC.hs * (spd < 1 ? 1 : 0.55) * (X.w === 3 ? 1.2 : 1); damage(b, t, Math.round(w.dmg * dmu * (hs ? (w.pel ? 1.5 : 3) : 1)), w.n, hs); }
}
function xMove(b, dx, dz, spd, dt) {
  const l = Math.hypot(dx, dz); if (l < 1e-6) return false; dx /= l; dz /= l;
  const nx = b.x + dx * spd * dt, nz = b.z + dz * spd * dt;
  if (solidPt(nx, b.y + 0.5, nz) || solidPt(nx, b.y + 1.3, nz) || !xHere(nx, nz, b.y)) return false;
  b.x = nx; b.z = nz; const i = navAt(b.x, b.z, b.y); if (i >= 0) b.y += (NAV.y[i] - b.y) * Math.min(1, 12 * dt); return true;
}
function xGo(b, g, sp, dt) {                                // segue o caminho de navegação até g
  if (!b.path || (b.rp -= dt) <= 0 || !b.pg || Math.hypot(b.pg.x - g.x, b.pg.z - g.z) > 3) { b.path = navPath(b, g); b.rp = 3; b.pg = { x: g.x, z: g.z }; }
  let w = b.path[0]; while (w && Math.hypot(w.x - b.x, w.z - b.z) < 0.5) { b.path.shift(); w = b.path[0]; }
  if (!w) return false;
  const dx = w.x - b.x, dz = w.z - b.z, dd = Math.hypot(dx, dz), st = Math.min(sp * dt, dd);
  b.x += dx / dd * st; b.z += dz / dd * st; b.yaw = Math.atan2(-dx, -dz);
  const i = navAt(b.x, b.z, b.y); if (i >= 0) b.y += (NAV.y[i] - b.y) * Math.min(1, 12 * dt); return true;
}
function xSlide(b, dx, dz) {
  for (let s = 1; s <= 4; s++) { const nx = b.x + dx * s, nz = b.z + dz * s; if (solidPt(nx, b.y + 0.5, nz) || solidPt(nx, b.y + 1.3, nz) || !xHere(nx, nz, b.y)) return false; }
  b.X.sl = XC.slideT; b.X.sdx = dx; b.X.sdz = dz; b.X.cd.s = 2.4 + Math.random() * 1.2; return true;
}
function xFight(b, dt, t) {
  const X = b.X, ax = t.x - b.x, az = t.z - b.z, dist = Math.hypot(ax, az) || 1, ux = ax / dist, uz = az / dist;
  b.yaw = Math.atan2(-ax, -az); X.lastFight = XCLK; b.react -= dt; xWeapon(b, dist);
  const aimed = xAimed(t, b), grounded = X.jo <= 0.001 && X.jv === 0, adv = (b.team === 'T' && G.b.s === 'idle') || (b.team === 'CT' && G.b.s === 'planted');
  let moved = false;
  if (X.sl > 0) moved = true;
  else {
    if (b.hp < 45 && !X.retreat) X.retreat = XCLK + 3;
    if (X.retreat && XCLK < X.retreat && X.hold) { xGo(b, X.hold, XC.run, dt); moved = true;
      if (dist > 7 && X.cd.s <= 0 && grounded && aimed && Math.random() < 2 * dt) { const l = Math.hypot(X.hold.x - b.x, X.hold.z - b.z) || 1; xSlide(b, (X.hold.x - b.x) / l, (X.hold.z - b.z) / l); } }
    else {
      if (aimed && dist > 7 && grounded && X.cd.j <= 0 && Math.random() < 3 * dt) { X.jv = XC.jump; X.cd.j = 0.9 + Math.random() * 0.8; }
      if (X.cd.s <= 0 && grounded && dist > 6 && dist < 24 && (X.r === 'entry' || X.r === 'aggr' || aimed) && Math.random() < (aimed ? 1.2 : 0.6) * dt) {
        const sg = Math.random() < 0.5 ? -1 : 1, fw = (X.r === 'entry' || X.r === 'aggr') ? 0.55 : -0.1; const sx = -uz * sg + ux * fw, sz = ux * sg + uz * fw, l = Math.hypot(sx, sz); xSlide(b, sx / l, sz / l); }
      if (X.sl <= 0) {
        const far = dist > 24 && (X.r === 'anchor' || X.r === 'amb' || X.w === 3);
        if (far && !aimed) X.still += dt;
        else { X.pk -= dt; if (X.pk <= 0) { if (X.mv) { X.mv = false; X.pk = 0.16 + Math.random() * 0.14; } else { X.mv = true; X.pk = 0.3 + Math.random() * 0.35; X.sd = -X.sd; } }
          if (X.mv) { moved = xMove(b, -uz * X.sd, ux * X.sd, 3.4, dt); if (!moved) X.sd = -X.sd; }
          else if (adv && dist > 14) moved = xMove(b, ux, uz, 3.2, dt); }
      } } }
  if (!moved || X.spd < 0.6) X.still += dt; else X.still = 0;
  xShoot(b, t, dist, X.spd);
}
function xPost(b) { const X = b.X; if (X.post) return X.post; const bo = { x: G.b.x, y: G.b.y, z: G.b.z };
  for (let k = 0; k < 24; k++) { const s = xFree(bo.x, bo.z, 14); if (Math.hypot(s.x - bo.x, s.z - bo.z) > 5 && los(xEye(s), xEye(bo, 0.8))) return X.post = s; } return X.post = xFree(bo.x, bo.z, 8); }
function xStaging(b) { const X = b.X; if (X.rt) return X.rt; const bo = { x: G.b.x, y: G.b.y, z: G.b.z };
  for (let k = 0; k < 30; k++) { const s = xFree(bo.x, bo.z, 24), dd = Math.hypot(s.x - bo.x, s.z - bo.z); if (dd > 12 && dd < 24 && !los(xEye(s), xEye(bo, 0.8))) return X.rt = s; } return X.rt = xFree(bo.x, bo.z, 16); }
const xSiteC = st => { const g = XGEO.sites.find(s => s.st === st); return g ? g.c : siteC(st); };
function xObj(b, dt, el, intel) {
  const X = b.X, o = { g: null, sp: XC.run, still: false, use: false }, near = (q, r) => Math.hypot(q.x - b.x, q.z - b.z) < r;
  const hot = intel && XCLK - intel.t < 5, hotNear = hot && Math.hypot(intel.x - b.x, intel.z - b.z) < 22 && el < 85;
  if (b.team === 'T') {
    if (G.b.s === 'idle') {
      const carrier = xAlive('T')[0];
      if (el < X.tx) { const s = X.stage || X.goal; if (s) { o.g = s; o.sp = XC.walk + 0.8; if (near(s, 1.6)) { o.g = null; o.still = true; } } }
      else {
        if (X.lane && !X.laneDone) { o.g = X.lane; if (near(X.lane, 2.5)) X.laneDone = true; }
        else { o.g = carrier === b ? xSiteC(X.site) : X.goal; if (X.r === 'lurk' && el < X.tx + 25 && X.goal) { o.g = X.goal; o.sp = XC.walk; } }
        if (carrier === b && siteAt(b) && !hotNear) { o.still = true; o.use = true; } else if (carrier === b && siteAt(b)) o.still = true;
      }
    } else if (G.b.s === 'planted') { const s = xPost(b); o.g = s; o.sp = XC.walk + 1; if (near(s, 1.5)) { o.g = null; o.still = true; } }
    else o.still = true;
  } else {
    if (G.b.s === 'planted') {
      const T = XTP.CT, st = xStaging(b), alive = xAlive('CT');
      if (!T.go) { o.g = st; if (near(st, 2)) { o.g = null; o.still = true; }
        const ready = alive.filter(q => q.X && q.X.rt && Math.hypot(q.X.rt.x - q.x, q.X.rt.z - q.z) < 4).length;
        if (ready >= Math.min(3, alive.length) || G.b.t < 24) T.go = true; }
      else {
        const defuser = alive.slice().sort((a, c) => Math.hypot(a.x - G.b.x, a.z - G.b.z) - Math.hypot(c.x - G.b.x, c.z - G.b.z))[0], dB = Math.hypot(G.b.x - b.x, G.b.z - b.z);
        if (b === defuser || alive.length === 1) { o.g = { x: G.b.x, y: G.b.y, z: G.b.z }; if (dB < 1.5) { o.g = null; o.still = true; o.use = true; } }
        else { const s = X.goal2 = X.goal2 || xFree(G.b.x, G.b.z, 9); o.g = s; if (near(s, 2)) { o.g = null; o.still = true; } }
      }
    } else if (G.b.s === 'idle') {
      if (X.r === 'rover' && hot) { const best = XGEO.sites.slice().sort((a, c) => Math.hypot(a.c.x - intel.x, a.c.z - intel.z) - Math.hypot(c.c.x - intel.x, c.c.z - intel.z))[0]; X.site = best.st; X.hold = best.hold[0]; X.goal = X.hold; X.watch = best.stage; }
      if (X.r === 'aggr' && (el > X.tx || b.hp < 60) && X.back) { X.goal = X.back; X.stage = X.back; X.r = 'anchor'; }
      const g = X.goal; if (g) { o.g = g; o.sp = X.r === 'aggr' ? XC.run : XC.walk + 1; if (near(g, 1.5)) { o.g = null; o.still = true; } }
    } else o.still = true;
  }
  if (o.still && !hot && X.watch) b.yaw = Math.atan2(-(X.watch.x - b.x), -(X.watch.z - b.z));
  else if (o.still && hot) b.yaw = Math.atan2(-(intel.x - b.x), -(intel.z - b.z));
  return o;
}
function xTick(dt) {
  if (!XPLANNED) xPlan();
  xObserve(dt);
  const el = LIVE_S - G.t;
  players.forEach(b => {
    if (!b.bot || b.hp <= 0 || !b.X) return;
    const X = b.X; b.y -= X.jo;
    X.spd = Math.hypot(b.x - X.px, b.z - X.pz) / Math.max(dt, 1e-3); X.px = b.x; X.pz = b.z;
    X.cd.j -= dt; X.cd.s -= dt; X.rl = Math.max(0, X.rl - dt); X.sw = Math.max(0, X.sw - dt); X.nf = Math.max(0, X.nf - dt); X.bp = Math.max(0, X.bp - dt); X.hurtT = Math.max(0, X.hurtT - dt);
    if (X.pend >= 0 && X.rl <= 0) { X.mag[X.pend] = X.W[X.pend].mag; X.pend = -1; }
    if (b.hp < X.lastHp) X.hurtT = 1.5; X.lastHp = b.hp;
    b.th -= dt;
    if (b.th <= 0) { b.th = 0.12; let best = null, bd = 95; const eye = { x: b.x, y: b.y + 1.5, z: b.z };
      players.forEach(o => { if (o.team === b.team || o.hp <= 0) return; const d = Math.hypot(o.x - b.x, o.z - b.z); if (d < bd && los(eye, { x: o.x, y: o.y + 1.3, z: o.z })) { bd = d; best = o; } });
      const prepared = b.last && b.seen > 0;
      if (best) { if (b.tgt !== best.id) b.react = XC.react * (0.7 + Math.random() * 0.6) * (X.hurtT > 0 ? 0.6 : 1) * (prepared ? 0.6 : 1); b.tgt = best.id; b.vis = true; b.seen = 3; b.last = { x: best.x, y: best.y, z: best.z }; xReport(b.team, best.x, best.z, best.y); }
      else { b.vis = false; b.seen -= 0.12; if (b.seen <= 0) b.tgt = null;
        if (X.hurtT > 1.2 && !b.tgt) { let nb = null, nd = 60; players.forEach(o => { if (o.team !== b.team && o.hp > 0) { const dd = Math.hypot(o.x - b.x, o.z - b.z); if (dd < nd) { nd = dd; nb = o; } } }); if (nb) { b.last = { x: nb.x, y: nb.y, z: nb.z }; b.seen = 2; xReport(b.team, nb.x, nb.z, nb.y); } } } }
    const t = b.tgt && players.get(b.tgt), fighting = !!(t && t.hp > 0 && b.vis);
    if (!fighting) { X.idle += dt; if (X.idle > 2.2) { for (let i = 1; i < 4; i++) X.mag[i] = X.W[i].mag; X.pend = -1; X.rl = 0; X.retreat = 0; }
      const prim = X.has[3] ? 3 : (X.has[2] ? 2 : 1); if (X.w !== prim && X.sw <= 0 && XCLK - X.lastFight > 1.5) { X.w = prim; X.sw = 0.4; } } else X.idle = 0;
    const intel = xIntel(b.team, 8); let o = { g: null, sp: XC.run, still: false, use: false };
    if (fighting) { b.use = false; b.prog = 0; xFight(b, dt, t); }
    else {
      X.still = X.spd < 0.6 ? X.still + dt : 0;
      if (t && t.hp > 0 && b.last && b.seen > 0 && (X.r === 'entry' || X.r === 'aggr' || X.r === 'sup' || X.r === 'lurk')) { o.g = b.last; o.sp = XC.walk; }
      else o = xObj(b, dt, el, intel);
      if (X.r !== 'entry' && X.sl <= 0 && t && b.last && (X.r === 'anchor' || X.r === 'amb')) { o.still = true; o.g = null; b.yaw = Math.atan2(-(b.last.x - b.x), -(b.last.z - b.z)); }
      b.use = !!o.use; if (!o.use) b.prog = 0;
    }
    if (X.sl > 0) { const k = X.sl / XC.slideT; if (!xMove(b, X.sdx, X.sdz, XC.slideSp * (0.35 + 0.65 * k), dt)) X.sl = 0; else X.sl -= dt; }
    else if (!fighting && o.g && !o.still) { let sp = o.sp; if (XCLK - X.lastFight > 4 && !b.tgt) sp *= 1.1; xGo(b, o.g, sp, dt); }
    if (X.jv !== 0 || X.jo > 0) { X.jv -= 22 * dt; X.jo += X.jv * dt; if (X.jo <= 0) { X.jo = 0; X.jv = 0; } }
    b.y += X.jo;
  });
  // velocidade/ar dos humanos (para a mira dos bots)
  humans().forEach(p => { if (p.lx !== undefined) { p.spd = Math.hypot(p.x - p.lx, p.z - p.lz) / Math.max(dt, 1e-3); const i = navAt(p.x, p.z, p.y); p.air = i >= 0 && p.y - NAV.y[i] > 0.35; } p.lx = p.x; p.lz = p.z; });
}

function botsTick(dt) {
  if (xOn()) { if (G.ph === 'live') xTick(dt); return; }   // dificuldade Extremo: IA própria
  const D = BOT_DIF[G.bd] || BOT_DIF[1];
  players.forEach(b => {
    if (!b.bot || b.hp <= 0 || G.ph !== 'live') return;
    // visão: procura o inimigo vivo mais perto que dá para ver
    b.th -= dt;
    if (b.th <= 0) { b.th = 0.2; let best = null, bd = 80; const eye = { x: b.x, y: b.y + 1.5, z: b.z };
      players.forEach(o => { if (o.team === b.team || o.hp <= 0) return; const d = Math.hypot(o.x - b.x, o.z - b.z);
        if (d < bd && los(eye, { x: o.x, y: o.y + 1.3, z: o.z })) { bd = d; best = o; } });
      if (best && b.tgt !== best.id) b.react = D.react * (0.7 + Math.random() * 0.6);
      b.tgt = best ? best.id : null; }
    const t = b.tgt && players.get(b.tgt);
    if (t && t.hp > 0) {                                  // atira
      b.use = false; b.prog = 0; b.yaw = Math.atan2(-(t.x - b.x), -(t.z - b.z));
      if ((b.react -= dt) > 0) return;
      if ((b.fire -= dt) > 0) return;
      const d = Math.hypot(t.x - b.x, t.z - b.z), bw = b.B ? bbPick(b.B, d) : null;
      b.fire = (0.2 + Math.random() * 0.2) * (bw ? Math.min(12, Math.max(0.7, bw.rate / 0.1)) : 1);
      const hit = Math.random() < D.acc * Math.max(0.25, 1 - d / 90) * (bw ? Math.min(1.1, Math.sqrt(bbFit(bw, d)) * bw.ac) : 1);
      const to = { x: t.x + (hit ? 0 : (Math.random() - 0.5) * 3), y: t.y + 1.2 + (hit ? 0 : (Math.random() - 0.5) * 2), z: t.z + (hit ? 0 : (Math.random() - 0.5) * 3) };
      all({ t: 'bs', id: b.id, x: r1(to.x), y: r1(to.y), z: r1(to.z) });
      if (hit) { const hs = Math.random() < D.hs; damage(b, t, Math.round(30 * (bw ? bbDmg(bw, d) : 1) * (hs ? (bw && bw.pel ? 1.5 : MUL.head) : MUL.body)), bw ? bw.n : 'Rifle', hs); }
      return;
    }
    // objetivo: plantar / proteger / desarmar
    if (b.team === 'T') {
      if (G.b.s === 'planted' && !b.guard) { b.guard = true; b.goal = navRand(G.b.x, G.b.z, 7); b.path = null; }
      if (G.b.s === 'idle' && siteAt(b)) { b.use = true; return; }  // segura E no site (useTick planta)
    } else if (G.b.s === 'planted') {
      if (Math.hypot(b.x - G.b.x, b.z - G.b.z) < 1.5) { b.use = true; return; }  // desarmando (useTick conta)
      if (!b.defuse) { b.defuse = true; b.goal = { x: G.b.x, y: G.b.y, z: G.b.z }; b.path = null; }
    }
    b.use = false;
    if ((b.wait -= dt) > 0) return;
    if (!b.goal) return;
    if (!b.path || (b.rp -= dt) <= 0) { b.path = navPath(b, b.goal); b.rp = 4; }
    let w = b.path[0]; while (w && Math.hypot(w.x - b.x, w.z - b.z) < 0.4) { b.path.shift(); w = b.path[0]; }
    if (!w) { if (b.team === 'CT' && G.b.s === 'idle' && Math.random() < 0.01) { const c = siteC(b.site); b.goal = navRand(c.x, c.z, 6); b.path = null; } return; }
    const dx = w.x - b.x, dz = w.z - b.z, dd = Math.hypot(dx, dz), st = Math.min(4.3 * dt, dd);
    b.x += dx / dd * st; b.z += dz / dd * st; b.yaw = Math.atan2(-dx, -dz);
    const i = navAt(b.x, b.z, b.y); if (i >= 0) b.y += (NAV.y[i] - b.y) * Math.min(1, 12 * dt);
  });
}
let lastTick = Date.now();
function gameTick() {
  const now = Date.now(), dt = Math.min(0.2, (now - lastTick) / 1000); lastTick = now;
  if (G.ph === 'lobby' || G.ph === 'wait') return;
  if (!humans().length || !list('T').length || !list('CT').length) { toLobby(); return; }  // faltou gente: volta ao lobby
  if (G.ph === 'buy') {
    G.t -= dt; if (G.t <= 0) { G.ph = 'live'; G.t = LIVE_S; } return;
  }
  if (G.ph === 'live') {
    G.t -= dt; if (NAV) botsTick(dt); players.forEach(p => useTick(p, dt));
    if (G.ph === 'live' && G.b.s === 'planted') { G.b.t -= dt; if (G.b.t <= 0) explode(); }
    else if (G.ph === 'live' && G.t <= 0) roundEnd('CT', 'time');
    checkElim(); return;
  }
  if (G.ph === 'end') { G.t -= dt; if (G.t <= 0) afterEnd(); }
}

wss.on('connection', ws => {
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  const nT = humans().filter(p => p.team === 'T').length;
  const nC = humans().length - nT;
  const tm0 = (G.bc.T || G.bc.CT) ? (G.bc.T >= G.bc.CT ? 'T' : 'CT') : (nT <= nC ? 'T' : 'CT');  // prefere o time com bot (substitui)
  const p = { ws, id: nextId++, team: tm0, x: 0, y: 0, z: 0, yaw: 0,
              hp: 100, arm: 0, k: 0, d: 0, lastShot: 0, use: false, kit: false, prog: 0, w: 1 };
  if (G.ph === 'live' || G.ph === 'end') p.hp = 0;        // quem entra no meio da rodada espera a próxima
  p.name = 'Jogador ' + p.id; p.rd = false;
  players.set(p.id, p); entraNoTime(p, tm0);
  send(ws, { t: 'welcome', id: p.id, team: p.team, hp: p.hp,
             sp: NSP[p.team] ? Math.random() * NSP[p.team] | 0 : -1, g: gstate() });
  lobbyMsg();

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'st' && p.hp > 0) {                      // posição enviada pelo cliente
      if ([m.x, m.y, m.z, m.yaw].every(Number.isFinite)) { p.x = m.x; p.y = m.y; p.z = m.z; p.yaw = m.yaw; }
      if (Number.isInteger(m.w) && m.w >= 0 && m.w < WP.length) p.w = m.w;   // arma na mão
    } else if (m.t === 'name') {                          // lobby: nome
      const n = String(m.n || '').replace(/[<>&"]/g, '').trim().slice(0, 16);
      if (n) { p.name = n; lobbyMsg(); }
    } else if (m.t === 'team') {                          // lobby: escolher time
      if (G.ph === 'lobby' && (m.tm === 'T' || m.tm === 'CT') && m.tm !== p.team && (G.bc[m.tm] > 0 || list(m.tm).length < MAXT)) {
        entraNoTime(p, m.tm); p.rd = false; lobbyMsg(); }
    } else if (m.t === 'ready') {                         // lobby: pronto
      if (G.ph === 'lobby') { p.rd = !!m.on; lobbyMsg(); }
    } else if (m.t === 'bots') {                          // lobby: só o dono escolhe os bots
      if (G.ph === 'lobby' && p.id === hostId()) {
        G.bd = [0, 1, 2, 3].includes(m.d) ? m.d : 1; lobbyMsg();
      }
    } else if (m.t === 'addbot') {                        // lobby: (+) coloca um bot no time
      if (G.ph === 'lobby' && p.id === hostId() && NAV && (m.tm === 'T' || m.tm === 'CT') && list(m.tm).length < MAXT) {
        G.bc[m.tm]++; syncBots(); lobbyMsg(); }
    } else if (m.t === 'rmbot') {                         // lobby: tira um bot
      const b = players.get(m.id);
      if (G.ph === 'lobby' && p.id === hostId() && b && b.bot) { G.bc[b.team] = Math.max(0, G.bc[b.team] - 1); players.delete(b.id); lobbyMsg(); }
    } else if (m.t === 'start') {                         // lobby: só o dono inicia
      if (G.ph === 'lobby' && p.id === hostId() && canStart()) {
        G.s = { T: 0, CT: 0 }; G.n = 1; G.over = false;
        players.forEach(v => { v.k = 0; v.d = 0; v.rd = false; });
        startRound({ full: true });
      }
    } else if (m.t === 'use') {                          // começou/parou de segurar E
      p.use = !!m.on; p.kit = !!m.kit; if (!p.use) p.prog = 0;
    } else if (m.t === 'buy') {                          // colete comprado (só na fase de compra)
      if (G.ph === 'buy' && p.hp > 0 && m.a) p.arm = 100;
    } else if (m.t === 'hit') {                          // pedido de dano: o servidor valida
      const v = players.get(m.to), w = WP[m.w];
      const now = Date.now();
      if (G.ph === 'buy' || G.ph === 'lobby') return;
      if (!v || !w || p.hp <= 0 || v.hp <= 0 || v.team === p.team || !(m.part in MUL)) return;
      if (now - p.lastShot < w.rate * 700) return;       // limite de cadência
      if (Math.hypot(p.x - v.x, p.z - v.z) > w.rng + 3) return; // alcance
      p.lastShot = now;
      const np = w.pel ? Math.max(1, Math.min(w.pel, m.n | 0)) : 1;                 // escopeta: vários projéteis num só pedido
      const fall = w.pel ? Math.max(0.2, 1 - Math.hypot(p.x - v.x, p.z - v.z) / w.rng) : 1;   // dano cai com a distância
      damage(p, v, Math.round(w.dmg * MUL[m.part] * np * fall), w.n, m.part === 'head');
    }
  });
  ws.on('close', () => { players.delete(p.id); lobbyMsg(); });
});

// Batimento: mantém a conexão viva atrás do proxy da hospedagem e derruba quem sumiu
setInterval(() => wss.clients.forEach(c => {
  if (!c.isAlive) return c.terminate();
  c.isAlive = false; try { c.ping(); } catch (e) { }
}), 25000);

setInterval(() => {
  gameTick();
  all({ t: 'snap', g: gstate(), p: [...players.values()].map(p =>
    ({ id: p.id, n: p.name, tm: p.team, x: p.x, y: p.y, z: p.z, yaw: p.yaw, hp: p.hp, arm: p.arm, k: p.k, d: p.d, w: wIdx(p), sl: p.X && p.X.sl > 0 ? 1 : 0 })) });
}, 50);

srv.listen(PORT, '0.0.0.0', () => {
  console.log('\n=== Bomba Tática 3D — servidor online ===');
  const falta = ['mapa.bin', 'radar.png'].filter(a => !fs.existsSync(path.join(__dirname, a)));
  console.log(falta.length ? 'MAPA: faltando ' + falta.join(', ') : 'MAPA: arquivos OK');
  console.log(NAV ? 'BOTS ONLINE: OK (' + NAV.K + ' pontos de navegação)' : 'BOTS ONLINE: desligados');
  console.log(MAPJ ? 'MODO BOMBA: OK (' + MAPJ.sites.length + ' bombsites, ' + NSP.T + ' spawns T, ' + NSP.CT + ' spawns CT)' : 'MODO BOMBA: FALHOU ao ler os dados do mapa do HTML');
  console.log('Neste PC:            http://localhost:' + PORT + '/');
  lanIPs().forEach(ip => console.log('Outros dispositivos: http://' + ip + ':' + PORT + '/'));
  console.log('Página com QR code:  http://localhost:' + PORT + '/convidar');
  console.log('(mesma rede Wi-Fi; deixe esta janela aberta)\n');
  if (!process.env.NO_OPEN && process.stdout.isTTY) {   // abre o navegador sozinho
    const url = 'http://localhost:' + PORT + '/convidar', cp = require('child_process');
    const cmd = process.platform === 'win32' ? 'start "" "' + url + '"' : process.platform === 'darwin' ? 'open "' + url + '"' : 'xdg-open "' + url + '"';
    cp.exec(cmd, () => {});
  }
});
