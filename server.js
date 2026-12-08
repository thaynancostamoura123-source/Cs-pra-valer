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

const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const all = o => players.forEach(p => send(p.ws, o));

// G.ph: wait (menos de 2 jogadores) | buy (compra) | live (rodada) | end (fim da rodada)
const G = { ph: 'wait', t: 0, n: 1, s: { T: 0, CT: 0 }, over: false, b: { s: 'idle', x: 0, y: 0, z: 0, t: BOMB_S, site: '' } };
const list = tm => [...players.values()].filter(p => p.team === tm);
const alive = tm => list(tm).filter(p => p.hp > 0).length;
const r1 = n => Math.round(n * 10) / 10;
const gstate = () => ({ ph: G.ph, t: r1(Math.max(0, G.t)), n: G.n, s: G.s,
  b: { s: G.b.s, t: r1(Math.max(0, G.b.t)), site: G.b.site, x: G.b.x, y: G.b.y, z: G.b.z } });
const siteAt = p => MAPJ && MAPJ.sites.find(s => p.x > s.x0 - 0.3 && p.x < s.x1 + 0.3 && p.z > s.z0 - 0.3 && p.z < s.z1 + 0.3);
const shuffled = tm => { const a = [...Array(NSP[tm] || 0).keys()];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

function startRound(o) {
  o = o || {};
  const T = list('T'), C = list('CT');                   // equilibra os times
  while (T.length - C.length > 1) { const p = T.pop(); p.team = 'CT'; C.push(p); }
  while (C.length - T.length > 1) { const p = C.pop(); p.team = 'T'; T.push(p); }
  G.b = { s: 'idle', x: 0, y: 0, z: 0, t: BOMB_S, site: '' };
  const wait = players.size < 2;
  G.ph = wait ? 'wait' : 'buy'; G.t = wait ? 0 : BUY_S;
  const full = !!o.full || (!wait && G.n === 1 && !G.s.T && !G.s.CT);
  const sp = { T: shuffled('T'), CT: shuffled('CT') }, ix = { T: 0, CT: 0 };
  players.forEach(p => {
    if (full || (p.hp <= 0 && !wait)) p.arm = 0;         // quem morreu perde o colete
    if (full) { p.k = 0; p.d = 0; }
    p.hp = 100; p.use = false; p.prog = 0;
    const a = sp[p.team];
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
function afterEnd() {
  let full = false, swap = false;
  if (G.over) { G.s = { T: 0, CT: 0 }; G.n = 1; G.over = false; full = true; }
  else {
    G.n++;
    if (G.n === 13) { swap = true; players.forEach(p => { p.team = p.team === 'T' ? 'CT' : 'T'; }); G.s = { T: G.s.CT, CT: G.s.T }; }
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
let lastTick = Date.now();
function gameTick() {
  const now = Date.now(), dt = Math.min(0.2, (now - lastTick) / 1000); lastTick = now;
  if (G.ph === 'wait') { if (players.size >= 2) startRound(); return; }
  if (G.ph === 'buy') {
    if (players.size < 2) { startRound(); return; }
    G.t -= dt; if (G.t <= 0) { G.ph = 'live'; G.t = LIVE_S; } return;
  }
  if (G.ph === 'live') {
    G.t -= dt; players.forEach(p => useTick(p, dt));
    if (G.ph === 'live' && G.b.s === 'planted') { G.b.t -= dt; if (G.b.t <= 0) explode(); }
    else if (G.ph === 'live' && G.t <= 0) roundEnd('CT', 'time');
    checkElim(); return;
  }
  if (G.ph === 'end') { G.t -= dt; if (G.t <= 0) afterEnd(); }
}

wss.on('connection', ws => {
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  const nT = [...players.values()].filter(p => p.team === 'T').length;
  const nC = players.size - nT;
  const p = { ws, id: nextId++, team: nT <= nC ? 'T' : 'CT', x: 0, y: 0, z: 0, yaw: 0,
              hp: 100, arm: 0, k: 0, d: 0, lastShot: 0, use: false, kit: false, prog: 0 };
  if (G.ph === 'live' || G.ph === 'end') p.hp = 0;        // quem entra no meio da rodada espera a próxima
  p.name = 'Jogador ' + p.id;
  players.set(p.id, p);
  send(ws, { t: 'welcome', id: p.id, team: p.team, hp: p.hp,
             sp: NSP[p.team] ? Math.random() * NSP[p.team] | 0 : -1, g: gstate() });

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'st' && p.hp > 0) {                      // posição enviada pelo cliente
      if ([m.x, m.y, m.z, m.yaw].every(Number.isFinite)) { p.x = m.x; p.y = m.y; p.z = m.z; p.yaw = m.yaw; }
    } else if (m.t === 'use') {                          // começou/parou de segurar E
      p.use = !!m.on; p.kit = !!m.kit; if (!p.use) p.prog = 0;
    } else if (m.t === 'buy') {                          // colete comprado (só na fase de compra)
      if (G.ph === 'buy' && p.hp > 0 && m.a) p.arm = 100;
    } else if (m.t === 'hit') {                          // pedido de dano: o servidor valida
      const v = players.get(m.to), w = WP[m.w];
      const now = Date.now();
      if (G.ph === 'buy') return;
      if (!v || !w || p.hp <= 0 || v.hp <= 0 || v.team === p.team || !(m.part in MUL)) return;
      if (now - p.lastShot < w.rate * 700) return;       // limite de cadência
      if (Math.hypot(p.x - v.x, p.z - v.z) > w.rng + 3) return; // alcance
      p.lastShot = now;
      let dm = Math.round(w.dmg * MUL[m.part]);
      const a = Math.min(v.arm, dm * 0.5); v.arm -= a; v.hp = Math.max(0, v.hp - (dm - a));
      if (v.hp <= 0) {
        v.d++; p.k++; v.use = false; v.prog = 0;
        all({ t: 'kill', by: p.id, vic: v.id, w: ['Faca', 'Pistola', 'Rifle', 'Sniper'][m.w], hs: m.part === 'head' });
        checkElim();
      }
    }
  });
  ws.on('close', () => players.delete(p.id));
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
