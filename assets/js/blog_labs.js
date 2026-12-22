/* The interactive labs inside the essays. Each <figure class="essay-lab"> names its lab in data-lab, and its
   sliders, buttons, and readouts are plain HTML that this file finds by data-knob, data-act, and data-read.
   Every lab is a small simulation that runs in the page, and none of them loads any data. */
(function () {
  "use strict";

  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var TEAL = [94, 234, 212], AMBER = [251, 182, 94], VIOLET = [169, 156, 245], SKY = [125, 211, 252], MINT = [182, 245, 208], CORAL = [252, 129, 129], PALE = [241, 243, 246];
  var TURN = 6.283185, MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';

  /* Small deterministic generator, so every visitor starts from the same layouts. */
  function generator(seed) {
    var state = seed >>> 0;
    return function () {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function normal(random) { return Math.sqrt(-2 * Math.log(1 - random() * 0.99999)) * Math.cos(TURN * random()); }
  function rgba(color, alpha) { return "rgba(" + Math.round(color[0]) + "," + Math.round(color[1]) + "," + Math.round(color[2]) + "," + Math.max(0, Math.min(1, alpha)).toFixed(3) + ")"; }
  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function blend(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  /* A color along a list of colors, for t from 0 to 1. */
  function ramp(colors, t) {
    var at = clamp(t, 0, 0.9999) * (colors.length - 1), k = Math.floor(at);
    return blend(colors[k], colors[k + 1], at - k);
  }

  /* A soft light, painted once for each family of close colors and stamped wherever it is needed. */
  var sprites = {};
  function glow(context, x, y, radius, color, alpha) {
    var key = color.map(function (value) { return Math.round(value / 24); }).join(), made = sprites[key];
    if (!made) {
      made = sprites[key] = document.createElement("canvas");
      made.width = made.height = 64;
      var brush = made.getContext("2d"), wash = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
      wash.addColorStop(0, rgba(color, 1)); wash.addColorStop(0.22, rgba(color, 0.5)); wash.addColorStop(0.55, rgba(color, 0.12)); wash.addColorStop(1, rgba(color, 0));
      brush.fillStyle = wash; brush.fillRect(0, 0, 64, 64);
    }
    context.globalAlpha = clamp(alpha, 0, 1);
    context.drawImage(made, x - radius, y - radius, 2 * radius, 2 * radius);
    context.globalAlpha = 1;
  }
  function dot(path, x, y, radius) { path.moveTo(x + radius, y); path.arc(x, y, radius, 0, TURN); }

  /* A random directed graph with one input node and a few output nodes. A signal at a node moves to every neighbor
     at the next step, each copy stops with a probability that rises a little at every step, and an output node
     absorbs it. This follows the simulation the essay describes. */
  function residence(stage, knobs, read) {
    var BEAT = 0.2, STOP = 0.4, RISE = 0.0018, COLUMNS = 260;
    var random = generator(3), seed = 12, nodes = [], edges = [], out = [], outputs = [], heat = [], input = 0;
    var active = [], moves = [], beat = 0, steps = 0, peak = 0, rest = 0, rings = [], column = 0;
    var tape = document.createElement("canvas"), ink = tape.getContext("2d"), web = null, heads = null;

    function build() {
      var n = knobs.nodes, chance = generator(seed), links = {}, i, j, k;
      nodes = []; edges = []; out = []; heat = []; outputs = [];
      for (i = 0; i < n; i += 1) {
        var r = Math.sqrt((i + 0.5) / n), turn = i * 2.39996 + chance();
        nodes.push([r * Math.cos(turn), r * Math.sin(turn)]); out.push([]); heat.push(0); outputs.push(i % 17 === 8);
      }
      var wanted = Math.min(Math.round(n * knobs.degree), n * (n - 1));
      while (edges.length < wanted) {
        var from = Math.floor(chance() * n), to = Math.floor(chance() * n);
        if (from === to || links[from + "-" + to]) { continue; }
        links[from + "-" + to] = true; out[from].push(edges.length); edges.push([from, to]);
      }
      /* The signal enters at the node with the most ways out. */
      input = 0;
      for (i = 1; i < n; i += 1) { if (out[i].length > out[input].length) { input = i; } }
      outputs[input] = false;
      /* Pull neighbors together and push everything else apart, until the drawing settles. */
      var ideal = 1.5 / Math.sqrt(n);
      for (k = 0; k < 130; k += 1) {
        var push = nodes.map(function () { return [0, 0]; }), limit = 0.12 * (1 - k / 130) + 0.004;
        for (i = 0; i < n; i += 1) {
          for (j = i + 1; j < n; j += 1) {
            var dx = nodes[i][0] - nodes[j][0], dy = nodes[i][1] - nodes[j][1], near = ideal * ideal / (dx * dx + dy * dy + 1e-4);
            push[i][0] += dx * near; push[i][1] += dy * near; push[j][0] -= dx * near; push[j][1] -= dy * near;
          }
        }
        for (j = 0; j < edges.length; j += 1) {
          var a = edges[j][0], b = edges[j][1], ex = nodes[a][0] - nodes[b][0], ey = nodes[a][1] - nodes[b][1], pull = 0.55 * Math.sqrt(ex * ex + ey * ey) / ideal / Math.max(1, knobs.degree * 0.7);
          push[a][0] -= ex * pull; push[a][1] -= ey * pull; push[b][0] += ex * pull; push[b][1] += ey * pull;
        }
        for (i = 0; i < n; i += 1) {
          push[i][0] -= nodes[i][0] * 0.9; push[i][1] -= nodes[i][1] * 0.9;
          var far = Math.sqrt(push[i][0] * push[i][0] + push[i][1] * push[i][1]) || 1, go = Math.min(limit, far * 0.12) / far;
          nodes[i][0] += push[i][0] * go; nodes[i][1] += push[i][1] * go;
        }
      }
      /* Fit the frame, and move each node partway to its rank, so one stray node does not squeeze the rest. */
      [0, 1].forEach(function (axis) {
        var order = nodes.map(function (node, index) { return index; }).sort(function (a, b) { return nodes[a][axis] - nodes[b][axis]; }), low = nodes[order[0]][axis], high = nodes[order[n - 1]][axis];
        var spots = [];
        order.forEach(function (node, rank) { spots[node] = 0.45 * (nodes[node][axis] - low) / (high - low) + 0.55 * rank / (n - 1); });
        nodes.forEach(function (node, index) { node[axis] = 2 * spots[index] - 1; });
      });
      tape.width = COLUMNS; tape.height = n; column = 0; peak = 0; rings = [];
      trace(); inject();
    }

    function strip() { return stage.narrow ? 58 : 76; }
    function place(node) {
      var tall = stage.height - strip() - 18;
      return [stage.width / 2 + nodes[node][0] * (stage.width / 2 - (stage.narrow ? 20 : 54)), tall / 2 + 4 + nodes[node][1] * (tall / 2 - 26)];
    }
    /* A link bends a little to its left, so a pair of links between two nodes shows as two lines. */
    function link(edge, t) {
      var a = edge.a, b = edge.b, c = edge.c, u = 1 - t;
      return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
    }
    function trace() {
      if (!stage.width || !nodes.length) { return; }
      web = new Path2D(); heads = new Path2D();
      edges.forEach(function (edge) {
        edge.a = place(edge[0]); edge.b = place(edge[1]);
        edge.c = [(edge.a[0] + edge.b[0]) / 2 + (edge.b[1] - edge.a[1]) * 0.13, (edge.a[1] + edge.b[1]) / 2 - (edge.b[0] - edge.a[0]) * 0.13];
        web.moveTo(edge.a[0], edge.a[1]); web.quadraticCurveTo(edge.c[0], edge.c[1], edge.b[0], edge.b[1]);
        var tip = link(edge, 0.62), tail = link(edge, 0.56), dx = tip[0] - tail[0], dy = tip[1] - tail[1], long = Math.sqrt(dx * dx + dy * dy) || 1;
        dx *= 4.4 / long; dy *= 4.4 / long;
        heads.moveTo(tip[0], tip[1]); heads.lineTo(tip[0] - dx - dy * 0.55, tip[1] - dy + dx * 0.55); heads.lineTo(tip[0] - dx + dy * 0.55, tip[1] - dy - dx * 0.55); heads.closePath();
      });
    }

    function record(fresh) {
      if (column === COLUMNS) {
        ink.globalCompositeOperation = "copy"; ink.drawImage(tape, -1, 0); ink.globalCompositeOperation = "source-over";
        column -= 1;
      }
      ink.clearRect(column, 0, 1, nodes.length);
      if (fresh) { ink.fillStyle = rgba(AMBER, 0.5); ink.fillRect(column, 0, 1, nodes.length); }
      active.forEach(function (node) { ink.fillStyle = node === input ? rgba(AMBER, 1) : rgba(blend(TEAL, PALE, 0.5 * heat[node]), 0.95); ink.fillRect(column, node, 1, 1); });
      column += 1;
    }
    function report() { read("step", String(steps)); read("active", String(active.length)); read("peak", String(peak)); }
    function inject() {
      active = [input]; moves = []; steps = 0; beat = 0; rest = 0; heat[input] = 1;
      rings.push([input, 0]);
      record(true); send(); report();
    }
    /* Choose which copies set out from the active nodes, and which of them stop on the way. */
    function send() {
      var stop = Math.min(0.97, STOP + RISE * steps);
      moves = [];
      active.forEach(function (node) { out[node].forEach(function (edge) { moves.push([edges[edge], random() < stop]); }); });
    }
    function arrive() {
      var next = {};
      moves.forEach(function (move) {
        var to = move[0][1];
        if (move[1]) { return; }
        if (outputs[to]) { heat[to] = 1; return; }
        if (to === input && !next[to]) { rings.push([to, 0]); }
        next[to] = true;
      });
      active = Object.keys(next).map(Number);
      active.forEach(function (node) { heat[node] = 1; });
      if (active.length) { steps += 1; peak = Math.max(peak, steps); } else { rest = 2.4; }
      record(false); send(); report();
    }

    return {
      show: { nodes: function (value) { return String(value); }, degree: function (value) { return value.toFixed(1); } },
      acts: { pulse: inject, reset: function () { seed += 1; build(); } },
      change: build,
      resize: trace,
      settle: function () { for (var k = 0; k < 24 && active.length; k += 1) { arrive(); } beat = 0.45 * BEAT; },
      step: function (step) {
        var cool = Math.exp(-step * 3.4);
        for (var i = 0; i < heat.length; i += 1) { heat[i] *= cool; }
        rings.forEach(function (ring) { ring[1] += step / 1.1; });
        rings = rings.filter(function (ring) { return ring[1] < 1; });
        /* When a signal has died, a new one starts after a pause. */
        if (!active.length) { rest -= step; if (rest <= 0) { inject(); } return; }
        beat += step;
        if (beat >= BEAT) { beat -= BEAT; arrive(); }
      },
      draw: function (context) {
        var part = beat / BEAT, trail = new Path2D(), lost = new Path2D(), base = new Path2D(), lit = new Path2D(), ends = new Path2D(), crowd = clamp(220 / edges.length, 0.35, 1);
        var bead = stage.narrow ? 2.4 : 3.1;
        context.strokeStyle = rgba(TEAL, 0.1 + 0.16 * crowd); context.lineWidth = 0.9; context.stroke(web);
        context.fillStyle = rgba(TEAL, 0.2 + 0.24 * crowd); context.fill(heads);
        moves.forEach(function (move) {
          var stops = move[1], from = Math.max(0, part - 0.42), k;
          if (stops && part > 0.55) { return; }
          var path = stops ? lost : trail;
          for (k = 0; k <= 4; k += 1) { var p = link(move[0], from + (part - from) * k / 4); if (k) { path.lineTo(p[0], p[1]); } else { path.moveTo(p[0], p[1]); } }
          glow(context, p[0], p[1], stops ? 5 : 9, stops ? CORAL : TEAL, stops ? 0.7 * (1 - part / 0.55) : 0.5 + 0.45 * crowd);
        });
        context.lineCap = "round";
        context.strokeStyle = rgba(TEAL, 0.32 + 0.5 * crowd); context.lineWidth = 1.1 + 0.6 * crowd; context.stroke(trail);
        context.strokeStyle = rgba(CORAL, 0.4 * (1 - part)); context.lineWidth = 1.1; context.stroke(lost);
        nodes.forEach(function (node, index) {
          var p = place(index), hot = heat[index];
          if (index === input) { return; }
          if (hot > 0.04) { glow(context, p[0], p[1], 9 + 11 * hot, TEAL, 0.85 * hot); }
          if (outputs[index]) { dot(ends, p[0], p[1], bead + 1.2); } else { dot(hot > 0.5 ? lit : base, p[0], p[1], bead * (1 + 0.45 * hot)); }
        });
        context.fillStyle = rgba(TEAL, 0.72); context.fill(base);
        context.fillStyle = "#f1fffb"; context.fill(lit);
        context.fillStyle = "#07090d"; context.fill(ends); context.strokeStyle = rgba(PALE, 0.75); context.lineWidth = 1.3; context.stroke(ends);
        var home = place(input), door = new Path2D();
        glow(context, home[0], home[1], 20 + 12 * heat[input], AMBER, 0.75);
        dot(door, home[0], home[1], bead + 2.2); context.fillStyle = rgba([255, 214, 150], 1); context.fill(door);
        rings.forEach(function (ring) {
          var p = place(ring[0]), wave = new Path2D();
          dot(wave, p[0], p[1], 6 + 32 * (1 - Math.pow(1 - ring[1], 2)));
          context.strokeStyle = rgba(AMBER, 0.8 * (1 - ring[1])); context.lineWidth = 1.4; context.stroke(wave);
        });
        /* The history, one column a step and one row a node. */
        var top = stage.height - strip(), side = stage.narrow ? 12 : 24, wide = stage.width - 2 * side;
        context.fillStyle = "rgba(255,255,255,0.022)"; context.fillRect(side, top, wide, strip() - 14);
        context.imageSmoothingEnabled = false; context.drawImage(tape, side, top, wide, strip() - 14); context.imageSmoothingEnabled = true;
        var now = side + wide * column / COLUMNS;
        context.fillStyle = rgba(PALE, 0.55); context.fillRect(now, top, 1, strip() - 14);
      }
    };
  }

  /* Patterns with two traits, one that sets color and sides and one that sets how spiky the outline is. Each new one
     is copied from the memory bank with some change, meets a gate that favors patterns like the one it shows, and
     either joins the bank or fades. The taste of the gate drifts, so a bank that never varies falls behind. */
  function selection(stage, knobs, read) {
    var random = generator(8), SLOTS = 48, COLORS = [VIOLET, SKY, TEAL, MINT, AMBER];
    var bank = [], tokens = [], ancestor = [0.5, 0.5], taste = [0.5, 0.5], clock = 0, wait = 0, flash = 0, back = [];

    function reset() {
      bank = []; tokens = []; back = []; clock = 0; wait = 0; ancestor = [0.5, 0.5];
      for (var k = 0; k < SLOTS; k += 1) { bank.push(null); }
      tastes(); report();
    }
    function tastes() { taste = [0.5 + 0.4 * Math.sin(clock * 0.04), 0.5 + 0.4 * Math.sin(clock * 0.027 + 0.6)]; }
    function width() { return 0.5 * Math.pow(0.13, knobs.pressure / 100); }
    function match(traits) {
      var a = traits[0] - taste[0], b = traits[1] - taste[1], wide = width();
      return Math.exp(-(a * a + 0.5 * b * b) / (2 * wide * wide));
    }
    function held() { return bank.filter(Boolean); }
    function report() {
      var kept = held(), sum = kept.reduce(function (total, one) { return total + one.age; }, 0);
      read("survivors", String(kept.length)); read("persistence", (kept.length ? sum / kept.length : 0).toFixed(1) + " s");
    }
    function born() {
      var kept = held(), parent = kept.length ? kept[Math.floor(random() * kept.length)].traits : ancestor, change = knobs.variation / 100;
      var spread = 0.62 * change * change + 0.02 * change;
      return parent.map(function (value) { return clamp(value + normal(random) * spread, 0, 1); });
    }
    function store(traits, delay, from) {
      var spot = bank.indexOf(null);
      /* A full bank gives up its oldest pattern. */
      if (spot < 0) { spot = 0; bank.forEach(function (one, k) { if (one.age > bank[spot].age) { spot = k; } }); }
      bank[spot] = { traits: traits, age: 0, fly: -delay, from: from, life: (2 + 0.14 * knobs.memory) * (0.6 + 0.8 * random()) };
      ancestor = traits;
    }

    function gate() { return [stage.width * (stage.narrow ? 0.4 : 0.44), stage.height * (stage.narrow ? 0.47 : 0.48)]; }
    function slot(k) {
      var columns = stage.narrow ? 4 : 8, rows = SLOTS / columns, pitch = stage.narrow ? 27 : 40;
      var left = stage.width - columns * pitch - (stage.narrow ? 18 : 26), top = gate()[1] - rows * pitch / 2;
      return [left + pitch * (k % columns + 0.5), top + pitch * (Math.floor(k / columns) + 0.5), pitch];
    }
    /* The outline of a pattern: three to eight corners, pulled inward between them as it gets spikier. */
    function outline(traits, x, y, radius, turn) {
      var path = new Path2D(), corners = 3 + Math.floor(traits[0] * 5.99), inner = 1 - 0.58 * traits[1], flat = Math.cos(Math.PI / corners);
      for (var k = 0; k < 2 * corners; k += 1) {
        var angle = turn + Math.PI * k / corners - TURN / 4, far = radius * (k % 2 ? flat + (inner * 0.75 - flat) * traits[1] : 1);
        if (k) { path.lineTo(x + far * Math.cos(angle), y + far * Math.sin(angle)); } else { path.moveTo(x + far * Math.cos(angle), y + far * Math.sin(angle)); }
      }
      path.closePath();
      return path;
    }
    function paint(context, traits, x, y, radius, turn, alpha, solid) {
      if (radius < 0.4 || alpha < 0.02) { return; }
      var path = outline(traits, x, y, radius, turn), color = ramp(COLORS, traits[0]);
      context.fillStyle = rgba(color, (solid ? 0.82 : 0.2) * alpha); context.fill(path);
      context.strokeStyle = rgba(blend(color, PALE, solid ? 0.45 : 0.1), alpha); context.lineWidth = 1.3; context.stroke(path);
    }

    var lab = {
      show: { variation: percent, pressure: percent, memory: percent },
      acts: { reset: function () { reset(); if (reducedMotion) { lab.settle(); } } },
      change: function () { return; },
      resize: function () { return; },
      settle: function () { for (var k = 0; k < 900; k += 1) { lab.step(1 / 30); } },
      step: function (step) {
        clock += step; wait -= step; flash *= Math.exp(-step * 4);
        tastes();
        if (wait <= 0) {
          wait = 0.19;
          tokens.push({ traits: born(), t: 0, lane: 2 * random() - 1, turn: random() * TURN, spin: (random() - 0.5) * 1.6, fade: 0 });
          if (held().length && random() < 0.5) { back.push({ t: 0, color: ramp(COLORS, held()[0].traits[0]) }); }
        }
        tokens.forEach(function (one) {
          one.turn += one.spin * step;
          if (one.fade > 0) { one.fade += step * 1.25; return; }
          one.t += step / 3.1;
          if (one.t < 1) { return; }
          var fit = match(one.traits);
          if (random() < fit) {
            one.fade = 2; flash = 1;
            store(one.traits, 0, one.lane);
            /* A close match leaves with a second copy. */
            if (fit > 0.6) { store(one.traits, 0.12, -one.lane); }
          } else { one.fade = 0.01; }
        });
        tokens = tokens.filter(function (one) { return one.fade < 1; });
        bank.forEach(function (one, k) {
          if (!one) { return; }
          one.age += step; one.fly = Math.min(1, one.fly + step * 1.25);
          if (one.age > one.life) { bank[k] = null; }
        });
        back.forEach(function (one) { one.t += step / 2.6; });
        back = back.filter(function (one) { return one.t < 1; });
        report();
      },
      draw: function (context) {
        var middle = gate(), tall = stage.height * (stage.narrow ? 0.3 : 0.36), deep = tall * 0.4, size = stage.narrow ? 8.5 : 12, k, first = slot(0), last = slot(SLOTS - 1), pitch = first[2];
        var start = stage.narrow ? 12 : 26, floor = stage.height - (stage.narrow ? 18 : 24);
        /* The way back, from the bank to the source. */
        var loop = [[(first[0] + last[0]) / 2, last[1] + pitch * 0.7], [(first[0] + last[0]) / 2, floor + 14], [start + 10, floor + 14], [start + 10, middle[1] + tall * 0.8]];
        function returning(t) { var u = 1 - t; return [0, 1].map(function (axis) { return u * u * u * loop[0][axis] + 3 * u * u * t * loop[1][axis] + 3 * u * t * t * loop[2][axis] + t * t * t * loop[3][axis]; }); }
        context.beginPath(); context.moveTo(loop[0][0], loop[0][1]); context.bezierCurveTo(loop[1][0], loop[1][1], loop[2][0], loop[2][1], loop[3][0], loop[3][1]);
        context.strokeStyle = rgba(VIOLET, 0.35); context.lineWidth = 1.2; context.setLineDash([2, 6]); context.lineCap = "round"; context.stroke(); context.setLineDash([]);
        back.forEach(function (one) { var p = returning(smooth(one.t)); glow(context, p[0], p[1], 10, one.color, Math.sin(Math.PI * one.t)); });
        context.fillStyle = rgba(VIOLET, 0.8); context.beginPath(); context.moveTo(loop[3][0], loop[3][1] - 5); context.lineTo(loop[3][0] - 5, loop[3][1] + 5); context.lineTo(loop[3][0] + 5, loop[3][1] + 5); context.closePath(); context.fill();
        /* The bank and its empty slots. */
        var frame = new Path2D(), holes = new Path2D(), pad = pitch * 0.18;
        frame.roundRect(first[0] - pitch / 2 - pad, first[1] - pitch / 2 - pad, last[0] - first[0] + pitch + 2 * pad, last[1] - first[1] + pitch + 2 * pad, 14);
        context.fillStyle = "rgba(255,255,255,0.018)"; context.fill(frame); context.strokeStyle = "rgba(255,255,255,0.09)"; context.lineWidth = 1; context.stroke(frame);
        for (k = 0; k < SLOTS; k += 1) { if (!bank[k]) { var hole = slot(k); dot(holes, hole[0], hole[1], 1.5); } }
        context.fillStyle = "rgba(255,255,255,0.2)"; context.fill(holes);
        /* The gate, with the pattern it favors now. */
        var tone = ramp(COLORS, taste[0]), lens = new Path2D();
        lens.moveTo(middle[0], middle[1] - tall); lens.quadraticCurveTo(middle[0] + deep * 2, middle[1], middle[0], middle[1] + tall); lens.quadraticCurveTo(middle[0] - deep * 2, middle[1], middle[0], middle[1] - tall);
        glow(context, middle[0], middle[1], tall * 1.25, tone, 0.3 + 0.16 * flash);
        var glass = context.createLinearGradient(middle[0] - deep, 0, middle[0] + deep, 0);
        glass.addColorStop(0, rgba(tone, 0.2)); glass.addColorStop(0.5, rgba(tone, 0.05)); glass.addColorStop(1, rgba(tone, 0.2));
        context.fillStyle = glass; context.fill(lens); context.strokeStyle = rgba(blend(tone, PALE, 0.4), 0.85); context.lineWidth = 1.6; context.stroke(lens);
        var wish = outline(taste, middle[0], middle[1], deep * 0.62, clock * 0.25);
        context.strokeStyle = rgba(blend(tone, PALE, 0.35), 0.95); context.lineWidth = 2; context.stroke(wish);
        /* Patterns on their way in close toward the gate, and the ones it turns down sink and fade. */
        tokens.forEach(function (one) {
          if (one.fade > 1) { return; }
          var near = smooth(one.t), x = start + (middle[0] - deep * 0.5 - start) * one.t, y = middle[1] + one.lane * tall * (0.98 - 0.42 * near);
          if (one.fade > 0) { x -= 26 * one.fade; y += 46 * one.fade * one.fade; paint(context, one.traits, x, y, size * (1 - 0.5 * one.fade), one.turn, 0.55 * (1 - one.fade), false); return; }
          paint(context, one.traits, x, y, size * Math.min(1, one.t * 8), one.turn, 0.9, false);
        });
        bank.forEach(function (one, index) {
          if (!one || one.fly < 0) { return; }
          var home = slot(index), t = smooth(one.fly), left = clamp((one.life - one.age) / 1.6, 0, 1), arc = Math.sin(Math.PI * t) * one.from * 34;
          var x = middle[0] + (home[0] - middle[0]) * t, y = middle[1] + one.from * tall * 0.4 * (1 - t) + (home[1] - middle[1]) * t + arc;
          if (t < 1) { glow(context, x, y, size * 2.6, ramp(COLORS, one.traits[0]), 0.7); } else { glow(context, x, y, pitch * 0.62, ramp(COLORS, one.traits[0]), 0.34 * left); }
          paint(context, one.traits, x, y, (pitch * 0.32) * (0.55 + 0.45 * left), 0, 0.25 + 0.75 * left, true);
        });
      }
    };
    /* The page opens on a bank that has been running for half a minute, and Reset empties it. */
    reset(); lab.settle();
    return lab;
  }

  /* A height field stands in for a space of proofs. The axioms sit on low ground and the theorem on a peak. The
     shortest route over the surface is found once for each surface, by a search on the grid and then by tightening
     the path like a string. The proof on show is that route plus a wander that compression takes away. */
  function proof(stage, knobs, read) {
    var GRID = 32, POINTS = 180, TREE = 640, AXIOMS = [0.13, 0.85];
    var heights = new Float32Array((GRID + 1) * (GRID + 1)), theorem = [0.7, 0.3], hills = [], route = [], shortest = 1, tree = [], path = [];
    var yaw = -0.52, pitch = 0.62, clock = 0, squeeze = 0.35, bends = [], chance = generator(21), k;
    for (k = 1; k <= 11; k += 1) { bends.push([k, chance() * TURN, chance() * TURN, 0.17 / Math.pow(k, 0.6) * (0.7 + 0.6 * chance()), 0.16 / Math.pow(k, 0.6) * (0.7 + 0.6 * chance())]); }

    function lift(u, v) {
      var sum = 0.012 * Math.sin(u * 17 + v * 6) + 0.012 * Math.sin(v * 19 - u * 8);
      for (var n = 0; n < hills.length; n += 1) { var hill = hills[n], a = u - hill[0], b = v - hill[1]; sum += hill[2] * Math.exp(-(a * a + b * b) / hill[3]); }
      return sum;
    }
    /* The surface point under (u, v), with the middle of the field at the origin. */
    function lay(p) { return [2 * p[0] - 1, lift(p[0], p[1]), 2 * p[1] - 1]; }
    function apart(a, b) { return Math.sqrt(Math.pow(a[0] - b[0], 2) + Math.pow(a[1] - b[1], 2) + Math.pow(a[2] - b[2], 2)); }
    function length(line) { var sum = 0; for (var n = 1; n < line.length; n += 1) { sum += apart(line[n - 1], line[n]); } return sum; }
    function even(line, count) {
      var laid = line.map(lay), total = length(laid), out = [line[0]], gone = 0, n = 1, want;
      for (var m = 1; m < count - 1; m += 1) {
        want = total * m / (count - 1);
        while (n < line.length - 1 && gone + apart(laid[n - 1], laid[n]) < want) { gone += apart(laid[n - 1], laid[n]); n += 1; }
        var share = clamp((want - gone) / (apart(laid[n - 1], laid[n]) || 1), 0, 1);
        out.push([line[n - 1][0] + (line[n][0] - line[n - 1][0]) * share, line[n - 1][1] + (line[n][1] - line[n - 1][1]) * share]);
      }
      out.push(line[line.length - 1]);
      return out;
    }
    function shortestRoute() {
      var side = GRID + 1, cost = new Float32Array(side * side).fill(Infinity), came = new Int32Array(side * side).fill(-1), done = new Uint8Array(side * side);
      function cell(p) { return Math.round(p[1] * GRID) * side + Math.round(p[0] * GRID); }
      var from = cell(AXIOMS), to = cell(theorem), line = [];
      cost[from] = 0;
      for (;;) {
        var at = -1, best = Infinity;
        for (var n = 0; n < cost.length; n += 1) { if (!done[n] && cost[n] < best) { best = cost[n]; at = n; } }
        if (at === to || at < 0) { break; }
        done[at] = 1;
        var x = at % side, y = (at - x) / side;
        for (var i = -1; i <= 1; i += 1) {
          for (var j = -1; j <= 1; j += 1) {
            var nx = x + i, ny = y + j, next = ny * side + nx;
            if ((!i && !j) || nx < 0 || ny < 0 || nx > GRID || ny > GRID || done[next]) { continue; }
            var rise = heights[next] - heights[at], far = best + Math.sqrt((i * i + j * j) * 4 / (GRID * GRID) + rise * rise);
            if (far < cost[next]) { cost[next] = far; came[next] = at; }
          }
        }
      }
      for (var back = to; back >= 0; back = came[back]) { line.unshift([(back % side) / GRID, Math.floor(back / side) / GRID]); }
      line[0] = AXIOMS.slice(); line[line.length - 1] = theorem.slice();
      /* Tighten: each point moves toward the middle of its neighbors, along the surface. A few points settle the
         long bends first, and more points then follow the ground. */
      [14, 40].forEach(function (count) { line = even(line, count); for (var pass = 0; pass < 80; pass += 1) { tighten(line); } });
      return even(line, POINTS);
    }
    function tighten(line) {
      for (var m = 1; m < line.length - 1; m += 1) {
        var p = line[m], here = lay(p), a = lay(line[m - 1]), b = lay(line[m + 1]), step = 0.004;
        var fx = a[0] + b[0] - 2 * here[0], fy = a[1] + b[1] - 2 * here[1], fz = a[2] + b[2] - 2 * here[2];
        var su = (lift(p[0] + step, p[1]) - here[1]) / (2 * step), sv = (lift(p[0], p[1] + step) - here[1]) / (2 * step);
        p[0] = clamp(p[0] + 0.24 * (fx + fy * su) / (1 + su * su), 0.01, 0.99); p[1] = clamp(p[1] + 0.24 * (fz + fy * sv) / (1 + sv * sv), 0.01, 0.99);
      }
    }

    /* Brute force: a tree that reaches for one random spot after another, each time from the nearest place it has
       already been, so it spreads over the whole field and reaches the theorem only by luck. */
    function search() {
      var luck = generator(5);
      tree = [{ at: AXIOMS.slice(), from: -1 }];
      while (tree.length < TREE) {
        var aim = [0.04 + 0.92 * luck(), 0.04 + 0.92 * luck()], best = 0, least = Infinity;
        for (var n = 0; n < tree.length; n += 1) { var gap = Math.pow(tree[n].at[0] - aim[0], 2) + Math.pow(tree[n].at[1] - aim[1], 2); if (gap < least) { least = gap; best = n; } }
        var base = tree[best].at, far = Math.sqrt(least) || 1, go = Math.min(far, 0.034 + 0.02 * luck()), swing = (luck() - 0.5) * 1.5, dx = (aim[0] - base[0]) / far, dy = (aim[1] - base[1]) / far;
        tree.push({ at: [clamp(base[0] + go * (dx * Math.cos(swing) - dy * Math.sin(swing)), 0.02, 0.98), clamp(base[1] + go * (dy * Math.cos(swing) + dx * Math.sin(swing)), 0.02, 0.98)], from: best });
      }
    }

    /* Novelty moves the theorem away from the axioms and roughens the ground between them. */
    function terrain() {
      var fresh = knobs.novelty / 100, rough = 0.12 + 0.88 * fresh;
      theorem = [0.5 + 0.35 * fresh, 0.52 - 0.34 * fresh];
      hills = [[theorem[0], theorem[1], 0.5 + 0.22 * fresh, 0.022], [theorem[0] + 0.02, theorem[1] + 0.02, 0.14, 0.11], [0.33, 0.62, 0.3 * rough, 0.012], [0.52, 0.66, 0.2 * rough, 0.011], [0.4, 0.4, 0.26 * rough, 0.014],
        [0.62, 0.42, 0.24 * rough * fresh, 0.008], [0.2, 0.22, 0.24, 0.02], [0.84, 0.8, 0.2, 0.022], [0.7, 0.62, 0.17 * rough, 0.01], [0.13, 0.52, 0.12, 0.01]];
      for (var j = 0; j <= GRID; j += 1) { for (var i = 0; i <= GRID; i += 1) { heights[j * (GRID + 1) + i] = lift(i / GRID, j / GRID); } }
      route = shortestRoute();
      shortest = length(route.map(lay));
      if (!tree.length) { search(); }
      tree.forEach(function (node) { node.high = lay(node.at); });
      wander();
    }
    function shown() { return Math.round((TREE - 1) * Math.pow(1 - squeeze, 1.6)); }
    /* Compression takes the fast wiggles out first and the slow ones last. */
    function wander() {
      path = route.map(function (p, n) {
        var s = n / (POINTS - 1), hold = Math.pow(Math.sin(Math.PI * s), 0.8), u = p[0], v = p[1];
        bends.forEach(function (bend) {
          var keep = Math.pow(1 - squeeze, 0.9 + 0.3 * bend[0]) * hold;
          u += keep * bend[3] * Math.sin(TURN * bend[0] * s * 0.8 + bend[1]); v += keep * bend[4] * Math.sin(TURN * bend[0] * s * 0.8 + bend[2]);
        });
        return lay([clamp(u, 0.02, 0.98), clamp(v, 0.02, 0.98)]);
      });
      var long = length(path);
      read("steps", String(shown() + Math.ceil(long / 0.06))); read("ratio", (squeeze > 0.999 ? 1 : long / shortest).toFixed(2));
    }

    var turnA = [1, 0], turnB = [1, 0], scale = 1, cx = 0, cy = 0;
    function flat(p) {
      var x = p[0] * turnA[0] + p[2] * turnA[1], z = p[2] * turnA[0] - p[0] * turnA[1], y = p[1] - 0.2;
      var high = y * turnB[0] - z * turnB[1], near = y * turnB[1] + z * turnB[0], zoom = 5 / (5 - near);
      return [cx + x * zoom * scale, cy - high * zoom * scale];
    }
    /* Walk from a point toward the eye and see whether the ground rises above the line of sight. */
    function hidden(p) {
      var dx = -turnA[1] * turnB[0], dz = turnA[0] * turnB[0], dy = turnB[1];
      for (var s = 0.07; s < 1; s += 0.075) {
        var u = (p[0] + dx * s + 1) / 2, v = (p[2] + dz * s + 1) / 2;
        if (u < 0 || v < 0 || u > 1 || v > 1) { return false; }
        var i = Math.min(GRID - 1, Math.floor(u * GRID)), j = Math.min(GRID - 1, Math.floor(v * GRID)), a = u * GRID - i, b = v * GRID - j, n = j * (GRID + 1) + i;
        var ground = (heights[n] * (1 - a) + heights[n + 1] * a) * (1 - b) + (heights[n + GRID + 1] * (1 - a) + heights[n + GRID + 2] * a) * b;
        if (ground > p[1] + dy * s + 0.02) { return true; }
      }
      return false;
    }
    /* A line in up to `parts` tones, split into the stretches the eye can see and the ones behind a hill. */
    function strokes(context, line, coats) {
      var seen = new Path2D(), behind = new Path2D(), before = null, veiled = false;
      line.forEach(function (p, n) {
        var at = flat([p[0], p[1] + 0.012, p[2]]);
        if (n % 3 === 0) { veiled = hidden(p); }
        if (before) { var side = veiled ? behind : seen; side.moveTo(before[0], before[1]); side.lineTo(at[0], at[1]); }
        before = at;
      });
      coats.forEach(function (coat) {
        context.lineWidth = coat[0];
        context.strokeStyle = rgba(coat[1], coat[2]); context.stroke(seen);
        context.strokeStyle = rgba(coat[1], coat[2] * 0.2); context.stroke(behind);
      });
    }
    function mark(context, p, color, text, drop) {
      var at = flat(p);
      glow(context, at[0], at[1], 26, color, 0.9);
      context.fillStyle = rgba(blend(color, PALE, 0.6), 1); context.beginPath(); context.arc(at[0], at[1], 4.2, 0, TURN); context.fill();
      context.font = "500 12.5px " + MONO; context.textAlign = "center";
      context.lineWidth = 4; context.strokeStyle = "rgba(7,9,13,0.85)"; context.strokeText(text, at[0], at[1] + drop);
      context.fillStyle = rgba(blend(color, PALE, 0.35), 1); context.fillText(text, at[0], at[1] + drop);
      return at;
    }

    var tones = [];
    for (k = 0; k < 28; k += 1) { tones.push(ramp([[38, 78, 92], [52, 130, 132], TEAL, [214, 255, 244]], k / 27)); }
    tones = tones.map(function (color, n) { return rgba(color, 0.34 + 0.62 * n / 27); });

    var lab = {
      show: { compress: percent, novelty: percent },
      acts: { reset: function () { yaw = -0.52; pitch = 0.62; } },
      change: function (name) { if (name === "novelty" || !route.length) { terrain(); } if (reducedMotion) { lab.settle(); } },
      resize: function () { return; },
      settle: function () { squeeze = knobs.compress / 100; wander(); clock = 3.4; },
      drag: function (dx, dy) { yaw += dx * 0.008; pitch = clamp(pitch + dy * 0.005, 0.28, 1.2); },
      step: function (step) {
        clock += step;
        var aim = knobs.compress / 100;
        if (squeeze !== aim) { squeeze += (aim - squeeze) * (1 - Math.exp(-step * 7)); if (Math.abs(squeeze - aim) < 0.0008) { squeeze = aim; } wander(); }
      },
      draw: function (context) {
        var angle = yaw + 0.16 * Math.sin(clock * 0.22), side = GRID + 1, n, i, j;
        turnA = [Math.cos(angle), Math.sin(angle)]; turnB = [Math.cos(pitch), Math.sin(pitch)];
        scale = Math.min(stage.width * 0.36, stage.height * 0.545); cx = stage.width / 2; cy = stage.height * (stage.narrow ? 0.53 : 0.525);
        var crown = lay(theorem), top = flat(crown), xs = new Float32Array(side * side), ys = new Float32Array(side * side);
        glow(context, top[0], top[1], scale * 0.8, TEAL, 0.42);
        for (j = 0; j < side; j += 1) { for (i = 0; i < side; i += 1) { n = j * side + i; var p = flat([2 * i / GRID - 1, heights[n], 2 * j / GRID - 1]); xs[n] = p[0]; ys[n] = p[1]; } }
        /* Each patch of ground hides what stands behind it, so the far patches go down first. */
        var backI = turnA[1] < 0, backJ = turnA[0] > 0;
        context.lineJoin = "round"; context.lineWidth = 0.8; context.fillStyle = "#070b10";
        for (var a = 0; a < GRID; a += 1) {
          j = backJ ? a : GRID - 1 - a;
          for (var b = 0; b < GRID; b += 1) {
            i = backI ? b : GRID - 1 - b; n = j * side + i;
            context.beginPath(); context.moveTo(xs[n], ys[n]); context.lineTo(xs[n + 1], ys[n + 1]); context.lineTo(xs[n + side + 1], ys[n + side + 1]); context.lineTo(xs[n + side], ys[n + side]); context.closePath();
            context.fill();
            context.strokeStyle = tones[clamp(Math.floor((heights[n] + heights[n + side + 1]) * 0.5 / 0.72 * 27), 0, 27)]; context.stroke();
          }
        }
        context.lineCap = "round";
        /* The search, as far as compression has left it. */
        var count = shown(), front = new Path2D(), behind = new Path2D(), tips = new Path2D(), reach = Math.min(count, Math.floor((clock * 90) % (TREE * 1.6)));
        for (n = 1; n <= count; n += 1) {
          var node = tree[n], from = tree[node.from].high, at = flat(from), to = flat(node.high), line = hidden(node.high) ? behind : front;
          line.moveTo(at[0], at[1]); line.lineTo(to[0], to[1]);
          if (line === front) { dot(tips, to[0], to[1], 1.35); }
          if (reach - n >= 0 && reach - n < 16) { glow(context, to[0], to[1], 9, AMBER, 1 - (reach - n) / 16); }
        }
        context.strokeStyle = rgba(AMBER, 0.62); context.lineWidth = 1; context.stroke(front);
        context.strokeStyle = rgba(AMBER, 0.14); context.stroke(behind);
        context.fillStyle = rgba([255, 214, 150], 0.9); context.fill(tips);
        /* The proof turns from amber to teal as it straightens. */
        var clear = smooth((squeeze - 0.25) / 0.6), hue = blend([255, 196, 116], TEAL, clear);
        strokes(context, path, [[7 + 7 * clear, hue, 0.1 + 0.06 * clear], [3.6 + 2.8 * clear, hue, 0.2 + 0.1 * clear], [1.5 + 1.3 * clear, blend(hue, PALE, 0.25), 1]]);
        var run = (clock * 0.2) % 1, place = run * (path.length - 1), low = Math.floor(place), mix = place - low, one = path[low], two = path[Math.min(path.length - 1, low + 1)];
        var spark = flat([one[0] + (two[0] - one[0]) * mix, one[1] + (two[1] - one[1]) * mix + 0.012, one[2] + (two[2] - one[2]) * mix]);
        glow(context, spark[0], spark[1], 17, PALE, hidden(one) ? 0.25 : 1);
        var beat = 0.5 + 0.5 * Math.sin(clock * 2);
        glow(context, top[0], top[1], 44 + 8 * beat, TEAL, 0.65);
        context.strokeStyle = rgba(TEAL, 0.75 * (1 - (clock * 0.45) % 1)); context.lineWidth = 1.3;
        context.beginPath(); context.ellipse(top[0], top[1], 8 + 34 * ((clock * 0.45) % 1), (8 + 34 * ((clock * 0.45) % 1)) * turnB[1], 0, 0, TURN); context.stroke();
        mark(context, lay(AXIOMS), AMBER, "axioms", 24);
        mark(context, crown, TEAL, "theorem", -18);
      }
    };
    return lab;
  }

  /* Capability grows by a fixed factor a year. Audits run one after another, and each certifies the system that
     existed when it began, so the audited level climbs in steps that always trail the curve. */
  function clockLab(stage, knobs, read) {
    var MONTHS = 36, SWEEP = 10, now = 0, hold = 0, time = 0, high = 1, heat = 0, ROWS = 9, CELLS = 16;
    function capability(month) { return Math.pow(knobs.growth, month / 12); }
    function audited(month) { return capability(Math.max(0, (Math.floor(month / knobs.latency + 1e-6) - 1) * knobs.latency)); }
    function report() {
      var gap = capability(now) / audited(now);
      read("gap", (gap < 100 ? gap.toFixed(1) : Math.round(gap)) + "x"); read("headroom", Math.round(100 / gap) + "%");
    }
    function load() { return clamp(1 - audited(now) / capability(now), 0, 1); }
    var lab = {
      show: { growth: function (value) { return value.toFixed(1) + "x a year"; }, latency: function (value) { return value + (value === 1 ? " month" : " months"); } },
      acts: {},
      change: function () { if (reducedMotion) { lab.settle(); } report(); },
      resize: function () { return; },
      settle: function () { now = MONTHS - 0.01; high = capability(MONTHS); heat = load(); report(); },
      step: function (step) {
        time += step;
        high += (capability(MONTHS) - high) * (1 - Math.exp(-step * 6));
        heat += (load() - heat) * (1 - Math.exp(-step * 5));
        if (hold > 0) { hold -= step; if (hold <= 0) { now = 0; } } else { now += step * MONTHS / SWEEP; if (now >= MONTHS) { now = MONTHS - 0.001; hold = 2.6; } }
        report();
      },
      draw: function (context) {
        var narrow = stage.narrow, k, left = narrow ? 18 : 34, top = narrow ? 24 : 34, right = narrow ? stage.width - 18 : stage.width * 0.68, foot = narrow ? stage.height * 0.6 : stage.height - 46;
        function x(month) { return left + (right - left) * month / MONTHS; }
        function y(level) { return foot - (foot - top) * 0.96 * level / high; }
        context.font = "11.5px " + MONO; context.textBaseline = "alphabetic";
        context.strokeStyle = "rgba(255,255,255,0.07)"; context.lineWidth = 1;
        context.beginPath();
        for (k = 0; k <= 6; k += 1) { context.moveTo(x(6 * k), top); context.lineTo(x(6 * k), foot); }
        for (k = 1; k <= 4; k += 1) { context.moveTo(left, foot - (foot - top) * k / 4); context.lineTo(right, foot - (foot - top) * k / 4); }
        context.stroke();
        context.strokeStyle = "rgba(255,255,255,0.2)"; context.beginPath(); context.moveTo(left, foot); context.lineTo(right, foot); context.stroke();
        context.fillStyle = "#8b93a3";
        [[0, "today", "left"], [12, "1 year", "center"], [24, "2 years", "center"], [36, "3 years", "right"]].forEach(function (tick) { context.textAlign = tick[2]; context.fillText(tick[1], x(tick[0]), foot + 20); });
        /* The two curves, whole and faint, and then as far as the clock has run. */
        function rise(end) { var line = new Path2D(); for (var m = 0; m <= 120; m += 1) { var month = end * m / 120; line.lineTo(x(month), y(capability(month))); } return line; }
        function stairs(end) {
          var line = new Path2D(), level = 1;
          line.moveTo(x(0), y(1));
          for (var m = knobs.latency; m <= end + 1e-6; m += knobs.latency) { line.lineTo(x(m), y(level)); level = audited(m); line.lineTo(x(m), y(level)); }
          line.lineTo(x(end), y(level));
          return line;
        }
        context.lineJoin = "round"; context.lineCap = "round";
        context.setLineDash([2, 6]); context.lineWidth = 1.3;
        context.strokeStyle = rgba(AMBER, 0.45); context.stroke(rise(MONTHS)); context.strokeStyle = rgba(TEAL, 0.45); context.stroke(stairs(MONTHS));
        context.setLineDash([]);
        var area = new Path2D(), m, level = 1;
        for (k = 0; k <= 120; k += 1) { m = now * k / 120; area.lineTo(x(m), y(capability(m))); }
        for (k = Math.floor(now / knobs.latency + 1e-6), m = now; k >= 0; k -= 1) { level = audited(k * knobs.latency); area.lineTo(x(m), y(level)); area.lineTo(x(k * knobs.latency), y(level)); m = k * knobs.latency; }
        area.closePath();
        var wash = context.createLinearGradient(0, top, 0, foot), hot = ramp([TEAL, AMBER, CORAL], heat);
        wash.addColorStop(0, rgba(hot, 0.4)); wash.addColorStop(1, rgba(hot, 0.06));
        context.fillStyle = wash; context.fill(area);
        var climb = rise(now), steps = stairs(now);
        context.strokeStyle = rgba(AMBER, 0.16); context.lineWidth = 9; context.stroke(climb); context.strokeStyle = rgba(AMBER, 1); context.lineWidth = 2.4; context.stroke(climb);
        context.strokeStyle = rgba(TEAL, 0.14); context.lineWidth = 8; context.stroke(steps); context.strokeStyle = rgba(TEAL, 1); context.lineWidth = 2.2; context.stroke(steps);
        var at = x(now), up = y(capability(now)), down = y(audited(now));
        context.strokeStyle = "rgba(241,243,246,0.22)"; context.lineWidth = 1; context.beginPath(); context.moveTo(at, top - 8); context.lineTo(at, foot); context.stroke();
        context.strokeStyle = rgba(hot, 0.95); context.lineWidth = 2; context.beginPath(); context.moveTo(at, up); context.lineTo(at, down); context.stroke();
        glow(context, at, up, 18, AMBER, 1); glow(context, at, down, 16, TEAL, 1);
        context.fillStyle = "#fff6e8"; context.beginPath(); context.arc(at, up, 3.2, 0, TURN); context.fill();
        context.fillStyle = "#effffb"; context.beginPath(); context.arc(at, down, 3.2, 0, TURN); context.fill();
        /* The names sit in the empty corner, each beside a swatch of its line. */
        [["capability", AMBER], ["audited", TEAL]].forEach(function (name, row) {
          var line = top + 12 + 21 * row;
          context.fillStyle = "rgba(7,9,13,0.75)"; context.fillRect(left + 8, line - 14, 118, 20);
          context.strokeStyle = rgba(name[1], 1); context.lineWidth = 2.4; context.beginPath(); context.moveTo(left + 14, line - 4); context.lineTo(left + 34, line - 4); context.stroke();
          context.textAlign = "left"; context.fillStyle = "#c3c9d4"; context.fillText(name[0], left + 43, line);
        });

        /* The rack: a row of cells for each machine, lit by load and colored by heat. */
        var rack = narrow ? [18, stage.height * 0.6 + 38, stage.width - 36, stage.height * 0.4 - 52] : [stage.width * 0.68 + 44, top - 6, stage.width * 0.32 - 78, foot - top + 12];
        var rows = narrow ? 5 : ROWS, headroom = narrow ? 0 : 58, box = new Path2D();
        box.roundRect(rack[0], rack[1], rack[2], rack[3], 14);
        glow(context, rack[0] + rack[2] / 2, rack[1] + rack[3] / 2, Math.max(rack[2], rack[3]) * 0.85, hot, 0.12 + 0.32 * heat);
        context.fillStyle = "#0a0d13"; context.fill(box); context.strokeStyle = rgba(blend([90, 100, 116], hot, heat), 0.55); context.lineWidth = 1.2; context.stroke(box);
        if (!narrow) {
          context.textAlign = "left"; context.font = "500 27px " + MONO; context.fillStyle = rgba(blend(hot, PALE, 0.25), 1);
          context.fillText(Math.round(30 + 60 * heat) + " °C", rack[0] + 18, rack[1] + 42);
        }
        var inner = [rack[0] + 16, rack[1] + headroom + 12, rack[2] - 32, rack[3] - headroom - 24], pitch = inner[3] / rows, cells = narrow ? 22 : CELLS, cell = (inner[2] - 18) / cells, off = new Path2D(), lit = [];
        for (var r = 0; r < rows; r += 1) {
          var pulse = 0.09 * Math.sin(time * (1.3 + 0.37 * r) + r * 2.1) + 0.05 * Math.sin(time * 3.1 + r * 4.7), use = clamp(0.1 + 0.9 * heat + pulse * (0.4 + heat), 0.05, 1), row = inner[1] + pitch * r;
          for (var c = 0; c < cells; c += 1) {
            var on = c < use * cells, tone = Math.min(9, Math.floor(10 * c / cells)), bars = on ? lit[tone] || (lit[tone] = new Path2D()) : off;
            bars.roundRect(inner[0] + 18 + c * cell, row + pitch * 0.2, cell * 0.68, pitch * 0.6, 1.5);
          }
          var blink = 0.55 + 0.45 * Math.sin(time * (4 + 9 * heat) + r * 1.9);
          glow(context, inner[0] + 4, row + pitch / 2, 9, hot, blink);
          context.fillStyle = rgba(blend(hot, PALE, 0.4), 0.5 + 0.5 * blink); context.beginPath(); context.arc(inner[0] + 4, row + pitch / 2, 2.3, 0, TURN); context.fill();
        }
        context.fillStyle = "rgba(255,255,255,0.055)"; context.fill(off);
        /* A cell takes its color from how far along the bar it sits, so a full bar runs from teal to coral. */
        lit.forEach(function (bars, tone) { context.fillStyle = rgba(ramp([TEAL, [214, 226, 150], AMBER, CORAL], tone / 9), 0.92); context.fill(bars); });
      }
    };
    return lab;
  }

  function percent(value) { return value + "%"; }

  /* Join a figure's sliders, buttons, and readouts to its lab, and run the lab only while it is on screen. */
  function mount(figure, make) {
    var canvas = figure.querySelector("canvas"), context = canvas.getContext("2d"), stage = { width: 0, height: 0, narrow: false }, ratio = 1;
    var knobs = {}, cells = {}, written = {};
    figure.querySelectorAll("[data-read]").forEach(function (cell) { cells[cell.dataset.read] = cell; });
    function read(name, text) { if (written[name] !== text) { written[name] = text; cells[name].textContent = text; } }
    var sliders = Array.prototype.slice.call(figure.querySelectorAll("input[data-knob]"));
    sliders.forEach(function (slider) { knobs[slider.dataset.knob] = Number(slider.value); });

    function measure() {
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      stage.width = canvas.clientWidth; stage.height = canvas.clientHeight; stage.narrow = stage.width < 620;
      canvas.width = Math.round(stage.width * ratio); canvas.height = Math.round(stage.height * ratio);
    }
    measure();
    var lab = make(stage, knobs, read);
    function draw() {
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(-1, -1, stage.width + 2, stage.height + 2);
      lab.draw(context);
    }
    function dress(slider) {
      var value = Number(slider.value);
      slider.style.setProperty("--fill", (100 * (value - slider.min) / (slider.max - slider.min)).toFixed(1) + "%");
      slider.parentNode.querySelector("output").textContent = lab.show[slider.dataset.knob](value);
    }
    sliders.forEach(function (slider) {
      dress(slider);
      slider.addEventListener("input", function () {
        knobs[slider.dataset.knob] = Number(slider.value);
        dress(slider); lab.change(slider.dataset.knob);
        /* Without motion each change shows its settled result at once. */
        if (reducedMotion) { lab.settle(); }
        draw();
      });
    });
    figure.querySelectorAll("[data-act]").forEach(function (button) {
      button.addEventListener("click", function () { lab.acts[button.dataset.act](); if (reducedMotion) { lab.settle(); } draw(); });
    });
    if (lab.drag) {
      var held = null;
      canvas.addEventListener("pointerdown", function (event) { held = [event.clientX, event.clientY]; canvas.setPointerCapture(event.pointerId); });
      canvas.addEventListener("pointermove", function (event) {
        if (!held) { return; }
        lab.drag(event.clientX - held[0], event.clientY - held[1]);
        held = [event.clientX, event.clientY];
        if (reducedMotion) { draw(); }
      });
      ["pointerup", "pointercancel"].forEach(function (name) { canvas.addEventListener(name, function () { held = null; }); });
    }

    var running = false, visible = false, last = 0;
    function tick(now) {
      var step = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      lab.step(step); draw();
      if (visible && !document.hidden) { requestAnimationFrame(tick); } else { running = false; }
    }
    function start() {
      if (reducedMotion || document.hidden || !visible || running) { return; }
      running = true; last = performance.now(); requestAnimationFrame(tick);
    }
    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { measure(); lab.resize(); draw(); }, 140);
    });
    document.addEventListener("visibilitychange", start);
    lab.change(sliders[0].dataset.knob);
    if (reducedMotion) { lab.settle(); }
    draw();
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; start(); }, { rootMargin: "60px 0px" }).observe(canvas);
    } else { visible = true; start(); }
  }

  var makers = { residence: residence, selection: selection, proof: proof, clock: clockLab };
  document.querySelectorAll(".essay-lab").forEach(function (figure) { mount(figure, makers[figure.dataset.lab]); });
})();
