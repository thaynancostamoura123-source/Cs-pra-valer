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
<style>html,body{overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}</style>
<script>
(function(){
  if(!(('ontouchstart' in window)||navigator.maxTouchPoints>0))return;
  var wl=null;
  function go(){
    var de=document.documentElement;
    try{ if(!document.fullscreenElement&&de.requestFullscreen) de.requestFullscreen({navigationUI:'hide'}).then(function(){
      try{ screen.orientation&&screen.orientation.lock&&screen.orientation.lock('landscape').catch(function(){}); }catch(e){}
    }).catch(function(){}); }catch(e){}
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
const WP = [{ dmg: 45, rate: 0.55, rng: 2.6 }, { dmg: 25, rate: 0.2, rng: 120 },
            { dmg: 30, rate: 0.1, rng: 150 }, { dmg: 110, rate: 1.3, rng: 250 }];
const MUL = { head: 4, body: 1, legs: 0.75 };
const BUY_S = 15, LIVE_S = 115, END_S = 6, OVER_S = 8, BOMB_S = 40, PLANT_S = 3, WIN_R = 13, MAX_R = 24, BOOM_R = 40;
const players = new Map(); let nextId = 1;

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
    v.d++; p.k++; v.use = false; v.prog = 0;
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
    if (full) { p.k = 0; p.d = 0; }
    p.hp = 100; p.use = false; p.prog = 0; p.guard = false; p.defuse = false;
    const a = sp[p.team];
    if (p.bot) { botRound(p, a.length ? a[ix[p.team]++ % a.length] : -1); return; }
    send(p.ws, { t: 'round', team: p.team, sp: a.length ? a[ix[p.team]++ % a.length] : -1,
                 ph: G.ph, full, swap: !!o.swap, g: gstate() });
  });
}
function roundEnd(w, why) {
  if (G.ph !== 'live') return;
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
  G.b = { s: 'planted', x: p.x, y: p.y, z: p.z, t: BOMB_S, site: s.n };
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
function botsTick(dt) {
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
      b.fire = 0.2 + Math.random() * 0.2;
      const d = Math.hypot(t.x - b.x, t.z - b.z), hit = Math.random() < D.acc * Math.max(0.25, 1 - d / 90);
      const to = { x: t.x + (hit ? 0 : (Math.random() - 0.5) * 3), y: t.y + 1.2 + (hit ? 0 : (Math.random() - 0.5) * 2), z: t.z + (hit ? 0 : (Math.random() - 0.5) * 3) };
      all({ t: 'bs', id: b.id, x: r1(to.x), y: r1(to.y), z: r1(to.z) });
      if (hit) { const hs = Math.random() < D.hs; damage(b, t, Math.round(30 * (hs ? MUL.head : MUL.body)), 'Rifle', hs); }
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
              hp: 100, arm: 0, k: 0, d: 0, lastShot: 0, use: false, kit: false, prog: 0 };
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
        G.bd = [0, 1, 2].includes(m.d) ? m.d : 1; lobbyMsg();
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
      damage(p, v, Math.round(w.dmg * MUL[m.part]), ['Faca', 'Pistola', 'Rifle', 'Sniper'][m.w], m.part === 'head');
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
    ({ id: p.id, n: p.name, tm: p.team, x: p.x, y: p.y, z: p.z, yaw: p.yaw, hp: p.hp, arm: p.arm, k: p.k, d: p.d })) });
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
