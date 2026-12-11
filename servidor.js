#!/usr/bin/env node
// =====================================================================
// DISTRITO SOMBRIO — servidor multiplayer (Node.js, sem dependências)
//
//   Coloque este arquivo na MESMA pasta de "Distrito Sombrio.html" e rode:
//       node servidor.js            (porta 8080)
//       node servidor.js 3000       (outra porta)
//   Depois abra no navegador de cada jogador o endereço mostrado no terminal
//   (ex.: http://192.168.0.10:8080). Todos na mesma rede Wi-Fi.
//
//   No Render (render.com): Start Command "node servidor.js". A porta vem da
//   variável PORT do Render e o link fica https://SEU-SERVICO.onrender.com
//
// O servidor é a autoridade: roda a simulação da partida (as mesmas regras do
// arquivo HTML, lidas do trecho COMPARTILHADO), recebe apenas as intenções dos
// jogadores (direção, correr, agachar, toques de ação/ataque/poder/soltar) e
// decide ataques, reparos, testes de habilidade, capturas, resgates e o estado
// de janelas, paletes, geradores, ganchos, armários e portões.
// =====================================================================
'use strict';
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');

const PORTA = +(process.env.PORT || process.argv[2] || 8080);
const HZ = 60, ENVIO_CADA = 3;            // simulação a 60 Hz, estado enviado a 20 Hz
const MAX_JOG = 6, ESPERA_CARREGAR = 20000, VOLTA_SALA = 6000;

// ------------------------------------------------------------ código do jogo
function achaHtml() {
  const pref = path.join(__dirname, 'Distrito Sombrio.html');
  if (fs.existsSync(pref)) return pref;
  for (const f of fs.readdirSync(__dirname)) if (/\.html?$/i.test(f)) {
    const p = path.join(__dirname, f);
    if (fs.readFileSync(p, 'utf8').includes('/*<<COMPARTILHADO*/')) return p;
  }
  return null;
}
const ARQ = achaHtml();
if (!ARQ) { console.error('\n  Não encontrei "Distrito Sombrio.html" na pasta ' + __dirname + '.\n  Coloque o servidor.js e o HTML na mesma pasta.\n'); process.exit(1); }
const HTML = fs.readFileSync(ARQ);
const fonte = HTML.toString('utf8');
const i0 = fonte.indexOf('/*<<COMPARTILHADO*/'), i1 = fonte.indexOf('/*COMPARTILHADO>>*/');
if (i0 < 0 || i1 < i0) { console.error('O HTML não tem o trecho COMPARTILHADO. Use a versão do jogo que acompanha este servidor.'); process.exit(1); }
const SCRIPT = new vm.Script(fonte.slice(i0, i1) + '\n;({ Servidor, rodaBots, E, SOBREVIVENTES, ASSASSINOS, hashMapa });', { filename: 'regras-compartilhadas.js' });
// cada sala tem o próprio "mundo" (a grade do mapa é global dentro do código)
const novoMundo = () => SCRIPT.runInContext(vm.createContext({ console }));
const W0 = novoMundo();
const N_SOB = W0.SOBREVIVENTES.length, N_ASS = W0.ASSASSINOS.length;

