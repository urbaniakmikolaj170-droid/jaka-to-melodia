// Logika gry (bez zależności) – czas przekazywany z serwera, dzięki czemu łatwo ją testować.
const crypto = require('crypto');
const ROUND_MS = 10000;
const pts = ms => Math.max(1, Math.min(10, 11 - Math.ceil(Math.max(ms, 1) / 1000)));
function shuffle(n) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const clean = (s, d) => String(s ?? '').trim().slice(0, 30) || d;
function createRoom(cfg, code) {
  const teams = [0, 1].map(t => ({
    name: clean(cfg.teams?.[t]?.name, `Drużyna ${t + 1}`),
    players: [0, 1, 2, 3].map(p => ({ name: clean(cfg.teams?.[t]?.players?.[p], `Gracz ${p + 1}`), score: 0 }))
  }));
  const n = Math.max(0, Math.min(500, cfg.songCount | 0));
  return { code, hostToken: crypto.randomBytes(16).toString('hex'), teams, songCount: n,
    order: shuffle(n), pos: 0, roundNo: 0, round: null, last: null, finished: false };
}
const total = (room, t) => room.teams[t].players.reduce((s, p) => s + p.score, 0);
const err = e => ({ error: e });
function startRound(room) {
  if (room.finished) return err('finished');
  if (room.round && room.round.state !== 'settled') return err('round_active');
  if (room.pos >= room.order.length) return err('exhausted');
  room.roundNo++;
  room.round = { state: 'loading', song: room.order[room.pos++], t0: null, tried: [], answering: null };
  room.last = null;
  return { song: room.round.song };
}
function reshuffle(room) {
  if (room.round && room.round.state !== 'settled') return err('round_active');
  room.order = shuffle(room.songCount); room.pos = 0; return {};
}
function begin(room, now) {
  const r = room.round; if (!r || r.state !== 'loading') return err('bad_state');
  r.state = 'playing'; r.t0 = now; return {};
}
function remaining(room, now) {
  const r = room.round; return r && r.state === 'playing' ? Math.max(0, ROUND_MS - (now - r.t0)) : 0;
}
function buzz(room, team, now) {
  const r = room.round;
  if (!r || r.state !== 'playing') return err('not_playing');
  if (r.tried.includes(team)) return err('already_tried');
  const elapsed = now - r.t0;
  if (elapsed > ROUND_MS) return err('too_late');
  r.state = 'answering'; r.answering = { team, pts: pts(elapsed), at: now };
  return { team, pts: r.answering.pts };
}
function judge(room, correct, player, now) {
  const r = room.round; if (!r || r.state !== 'answering') return err('bad_state');
  const { team, pts: p, at } = r.answering;
  if (correct) {
    if (!Number.isInteger(player) || player < 0 || player > 3) return err('no_player');
    room.teams[team].players[player].score += p;
    r.state = 'settled'; r.answering = null;
    room.last = { kind: 'correct', team, player, pts: p }; return { settled: true };
  }
  r.tried.push(team); r.answering = null;
  if (r.tried.length >= 2) { r.state = 'settled'; room.last = { kind: 'wrong', team, final: true }; return { settled: true }; }
  r.state = 'playing'; r.t0 += now - at; // zegar stoi, gdy drużyna odpowiada
  room.last = { kind: 'wrong', team, final: false, second: 1 - team };
  return { settled: false, second: 1 - team };
}
function timeout(room, now) {
  const r = room.round;
  if (!r || r.state !== 'playing' || now - r.t0 < ROUND_MS) return err('not_yet');
  r.state = 'settled'; room.last = { kind: 'timeout' }; return {};
}
function abort(room, kind = 'aborted') {
  const r = room.round; if (!r || r.state === 'settled') return err('bad_state');
  r.state = 'settled'; r.answering = null; room.last = { kind }; return {};
}
function reset(room) {
  room.teams.forEach(t => t.players.forEach(p => (p.score = 0)));
  room.order = shuffle(room.songCount); room.pos = 0; room.roundNo = 0; room.round = null; room.last = null; room.finished = false;
}
function snapshot(room, now) {
  const r = room.round;
  return { code: room.code, roundNo: room.roundNo, finished: room.finished, left: room.order.length - room.pos,
    state: r ? r.state : 'idle', answering: r?.answering ? { team: r.answering.team, pts: r.answering.pts } : null,
    tried: r ? r.tried : [], last: room.last, remaining: remaining(room, now),
    teams: room.teams.map((t, i) => ({ name: t.name, total: total(room, i), players: t.players })) };
}
module.exports = { ROUND_MS, pts, createRoom, startRound, reshuffle, begin, buzz, judge, timeout, abort, reset, snapshot, remaining };
