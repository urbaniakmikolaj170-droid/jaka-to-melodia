const path = require('path'), http = require('http'), crypto = require('crypto');
const express = require('express'), { Server } = require('socket.io'), QRCode = require('qrcode');
const E = require('./engine');
const app = express(), server = http.createServer(app), io = new Server(server);
const rooms = new Map(), now = () => Date.now();
app.get('/health', (_, r) => r.send('ok'));
app.get('/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 300);
  res.type('svg').send(await QRCode.toString(text, { type: 'svg', margin: 1, width: 300 }));
});
app.set('trust proxy', 1);
const hits = new Map(), dec = t => t.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
app.get('/api/search', async (req, res) => {
  const t = Date.now(), h = (hits.get(req.ip) || []).filter(x => t - x < 60000);
  if (h.length >= 20) return res.status(429).json({ error: 'rate' });
  h.push(t); hits.set(req.ip, h);
  const key = process.env.YT_API_KEY;
  if (!key) return res.status(503).json({ error: 'no_key' });
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json({ items: [] });
  try {
    const u = new URL('https://www.googleapis.com/youtube/v3/search');
    Object.entries({ part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: '10', q, key }).forEach(([k, v]) => u.searchParams.set(k, v));
    const r = await fetch(u), j = await r.json();
    if (!r.ok) return res.status(502).json({ error: 'api', message: j.error?.message || 'błąd YouTube API' });
    res.json({ items: (j.items || []).filter(i => i.id?.videoId).map(i => ({ id: i.id.videoId, title: dec(i.snippet.title), artist: dec(i.snippet.channelTitle), thumb: i.snippet.thumbnails?.default?.url })) });
  } catch (e) { res.status(502).json({ error: 'api', message: 'Brak połączenia z YouTube' }); }
});
setInterval(() => hits.clear(), 3600000);
app.get('/p', (_, r) => r.sendFile(path.join(__dirname, 'public/phone.html')));
app.use(express.static(path.join(__dirname, 'public')));

const newCode = () => { let c; do c = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); while (rooms.has(c)); return c; };
const timers = new Map();
function broadcast(room) {
  const s = E.snapshot(room, now());
  s.connected = [0, 1].map(t => !!room.phones?.[t]);
  io.to(room.code).emit('state', s);
}
function schedule(room) {
  clearTimeout(timers.get(room.code));
  const fr = E.fCur(room);
  if (fr?.state === 'running') {
    timers.set(room.code, setTimeout(() => {
      if (!E.fTimeout(room, now()).error) { io.to(room.code + ':host').emit('cmd', { type: 'pause' }); broadcast(room); }
    }, E.FINAL_MS - E.usedNow(fr, now()) + 30));
    return;
  }
  if (room.round?.state !== 'playing') return;
  timers.set(room.code, setTimeout(() => {
    if (!E.timeout(room, now()).error) { io.to(room.code + ':host').emit('cmd', { type: 'pause' }); broadcast(room); }
  }, E.remaining(room, now()) + 30));
}
const touch = room => { schedule(room); broadcast(room); };
function hostOf(socket) { const r = rooms.get(socket.data.hostRoom); return r && !r.finished ? r : null; }