// ------------------------------------------------------------ WebSocket (RFC 6455) mínimo
class Conexao {
  constructor(sock) {
    this.sock = sock; this.buf = Buffer.alloc(0); this.frag = null; this.aberta = true; this.saiu = false;
    this.cota = 0; this.cotaT = Date.now();
    sock.on('data', d => this.dados(d));
    sock.on('close', () => this.fechou());
    sock.on('error', () => this.fechou());
    this.jog = { id: proxId++, con: this, nome: '', papel: 0, ch: 0, sala: null, ator: -1, pronto: false, completo: false, rtt: 0, ultIn: 0 };
  }
  dados(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    if (this.buf.length > 1 << 20) return this.fecha();
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      const fin = b[0] & 0x80, op = b[0] & 0x0f, mascara = b[1] & 0x80;
      let len = b[1] & 0x7f, p = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); p = 4; }
      else if (len === 127) { if (b.length < 10) return; if (b.readUInt32BE(2)) return this.fecha(); len = b.readUInt32BE(6); p = 10; }
      if (len > 65536 || !mascara) return this.fecha();
      if (b.length < p + 4 + len) return;
      const mk = b.subarray(p, p + 4); p += 4;
      const pl = Buffer.from(b.subarray(p, p + len));
      for (let i = 0; i < len; i++) pl[i] ^= mk[i & 3];
      this.buf = b.subarray(p + len);
      if (op === 8) return this.fecha();
      if (op === 9) { this.quadro(0x8A, pl); continue; }
      if (op === 10) continue;
      if (op === 0) { if (this.frag) { this.frag.push(pl); if (fin) { const m = Buffer.concat(this.frag); this.frag = null; this.texto(m); } } continue; }
      if (op === 1) { if (fin) this.texto(pl); else this.frag = [pl]; }
    }
  }
  texto(b) {
    const agora = Date.now();
    if (agora - this.cotaT > 1000) { this.cotaT = agora; this.cota = 0; }
    if (++this.cota > 240) return this.fecha(); // excesso de mensagens
    let m; try { m = JSON.parse(b.toString('utf8')); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    try { recebe(this.jog, m); } catch (e) { console.error('Erro ao tratar mensagem', m.t, e); }
  }
  quadro(b0, pl) {
    if (!this.aberta || this.sock.destroyed) return;
    const n = pl.length; let h;
    if (n < 126) h = Buffer.from([b0, n]);
    else if (n < 65536) { h = Buffer.alloc(4); h[0] = b0; h[1] = 126; h.writeUInt16BE(n, 2); }
    else { h = Buffer.alloc(10); h[0] = b0; h[1] = 127; h.writeUInt32BE(0, 2); h.writeUInt32BE(n, 6); }
    this.sock.write(Buffer.concat([h, pl]));
  }
  envia(o) { this.quadro(0x81, Buffer.from(typeof o === 'string' ? o : JSON.stringify(o), 'utf8')); }
  get atrasada() { return this.sock.writableLength > 256 * 1024; }
  fecha() {
    if (this.aberta) { this.aberta = false; try { this.sock.write(Buffer.from([0x88, 0])); this.sock.end(); } catch (e) { } setTimeout(() => this.sock.destroy(), 1000); }
    this.fechou();
  }
  fechou() { if (this.saiu) return; this.saiu = true; this.aberta = false; saiDaSala(this.jog, 'desconectou'); }
}

