// Logika gry (bez zależności) – czas przekazywany z serwera, dzięki czemu łatwo ją testować.
const crypto = require('crypto');
const ROUND_MS = 10000, FINAL_MS = 30000, FINAL_N = 7;
const pts = ms => Math.max(1, Math.min(10, 11 - Math.ceil(Math.max(ms, 1) / 1000)));
function shuffle(n) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const clean = (s, d) => String(s ?? '').trim().slice(0, 30) || d;
function createRoom(cfg, code) {
  const size = Math.max(1, Math.min(5, (cfg.size | 0) || 4));
  const teams = [0, 1].map(t => ({
    name: clean(cfg.teams?.[t]?.name, `Drużyna ${t + 1}`),
    players: Array.from({ length: size }, (_, p) => ({ name: clean(cfg.teams?.[t]?.players?.[p], `Gracz ${p + 1}`), score: 0 }))
  }));
  const n = Math.max(0, Math.min(500, cfg.songCount | 0));
  return { size, code, hostToken: crypto.randomBytes(16).toString('hex'), teams, songCount: n,
    order: shuffle(n), pos: 0, roundNo: 0, round: null, last: null, finished: false,
    finalCount: Math.max(0, Math.min(200, cfg.finalCount | 0)), phase: 'teams', fin: null };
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
  const reveal = Math.max(0, ROUND_MS - (at - r.t0)); // ile z 10 s zostało w chwili zgłoszenia
  if (correct) {
    if (!Number.isInteger(player) || player < 0 || player >= room.size) return err('no_player');
    room.teams[team].players[player].score += p;
    r.state = 'settled'; r.answering = null;
    room.last = { kind: 'correct', team, player, pts: p }; return { settled: true, reveal };
  }
  r.tried.push(team); r.answering = null;
  if (r.tried.length >= 2) { r.state = 'settled'; room.last = { kind: 'wrong', team, final: true }; return { settled: true, reveal }; }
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
  room.phase = 'teams'; room.fin = null;
}
const usedNow = (r, now) => (r.state === 'running' ? r.used + (now - r.runAt) : r.used);
function teamsEnd(room) {
  if (room.phase !== 'teams') return err('bad_phase');
  if (room.round && room.round.state !== 'settled') abort(room);
  room.phase = 'teamsEnd'; return {};
}
function finalStart(room, a, b) {
  if (room.phase !== 'teamsEnd') return err('bad_phase');
  const ok = x => Array.isArray(x) && [0, 1].includes(x[0]) && Number.isInteger(x[1]) && x[1] >= 0 && x[1] < room.size;
  if (!ok(a) || !ok(b) || (a[0] === b[0] && a[1] === b[1])) return err('bad_players');
  if (room.finalCount < FINAL_N) return err('few_songs');
  const mk = () => ({ state: 'ready', ok: Array(FINAL_N).fill(false), cur: 0, used: 0, runAt: null });
  room.phase = 'final';
  room.fin = { players: [a, b], order: shuffle(room.finalCount).slice(0, FINAL_N), turn: 0, res: [mk(), mk()] };
  return {};
}
const fCur = room => (room.phase === 'final' && room.fin ? room.fin.res[room.fin.turn] : null);
function fGo(room) {
  const r = fCur(room); if (!r || r.state !== 'ready') return err('bad_state');
  r.state = 'loading'; r.cur = 0; return { play: room.fin.order[0] };
}
function fBegan(room, now) {
  const r = fCur(room); if (!r || r.state !== 'loading') return err('bad_state');
  r.state = 'running'; r.runAt = now; return {};
}
function fError(room) {
  const r = fCur(room); if (!r || r.state !== 'loading') return err('bad_state');
  r.state = 'stopped'; return {};
}
function fStop(room, now) {
  const r = fCur(room); if (!r || !['running', 'loading'].includes(r.state)) return err('bad_state');
  r.used = Math.min(FINAL_MS, usedNow(r, now));
  r.state = r.used >= FINAL_MS ? 'done' : 'stopped'; return {};
}
function fAnswer(room, correct, next, now) {
  const r = fCur(room); if (!r || r.state !== 'stopped') return err('bad_state');
  if (correct) {
    r.ok[r.cur] = true;
    if (r.ok.every(Boolean)) { r.state = 'done'; return { done: true }; }
    for (let i = 1; i <= FINAL_N; i++) { const k = (r.cur + i) % FINAL_N; if (!r.ok[k]) { r.cur = k; break; } }
  } else {
    if (!Number.isInteger(next) || next < 0 || next >= FINAL_N || r.ok[next]) return err('bad_next');
    r.cur = next;
  }
  r.state = 'loading'; return { play: room.fin.order[r.cur] };
}
function fTimeout(room, now) {
  const r = fCur(room);
  if (!r || r.state !== 'running' || usedNow(r, now) < FINAL_MS) return err('not_yet');
  r.used = FINAL_MS; r.state = 'done'; return {};
}
function fEnd(room) {
  const r = fCur(room); if (!r || !['stopped', 'ready'].includes(r.state)) return err('bad_state');
  r.state = 'done'; return {};
}
function fNext(room) {
  const r = fCur(room); if (!r || r.state !== 'done') return err('bad_state');
  if (room.fin.turn === 0) room.fin.turn = 1; else { room.phase = 'end'; room.finished = true; }
  return {};
}
function snapshot(room, now) {
  const r = room.round, f = room.fin;
  return { phase: room.phase,
    fin: f && { turn: f.turn, players: f.players.map(([t, p]) => ({ team: room.teams[t].name, name: room.teams[t].players[p].name })),
      res: f.res.map(x => ({ state: x.state, ok: x.ok, cur: x.cur, used: usedNow(x, now) })) }, code: room.code, roundNo: room.roundNo, finished: room.finished, left: room.order.length - room.pos,
    state: r ? r.state : 'idle', answering: r?.answering ? { team: r.answering.team, pts: r.answering.pts } : null,
    tried: r ? r.tried : [], last: room.last, remaining: remaining(room, now),
    teams: room.teams.map((t, i) => ({ name: t.name, total: total(room, i), players: t.players })) };
}
module.exports = { FINAL_MS, FINAL_N, teamsEnd, finalStart, fGo, fBegan, fError, fStop, fAnswer, fTimeout, fEnd, fNext, usedNow, fCur, ROUND_MS, pts, createRoom, startRound, reshuffle, begin, buzz, judge, timeout, abort, reset, snapshot, remaining };