io.on('connection', socket => {
  socket.on('host:create', (cfg, ack) => {
    if (!cfg || !(cfg.songCount > 0)) return ack?.({ error: 'Dodaj przynajmniej jeden utwór do gry.' });
    if (!(cfg.finalCount >= E.FINAL_N)) return ack?.({ error: 'Dodaj przynajmniej 7 utworów do finału.' });
    const room = E.createRoom(cfg, newCode()); room.phones = {};
    rooms.set(room.code, room); socket.data.hostRoom = room.code;
    socket.join(room.code); socket.join(room.code + ':host');
    ack?.({ code: room.code, hostToken: room.hostToken });
    broadcast(room);
  });
  socket.on('host:resume', ({ code, hostToken } = {}, ack) => {
    const room = rooms.get(code);
    if (!room || room.hostToken !== hostToken) return ack?.({ error: 'Nie ma takiego pokoju.' });
    socket.data.hostRoom = code; socket.join(code); socket.join(code + ':host');
    ack?.({ ok: true, songCount: room.songCount }); broadcast(room);
  });
  const hostCmd = (ev, fn) => socket.on(ev, (arg, ack) => {
    const room = hostOf(socket); if (!room) return ack?.({ error: 'no_room' });
    const res = fn(room, arg) || {}; ack?.(res); touch(room);
  });
  hostCmd('host:start', room => {
    const r = E.startRound(room);
    if (!r.error) io.to(room.code + ':host').emit('cmd', { type: 'play', index: r.song });
    return r;
  });
  hostCmd('host:began', room => E.begin(room, now()));          // audio faktycznie gra
  hostCmd('host:error', room => E.abort(room, 'error'));        // błąd odtwarzania
  hostCmd('host:stop', room => { const r = E.abort(room, 'stopped'); if (!r.error) io.to(room.code + ':host').emit('cmd', { type: 'pause' }); return r; });
  hostCmd('host:judge', (room, { correct, player } = {}) => {
    const r = E.judge(room, !!correct, player, now());
    if (!r.error) {
      if (r.reveal !== undefined) io.to(room.code + ':host').emit('cmd', { type: 'resume', stopAfter: r.reveal }); // dograj do końca 10 s
      else io.to(room.code + ':host').emit('cmd', { type: r.settled ? 'pause' : 'resume' });
    }
    return r;
  });
  const H = room => io.to(room.code + ':host'), pauseH = room => H(room).emit('cmd', { type: 'pause' });
  const playF = (room, r) => { if (r.play !== undefined) H(room).emit('cmd', { type: 'play', index: r.play, final: true }); };
  hostCmd('host:teamsEnd', room => { const r = E.teamsEnd(room); if (!r.error) pauseH(room); return r; });
  hostCmd('host:finalStart', (room, { a, b } = {}) => E.finalStart(room, a, b));
  hostCmd('host:fGo', room => { const r = E.fGo(room); playF(room, r); return r; });
  hostCmd('host:fBegan', room => E.fBegan(room, now()));
  hostCmd('host:fError', room => E.fError(room));
  hostCmd('host:fStop', room => { const r = E.fStop(room, now()); if (!r.error) pauseH(room); return r; });
  hostCmd('host:fAnswer', (room, { correct, next } = {}) => { const r = E.fAnswer(room, !!correct, next, now()); playF(room, r); if (r.done) pauseH(room); return r; });
  hostCmd('host:fEnd', room => E.fEnd(room));
  hostCmd('host:fNext', room => { const r = E.fNext(room); pauseH(room); return r; });
  hostCmd('host:reshuffle', room => E.reshuffle(room));
  hostCmd('host:reset', room => { E.reset(room); io.to(room.code + ':host').emit('cmd', { type: 'pause' }); });
  hostCmd('host:finish', room => { room.finished = true; io.to(room.code + ':host').emit('cmd', { type: 'pause' }); });

  socket.on('p:join', ({ code, team } = {}, ack) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room || room.finished || ![0, 1].includes(team)) return ack?.({ error: 'Pokój nie istnieje lub jest zamknięty.' });
    room.phones[team] = socket.id; socket.data.p = { code: room.code, team };
    socket.join(room.code);
    ack?.({ ok: true, team, name: room.teams[team].name });
    broadcast(room);
  });
  socket.on('p:buzz', () => {
    const p = socket.data.p, room = p && rooms.get(p.code);
    if (!room || room.phones[p.team] !== socket.id) return;
    if (room.phase === 'final') {                 // w finale telefon = przycisk STOP swojego zawodnika
      if (p.team !== room.fin.turn) return;
      if (!E.fStop(room, now()).error) { io.to(room.code + ':host').emit('cmd', { type: 'pause' }); touch(room); }
      return;
    }
    const r = E.buzz(room, p.team, now());     // czas ustala wyłącznie serwer
    if (!r.error) { io.to(room.code + ':host').emit('cmd', { type: 'pause' }); touch(room); }
  });
  socket.on('disconnect', () => {
    const p = socket.data.p, room = p && rooms.get(p.code);
    if (room && room.phones[p.team] === socket.id) { delete room.phones[p.team]; broadcast(room); }
  });
});
setInterval(() => { for (const [c, r] of rooms) if (r.finished && !io.sockets.adapter.rooms.get(c)) rooms.delete(c); }, 600000);
server.listen(process.env.PORT || 3000, () => console.log('Działa na porcie', process.env.PORT || 3000));