// ------------------------------------------------------------ salas
let proxId = 1;
const salas = new Map();
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function novoCodigo() { let c; do { c = ''; for (let i = 0; i < 4; i++) c += LETRAS[crypto.randomInt(LETRAS.length)]; } while (salas.has(c)); return c; }
const limpaNome = (n, id) => (String(n || '').replace(/[\u0000-\u001f<>&"'`\\]/g, '').trim().slice(0, 14)) || 'Jogador ' + id;
const num = (v, a, b) => Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : 0;
const r2 = v => Math.round(v * 100) / 100;

class Sala {
  constructor() { this.cod = novoCodigo(); this.jog = []; this.dif = 1; this.fase = 'sala'; this.W = null; this.sv = null; salas.set(this.cod, this); }
  get host() { return this.jog[0]; }
  enviaSala() {
    const jog = this.jog.map(j => ({ id: j.id, nome: j.nome, papel: j.papel, ch: j.ch, host: j === this.host }));
    for (const j of this.jog) j.con.envia({ t: 'sala', codigo: this.cod, voce: j.id, dif: this.dif, fase: this.fase, jog });
  }
  aviso(msg, exceto) { for (const j of this.jog) if (j !== exceto) j.con.envia({ t: 'aviso', msg }); }
  entra(j) {
    j.sala = this; j.pronto = false; j.ator = -1;
    const usados = this.jog.filter(o => o.papel === 0).map(o => o.ch);
    const livre = [...Array(N_SOB).keys()].find(c => !usados.includes(c));
    if (livre !== undefined) { j.papel = 0; j.ch = livre; } else { j.papel = 1; j.ch = 0; }
    this.jog.push(j); this.enviaSala();
  }
  escolhe(j, papel, ch) {
    if (this.fase !== 'sala') return;
    papel = papel === 1 ? 1 : 0; ch = Math.floor(num(ch, 0, (papel ? N_ASS : N_SOB) - 1));
    const outro = this.jog.find(o => o !== j && o.papel === papel && (papel === 1 || o.ch === ch));
    if (outro) { j.con.envia({ t: 'erro', msg: papel === 1 ? outro.nome + ' já é o assassino' : outro.nome + ' já escolheu esse personagem' }); this.enviaSala(); return; }
    if (papel === 0 && this.jog.filter(o => o !== j && o.papel === 0).length >= N_SOB) { j.con.envia({ t: 'erro', msg: 'Já há 5 sobreviventes humanos' }); return; }
    j.papel = papel; j.ch = ch; this.enviaSala();
  }
  inicia(quem) {
    if (this.fase !== 'sala') return;
    if (quem !== this.host) return quem.con.envia({ t: 'erro', msg: 'Só o anfitrião inicia a partida' });
    const W = this.W = novoMundo();
    const humS = this.jog.filter(j => j.papel === 0), humK = this.jog.find(j => j.papel === 1);
    const usados = humS.map(j => j.ch);
    const livres = [...Array(N_SOB).keys()].filter(c => !usados.includes(c)).sort(() => Math.random() - 0.5);
    const sobs = humS.map(j => j.ch); while (sobs.length < 5) sobs.push(livres.shift());
    humS.forEach((j, i) => j.ator = i);
    if (humK) humK.ator = 5;
    const cfg = { seed: crypto.randomInt(1, 2 ** 31 - 1), sobs, assassino: humK ? humK.ch : crypto.randomInt(N_ASS), humanos: this.jog.map(j => j.ator), dif: this.dif };
    this.sv = new W.Servidor(cfg); const hash = W.hashMapa();
    for (const j of this.jog) { const a = this.sv.atores[j.ator]; a.in.fila = 0; a.lat = 0.03; j.pronto = false; j.completo = false; j.ultIn = Date.now(); }
    const nomes = {}; for (const j of this.jog) nomes[j.ator] = j.nome;
    this.fase = 'carregando'; this.tCarrega = Date.now(); this.acc = 0; this.passos = 0; this.ult = {}; this.fimT = 0;
    this.enviaSala();
    for (const j of this.jog) j.con.envia({ t: 'inicio', cfg, ator: j.ator, nomes, hash });
    console.log(`[${this.cod}] partida iniciada: ${this.jog.map(j => j.nome + (j.papel ? ' (assassino)' : '')).join(', ')} · semente ${cfg.seed}`);
  }
  // um jogador saiu no meio da partida: um bot assume o personagem
  viraBot(j) {
    if (!this.sv || j.ator < 0) return;
    const a = this.sv.atores[j.ator];
    Object.assign(a.in, { mx: 0, mz: 0, corre: false, agacha: false, acao: false, atk: false, atkSeg: false, poder: false, soltar: false, fila: 0 });
    a.bot = { rp: 0, pensa: 0, kt: -99 };
  }
  sai(j, motivo) {
    const i = this.jog.indexOf(j); if (i < 0) return;
    this.jog.splice(i, 1); j.sala = null;
    if (this.fase !== 'sala') this.viraBot(j);
    if (!this.jog.length) { salas.delete(this.cod); console.log(`[${this.cod}] sala fechada`); return; }
    this.aviso(j.nome + (motivo === 'desconectou' ? ' desconectou' : ' saiu') + (this.fase !== 'sala' ? ' — um bot assumiu' : ''));
    this.enviaSala();
  }
  tick(dt) {
    const agora = Date.now();
    if (this.fase === 'carregando') {
      if (this.jog.every(j => j.pronto) || agora - this.tCarrega > ESPERA_CARREGAR) { this.fase = 'jogo'; this.acc = 0; }
      else return;
    }
    if (this.fase !== 'jogo') return;
    const sv = this.sv, W = this.W;
    for (const j of this.jog) if (agora - j.ultIn > 700) { const i = sv.atores[j.ator].in; i.mx = i.mz = 0; i.atkSeg = false; } // sem notícias: para
    this.acc += dt; let n = 0;
    while (this.acc >= 1 / HZ && n < 12) {
      W.rodaBots(sv, 1 / HZ); sv.passo(1 / HZ);
      this.acc -= 1 / HZ; n++;
      if (++this.passos % ENVIO_CADA === 0) this.transmite();
    }
    if (this.acc > 0.25) this.acc = 0;
    if (sv.fim && !this.fimT) {
      this.fimT = agora; this.transmite();
      console.log(`[${this.cod}] fim: ${sv.fim.fugiram} fugiram, ${sv.fim.mortos} sacrificados`);
    }
    if (this.fimT && agora - this.fimT > VOLTA_SALA) {
      this.fase = 'sala'; this.sv = null; this.W = null;
      for (const j of this.jog) { j.ator = -1; j.pronto = false; }
      this.enviaSala();
    }
  }
  transmite() {
    const sv = this.sv, s = sv.serializa(false);
    s.ev = sv.ev.splice(0);
    const completo = JSON.stringify(s);
    for (const k of ['g', 'p', 'j', 'o', 'm', 'h']) { const str = JSON.stringify(s[k]); if (str === this.ult[k]) delete s[k]; else this.ult[k] = str; }
    const base = JSON.stringify(s).slice(1), baseC = completo.slice(1);
    let marcas = null;
    for (const j of this.jog) {
      if (!j.pronto) continue;
      if (j.con.atrasada) { j.completo = false; continue; } // conexão lenta: pula e manda tudo depois
      const a = sv.atores[j.ator];
      let cab = `{"t":"est","sq":${a.in.seq | 0},"se":${r2(Math.max(0, sv.t - (a.in.seqT || 0)))},`;
      if (a.k) {
        if (!marcas) marcas = `"mc":${JSON.stringify(sv.marcas.map(m => [r2(m.x), r2(m.y), r2(m.z), r2(m.t), r2(m.r)]))},"sa":${JSON.stringify(sv.sangue.map(m => [r2(m.x), r2(m.y), r2(m.z), r2(m.t)]))},"ge":${JSON.stringify(sv.ger.map(g => r2(g.erro || 0)))},`; // aura dos geradores: só o assassino
        cab += marcas;
      }
      j.con.envia(cab + (j.completo ? base : baseC));
      j.completo = true;
    }
  }
}

function saiDaSala(j, motivo) { if (j.sala) j.sala.sai(j, motivo); }

// ------------------------------------------------------------ mensagens dos jogadores
function recebe(j, m) {
  const S = j.sala;
  switch (m.t) {
    case 'criar': {
      if (S) S.sai(j);
      j.nome = limpaNome(m.nome, j.id);
      const s = new Sala(); s.entra(j);
      console.log(`[${s.cod}] sala criada por ${j.nome}`);
      break;
    }
    case 'entrar': {
      const cod = String(m.sala || '').toUpperCase().trim(), s = salas.get(cod);
      if (!s) return j.con.envia({ t: 'erro', msg: 'Sala ' + cod + ' não encontrada' });
      if (s === S) return;
      if (s.fase !== 'sala') return j.con.envia({ t: 'erro', msg: 'Essa sala está no meio de uma partida. Aguarde terminar.' });
      if (s.jog.length >= MAX_JOG) return j.con.envia({ t: 'erro', msg: 'Sala cheia (6 jogadores)' });
      if (S) S.sai(j);
      j.nome = limpaNome(m.nome, j.id);
      s.aviso(j.nome + ' entrou na sala', j); s.entra(j);
      break;
    }
    case 'sair': if (S) S.sai(j, 'saiu'); j.con.envia({ t: 'saiu' }); break;
    case 'escolha': if (S) S.escolhe(j, m.papel, m.ch); break;
    case 'dif': if (S && S.fase === 'sala' && j === S.host) { S.dif = Math.floor(num(m.d, 0, 2)); S.enviaSala(); } break;
    case 'iniciar': if (S) S.inicia(j); break;
    case 'pronto': if (S && S.fase !== 'sala') j.pronto = true; break;
    case 'pong': { const r = Date.now() - num(m.c, 0, 1e15); if (r >= 0 && r < 5000) { j.rtt = j.rtt ? j.rtt * 0.7 + r * 0.3 : r; if (S && S.sv && j.ator >= 0) S.sv.atores[j.ator].lat = j.rtt / 2000; } break; }
    case 'tp': { // só para testes automáticos: DS_TESTE=1 node servidor.js
      if (!process.env.DS_TESTE || !S || !S.sv || j.ator < 0) return;
      const a = S.sv.atores[j.ator]; a.x = +m.x; a.z = +m.z; a.y = +m.y || 0; if (m.yaw !== undefined) a.yaw = +m.yaw; break;
    }
    case 'colapso': if (process.env.DS_TESTE && S && S.sv) S.sv.colapso = +m.s || 2; break;
    case 'in': {
      if (!S || S.fase !== 'jogo' || j.ator < 0) return;
      const a = S.sv.atores[j.ator]; if (a.bot) return;
      const i = a.in;
      i.mx = num(m.mx, -1, 1); i.mz = num(m.mz, -1, 1);
      i.corre = !!m.c; i.agacha = !!m.g && !a.k; i.atkSeg = !!m.s;
      i.olhar = a.k && m.o !== undefined ? num(m.o, -3.2, 3.2) : undefined; // mira do assassino (1ª pessoa)
      i.fila = Math.min(4, (i.fila || 0) + Math.floor(num(m.a, 0, 4)));
      if (m.k > 0) i.atk = true;
      if (m.p > 0) i.poder = true;
      if (m.r > 0) i.soltar = true;
      i.seq = Math.floor(num(m.n, 0, 1e9)); i.seqT = S.sv.t; j.ultIn = Date.now();
      break;
    }
  }
}

// ------------------------------------------------------------ HTTP + laço
const srv = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if ((req.method === 'GET' || req.method === 'HEAD') && (url === '/' || url === '/index.html' || url === '/jogo')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(HTML); return;
  }
  if (url === '/estado') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ salas: [...salas.values()].map(s => ({ codigo: s.cod, fase: s.fase, jogadores: s.jog.length })) })); return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Não encontrado');
});
srv.on('upgrade', (req, sock, head) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') { sock.destroy(); return; }
  const aceite = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + aceite + '\r\n\r\n');
  sock.setNoDelay(true);
  const c = new Conexao(sock);
  if (head && head.length) c.dados(head);
});

let ultT = process.hrtime.bigint();
setInterval(() => {
  const agora = process.hrtime.bigint(); const dt = Math.min(0.25, Number(agora - ultT) / 1e9); ultT = agora;
  for (const s of [...salas.values()]) { try { s.tick(dt); } catch (e) { console.error(`[${s.cod}] erro na simulação`, e); s.aviso('Erro no servidor; partida encerrada.'); s.fase = 'sala'; s.sv = null; s.enviaSala(); } }
}, 4);
setInterval(() => {
  const c = Date.now();
  for (const s of salas.values()) for (const j of s.jog) j.con.envia({ t: 'ping', c, rtt: Math.round(j.rtt) });
}, 1000);

srv.listen(PORTA, '0.0.0.0', () => {
  const ips = [];
  for (const l of Object.values(os.networkInterfaces())) for (const e of l || []) if (e.family === 'IPv4' || e.family === 4) if (!e.internal) ips.push(e.address);
  console.log('\n  DISTRITO SOMBRIO — servidor multiplayer');
  console.log('  Jogo: ' + path.basename(ARQ));
  if (process.env.RENDER_EXTERNAL_URL) { console.log('\n  Rodando no Render. Link do jogo: ' + process.env.RENDER_EXTERNAL_URL + '\n'); return; }
  console.log('\n  Abra no navegador de cada jogador (mesma rede Wi-Fi):');
  for (const ip of ips) console.log('     http://' + ip + ':' + PORTA);
  console.log('     http://localhost:' + PORTA + '   (neste computador)');
  console.log('\n  Ctrl+C para encerrar.\n');
});
srv.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `A porta ${PORTA} já está em uso. Rode: node servidor.js 8081` : e); process.exit(1); });
