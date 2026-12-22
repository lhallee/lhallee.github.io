/* The proteome canopy: seven model-organism proteomes behind the whole page. Every point is a
   protein, every branch joins two proteins in that organism's tree, and color marks the limb a
   protein sits on. The trees hang in one tall world, and scrolling moves the camera down through
   it, so each section of the page has its own organism behind it.

   The home page opens on a spotlight. Its hero holds an empty box, .hero-cosmos-portal, and one tree
   stands large and bright in the open half of the window behind it. A drag on the box turns that
   tree, and a button with data-organism="SLUG" puts another organism there. The spotlight is a place
   in the same world, so it scrolls away with the rest while the canvas dims to a background.

   Everything sits on the graphics card once. A frame sends each tree a turn and a position, in at
   most three draw calls, and a tree outside the window is skipped. Where WebGL is missing the trees
   are drawn once per scroll on a 2D canvas and do not move.

   The script tag takes two attributes. data-mode="subtle" dims the trees for a page of prose, and
   data-base names the folder of the data files, which is otherwise found next to this script. */
(function () {
  "use strict";

  var script = document.currentScript;
  if (!script || !window.fetch || !window.requestAnimationFrame) { return; }
  var subtle = script.dataset.mode === "subtle";
  var base = script.dataset.base ? new URL(script.dataset.base.replace(/\/?$/, "/"), document.baseURI) : new URL("../data/", script.src);
  var motion = window.matchMedia("(prefers-reduced-motion: reduce)"), slim = window.matchMedia("(max-width: 860px)");
  var portal = document.querySelector(".hero-cosmos-portal");

  var FOCAL = 2.6;      /* distance from the eye to the page, in tree radii */
  var HALO = 12;        /* one protein in this many carries a halo */
  var STRIDE = 12;      /* bytes per protein on the graphics card */
  var GROW = 5.2;       /* seconds a tree takes to grow when it first comes into view */
  var RISE = 2.8;       /* and in the spotlight, where it is what the visitor came to see */
  var LEAVE = 0.8;      /* seconds a tree takes to fade out of the spotlight */
  var SPOT = 0.26;      /* the spotlight stands this share of the window's width right of its middle */
  var SHARP = [1.5, 1.25, 1, 0.8];    /* device pixels per CSS pixel, from the first choice down */
  var PIXELS = 1.6e6;   /* and no more than this many in the canvas, which holds a large window to its budget */

  var VERTEX = [
    "attribute vec4 place;",
    "attribute vec4 mark;",
    "uniform mat3 spin;",
    "uniform vec4 seat;",       /* x, y in pixels from the middle of the window, radius in pixels, unit */
    "uniform vec4 view;",       /* 2 / width, 2 / height, focal length, time */
    "uniform vec4 ink;",        /* least alpha, alpha by nearness, alpha by trunk weight, alpha by pulse */
    "uniform vec4 bulk;",       /* least size, size by nearness, size by trunk weight, size by pulse */
    "uniform vec2 life;",       /* how far the tree has grown, strength of the whole tree */
    "uniform vec3 hues[16];",
    "varying vec4 tint;",
    "void main() {",
    "  float phase = mark.z / 255.0, weight = mark.y / 15.0, time = view.w;",
    "  vec3 at = place.xyz * seat.w;",
    /* The tips drift like leaves. Neighbors drift together, so no branch comes apart. */
    "  at.xy += 0.011 * phase * vec2(sin(time * 0.43 + at.y * 5.0), cos(time * 0.37 + at.x * 5.0));",
    "  at = spin * at;",
    "  float zoom = view.z / (view.z - at.z);",
    "  float near = clamp(at.z * 1.5 + 0.5, 0.0, 1.0);",
    "  vec2 spot = seat.xy + at.xy * seat.z * zoom;",
    "  gl_Position = vec4(spot.x * view.x, -spot.y * view.y, 0.0, 1.0);",
    /* A narrow wave runs outward along the branches over a slower and wider swell. */
    "  float wave = 0.5 + 0.5 * sin(phase * 18.0 - time * 1.4);",
    "  wave *= wave; wave *= wave * wave;",
    "  float swell = 0.5 + 0.5 * sin(phase * 5.0 - time * 0.45 + mark.x * 0.4);",
    "  float grown = smoothstep(0.0, 0.05, life.x - phase);",
    "  float front = grown * (1.0 - smoothstep(0.02, 0.16, life.x - phase));",
    "  float pulse = min(1.0, wave * (0.55 + 0.45 * swell) + front);",
    /* The far side sinks into a cool dark, and the near side and the wave lean toward white. */
    "  vec3 hue = hues[int(mark.x + 0.5)];",
    "  vec3 color = mix(hue * 0.62 + vec3(0.01, 0.04, 0.08), hue, smoothstep(0.1, 0.65, near));",
    "  color = max(vec3(0.0), mix(vec3(dot(color, vec3(0.3, 0.6, 0.1))), color, 1.3));",
    "  color = mix(min(color, vec3(1.0)), vec3(1.0), 0.04 * near + 0.26 * pulse);",
    "  float alpha = ink.x + ink.y * near + ink.z * weight * weight + ink.w * pulse;",
    "  alpha = min(1.0, alpha * (0.82 + 0.3 * swell)) * grown * life.y;",
    "  gl_PointSize = bulk.x + bulk.y * near * near + bulk.z * weight * weight + bulk.w * pulse;",
    "  tint = vec4(color * alpha, alpha);",
    "}"].join("\n");
  /* A line is flat, a point is a round dot with a soft edge, and a halo fades from its center. */
  var FRAGMENT = [
    "precision mediump float;",
    "uniform float soft;",
    "varying vec4 tint;",
    "void main() {",
    "  float cover = 1.0;",
    "  if (soft > 0.5) {",
    "    float away = 2.0 * length(gl_PointCoord - 0.5);",
    "    if (soft > 1.5) { float edge = max(0.0, 1.0 - away); cover = edge * edge; }",
    "    else { cover = 1.0 - smoothstep(0.6, 1.05, away); }",
    "  }",
    "  gl_FragColor = tint * cover;",
    "}"].join("\n");

  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
  function grouped(value) { return String(value).replace(/\B(?=(\d{3})+$)/g, ","); }
  function make(tag, name, parent) {
    var node = document.createElement(tag);
    if (name) { node.className = name; }
    if (parent) { parent.appendChild(node); }
    return node;
  }

  /* Turns are quaternions, [w, x, y, z]. On the screen x runs right, y down, and z toward the reader. */
  function turned(by, from) {
    var a = by[0], b = by[1], c = by[2], d = by[3], w = from[0], x = from[1], y = from[2], z = from[3];
    return unitary([a * w - b * x - c * y - d * z, a * x + b * w + c * z - d * y, a * y - b * z + c * w + d * x, a * z + b * y - c * x + d * w]);
  }
  function unitary(turn) {
    var long = Math.sqrt(turn[0] * turn[0] + turn[1] * turn[1] + turn[2] * turn[2] + turn[3] * turn[3]) || 1;
    return turn.map(function (part) { return part / long; });
  }
  function about(x, y, z) {
    var angle = Math.sqrt(x * x + y * y + z * z), share = angle > 1e-6 ? Math.sin(angle / 2) / angle : 0.5;
    return [Math.cos(angle / 2), x * share, y * share, z * share];
  }
  function apply(turn, s) {
    var w = turn[0], x = turn[1], y = turn[2], z = turn[3];
    for (var i = 0; i < 9; i += 3) {
      var a = s[i], b = s[i + 1], c = s[i + 2];
      s[i] = (1 - 2 * (y * y + z * z)) * a + 2 * (x * y - w * z) * b + 2 * (x * z + w * y) * c;
      s[i + 1] = 2 * (x * y + w * z) * a + (1 - 2 * (x * x + z * z)) * b + 2 * (y * z - w * x) * c;
      s[i + 2] = 2 * (x * z - w * y) * a + 2 * (y * z + w * x) * b + (1 - 2 * (x * x + y * y)) * c;
    }
  }

  function start(index, buffer) {
    var count = index.total_nodes, organisms = index.organisms;
    if (buffer.byteLength !== count * index.bytes_per_node) { throw new Error("proteome_canopy.bin does not match its index"); }

    /* The file packs ten bytes a protein. The card wants every attribute on a four-byte step, so
       the parent moves out into the list of branches and the rest is spread over twelve. */
    var source = new DataView(buffer), packed = new ArrayBuffer(count * STRIDE);
    var shorts = new Int16Array(packed), small = new Uint8Array(packed), pairs = new Uint16Array(2 * index.total_edges), filled = 0;
    organisms.forEach(function (tree) {
      var limit = Math.pow(tree.longest * tree.unit, 2), first = tree.offset_nodes;
      var reached = 0, above = new Uint16Array(tree.count), child = new Uint16Array(tree.count), next = new Uint16Array(tree.count);
      tree.pairs = filled;
      for (var n = tree.count - 1; n >= 0; n -= 1) {
        var from = tree.byte_offset + n * index.bytes_per_node, to = 6 * (first + n), group = source.getUint8(from + 8);
        for (var axis = 0; axis < 3; axis += 1) { shorts[to + axis] = source.getInt16(from + 2 * axis, true); }
        small[2 * to + 8] = group >> 4; small[2 * to + 9] = group & 15; small[2 * to + 10] = source.getUint8(from + 9);
        /* The root is nobody's child, so 0 stands for none in both lists. */
        if (n > 0) { var parent = above[n] = source.getUint16(from + 6, true); next[n] = child[parent]; child[parent] = n; }
      }
      /* The branches go down limb by limb, each one next to its parent. The card can then often
         reuse the protein it has just placed. */
      for (var node = child[0]; node > 0;) {
        var here = 6 * (first + node), up = 6 * (first + above[node]);
        var dx = shorts[here] - shorts[up], dy = shorts[here + 1] - shorts[up + 1], dz = shorts[here + 2] - shorts[up + 2], square = dx * dx + dy * dy + dz * dz;
        reached += Math.sqrt(square);
        /* A branch past the length limit joins two far regions, and it is left undrawn. */
        if (square <= limit) { pairs[filled] = above[node]; pairs[filled + 1] = node; filled += 2; }
        if (child[node]) { node = child[node]; continue; }
        while (node > 0 && !next[node]) { node = above[node]; }
        node = next[node];
      }
      tree.pairCount = filled - tree.pairs;
      tree.gap = reached / (tree.count - 1) / tree.unit;
      tree.hues = new Float32Array(48);
      tree.palette.forEach(function (hue, at) { for (var c = 0; c < 3; c += 1) { tree.hues[3 * at + c] = hue[c] / 255; } });
    });

    /* A seat is a place in the world that holds a tree. Each organism has one at home. With a hero,
       the first organism's seat is the spotlight, and the second's stands at the edge beside it. */
    function seat(tree, order, spot) {
      return { tree: tree, order: order, spot: spot, home: tree.world_pos, reach: tree.reach, grow: 0, fade: 1, veil: 1, leaving: false, orbit: [1, 0, 0, 0], spin: new Float32Array(9) };
    }
    var seats = organisms.map(function (tree, order) { return seat(tree, order, Boolean(portal) && order === 0); });
    var spot = portal ? seats[0] : null, side = portal ? seats[1] : null, chosen = organisms[0], top = index.camera_path[0][1];

    /* The canvas goes first in the body, so everything positioned after it paints on top. The scrim
       over it darkens the middle of the window, where the text is. */
    var canvas = make("canvas"), scrim = make("div", subtle ? "canopy-scrim subtle" : "canopy-scrim");
    canvas.id = "proteome-canopy";
    if (subtle) { canvas.className = "subtle"; }
    canvas.setAttribute("aria-hidden", "true"); scrim.setAttribute("aria-hidden", "true");
    document.body.insertBefore(scrim, document.body.firstChild);
    document.body.insertBefore(canvas, scrim);

    var width = 1, height = 1, ratio = 1, quality = 0, unit = 1, halos = true, lean = false, half = subtle, forced = false;
    var stage = { x: 0, y: 0, radius: 1, end: 1 }, hero = 0, glide = 0, worn = -1, held = null, spinning = [0, 0, 0], homing = false;
    var camera = 0, clock = 0, drift = [0, 0], pointer = [0, 0], knots = [];
    var paused = motion.matches, running = false, queued = false, last = 0;

    function glPainter() {
      var gl = null, options = { alpha: true, antialias: true, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: "default", failIfMajorPerformanceCaveat: true };
      try { gl = canvas.getContext("webgl", options) || canvas.getContext("webgl2", options); } catch (error) { gl = null; }
      if (!gl) { return null; }
      var info = gl.getExtension("WEBGL_debug_renderer_info");
      if (info && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) || ""))) {
        var lose = gl.getExtension("WEBGL_lose_context");
        if (lose) { lose.loseContext(); }
        return null;
      }
      var at = {}, place = 0, mark = 0, live = false;
      function build() {
        var program = gl.createProgram();
        var built = [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]].every(function (part) {
          var shader = gl.createShader(part[0]);
          gl.shaderSource(shader, part[1]); gl.compileShader(shader); gl.attachShader(program, shader);
          return gl.getShaderParameter(shader, gl.COMPILE_STATUS);
        });
        if (!built) { return false; }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { return false; }
        gl.useProgram(program);
        place = gl.getAttribLocation(program, "place"); mark = gl.getAttribLocation(program, "mark");
        ["spin", "seat", "view", "ink", "bulk", "life", "hues", "soft"].forEach(function (name) { at[name] = gl.getUniformLocation(program, name); });
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, pairs.subarray(0, filled), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(place); gl.enableVertexAttribArray(mark);
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.clearColor(0, 0, 0, 0);
        return true;
      }
      live = build();
      if (!live) { return null; }
      canvas.addEventListener("webglcontextlost", function (event) { event.preventDefault(); live = false; });
      canvas.addEventListener("webglcontextrestored", function () { live = build(); resize(); });
      function aim(tree, step) {
        var from = tree.offset_nodes * STRIDE;
        gl.vertexAttribPointer(place, 4, gl.SHORT, true, STRIDE * step, from);
        gl.vertexAttribPointer(mark, 4, gl.UNSIGNED_BYTE, false, STRIDE * step, from + 8);
      }
      return {
        moves: true,
        resize: function () { gl.viewport(0, 0, canvas.width, canvas.height); },
        draw: function (shown) {
          if (!live) { return; }
          var fine = ratio * (width < 640 ? 0.85 : 1), wide = ratio * (width < 640 ? 0.6 : 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.uniform4f(at.view, 2 / width, 2 / height, FOCAL, clock);
          shown.forEach(function (seat) {
            var tree = seat.tree, left = 1 - seat.grow, bold = seat.spot && !slim.matches ? 1.2 : 1, glow = wide * (seat.spot ? 1 : 1 - 0.4 * hero);
            gl.uniformMatrix3fv(at.spin, false, seat.spin);
            gl.uniform4f(at.seat, seat.x, seat.y, seat.radius, 32767 / tree.unit);
            gl.uniform3fv(at.hues, tree.hues);
            /* The spotlight tree shoots out and then slows toward its tips. */
            gl.uniform2f(at.life, (seat.spot ? 1 - left * left : seat.grow) * 1.2, seat.strength);
            /* A halo under every twelfth protein adds up to a glow where the tree is dense. */
            if (halos) {
              aim(tree, HALO);
              gl.uniform1f(at.soft, 2);
              gl.uniform4f(at.ink, 0.07, 0.1, 0.16, 0.46);
              gl.uniform4f(at.bulk, 6 * glow, 6 * glow, 13 * glow, 14 * glow);
              gl.drawArrays(gl.POINTS, 0, Math.floor(tree.count / HALO));
            }
            aim(tree, 1);
            gl.uniform1f(at.soft, 0);
            gl.uniform4f(at.ink, 0.46, 0.46, 0.5, 0.5);
            gl.drawElements(gl.LINES, tree.pairCount, gl.UNSIGNED_SHORT, 2 * tree.pairs);
            /* The branches above reach every protein. Where neighbors sit within a pixel or two of each other,
               a dot on every second or third one reads the same as a dot on each, and costs far less. */
            var skip = clamp(Math.round(5 / (tree.gap * seat.radius * ratio)), 1, 3);
            /* Beside the spotlight the other trees stand back in the shade, where the thinnest set of dots will do. */
            if (!seat.spot && (hero > 0.5 || lean)) { skip = 3; } else if (lean && skip < 2) { skip = 2; }
            if (skip > 1) { aim(tree, skip); }
            gl.uniform1f(at.soft, 1);
            gl.uniform4f(at.ink, 0.42, 0.45, 0.4, 0.5);
            gl.uniform4f(at.bulk, 1.15 * fine * bold, 0.8 * fine * bold, 1.5 * fine * bold, fine * bold);
            gl.drawArrays(gl.POINTS, 0, Math.floor(tree.count / skip));
          });
        }
      };
    }

    /* The 2D canvas draws the branches of each limb as one path, still and only when the page moves. */
    function flatPainter() {
      var fresh = canvas.cloneNode(false), context = null;
      canvas.parentNode.replaceChild(fresh, canvas);
      canvas = fresh;
      context = canvas.getContext("2d");
      if (!context) { return null; }
      return {
        moves: false,
        resize: function () { context.setTransform(ratio, 0, 0, ratio, 0, 0); },
        draw: function (shown) {
          context.clearRect(-1, -1, width + 2, height + 2);
          context.lineWidth = 0.7;
          shown.forEach(function (seat) {
            var tree = seat.tree, paths = tree.palette.map(function () { return new Path2D(); }), first = tree.offset_nodes, turn = seat.spin, scale = seat.radius / tree.unit;
            function spot(node, path, verb) {
              var i = 6 * (first + node), x = shorts[i], y = shorts[i + 1], z = shorts[i + 2];
              path[verb](width / 2 + seat.x + (turn[0] * x + turn[3] * y + turn[6] * z) * scale, height / 2 + seat.y + (turn[1] * x + turn[4] * y + turn[7] * z) * scale);
            }
            for (var p = tree.pairs; p < tree.pairs + tree.pairCount; p += 2) {
              var path = paths[small[STRIDE * (first + pairs[p + 1]) + 8]];
              spot(pairs[p], path, "moveTo"); spot(pairs[p + 1], path, "lineTo");
            }
            context.globalAlpha = 0.6 * seat.strength;
            paths.forEach(function (path, limb) { context.strokeStyle = "rgb(" + tree.palette[limb].join(",") + ")"; context.stroke(path); });
          });
          context.globalAlpha = 1;
        }
      };
    }

    var painter = glPainter() || flatPainter();
    if (!painter) { canvas.remove(); scrim.remove(); return; }

    /* Pair scroll positions with camera heights, so an organism is in view while its section is. */
    function chart() {
      var reach = Math.max(1, document.documentElement.scrollHeight - height), path = index.camera_path;
      var sections = path.map(function (stop) { return document.getElementById(stop[0]); });
      knots = [];
      if (sections.every(Boolean)) {
        path.forEach(function (stop, i) {
          var box = sections[i].getBoundingClientRect(), top = box.top + window.scrollY;
          /* The first section stands for the top of the page, whatever it holds. */
          knots.push([i === 0 ? 0 : clamp(top + box.height / 2 - height / 2, 0, reach), stop[1]]);
        });
        if (portal) { light(); }
      } else {
        /* Elsewhere the trees pass at under half the pace of the page, however long it is. */
        var first = path[0][1], end = path[path.length - 1][1];
        knots = [[0, first], [reach, Math.min(end, first + 0.45 * reach / unit)]];
      }
    }
    /* The spotlight stands level with its box in the hero. On a narrow window, where the box comes
       after the text, the tree waits in the middle of the window until the box has reached it. */
    function light() {
      var box = portal.getBoundingClientRect(), level = box.top + window.scrollY + box.height / 2 - height / 2;
      stage.end = 0.78 * portal.closest(".hero").offsetHeight;
      if (slim.matches) {
        stage.x = 0; stage.y = 0; stage.radius = Math.min(0.62 * width, 0.4 * height);
        var wait = clamp(level, 0, knots[1][0]);
        knots.splice(1, 0, [wait, top]);
        stage.end = Math.max(stage.end, wait);
      } else {
        stage.x = SPOT * width; stage.y = level; stage.radius = Math.min(0.262 * width, 0.47 * height);
      }
    }
    /* 1 at the top of the page, and 0 once the hero has mostly gone by. */
    function share_at(scroll) {
      if (!portal) { return 0; }
      var gone = clamp(scroll / stage.end, 0, 1);
      return 1 - gone * gone * (3 - 2 * gone);
    }
    /* The stylesheet turns this one number into the opacity of the canvas and the shape of the scrim. */
    function wear() {
      if (hero === worn || (Math.abs(hero - worn) < 0.002 && hero > 0 && hero < 1)) { return; }
      worn = hero;
      canvas.style.setProperty("--hero", hero.toFixed(3)); scrim.style.setProperty("--hero", hero.toFixed(3));
    }
    function height_at(scroll) {
      for (var i = 1; i < knots.length; i += 1) {
        if (scroll <= knots[i][0]) {
          var from = knots[i - 1], share = (scroll - from[0]) / Math.max(1, knots[i][0] - from[0]);
          return from[1] + (knots[i][1] - from[1]) * clamp(share, 0, 1);
        }
      }
      return knots[knots.length - 1][1];
    }

    function sharpness() {
      var cap = painter && !painter.moves ? 1 : SHARP[quality];
      var fit = Math.sqrt(PIXELS / (width * height));
      return Math.min(window.devicePixelRatio || 1, cap, cap < 1 ? fit : Math.max(1, fit));
    }
    function resize() {
      width = Math.max(1, canvas.clientWidth); height = Math.max(1, canvas.clientHeight);
      ratio = sharpness();
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      /* A tall phone window fits less across, so its trees shrink less than its width does. */
      unit = Math.sqrt(width * height);
      spent = 0; frames = 0;
      painter.resize();
      chart();
      ask();
    }

    function place(seat, step) {
      var order = seat.order, way = order % 2 ? -1 : 1, away = 1 / (1 + seat.home[2]), still = paused || !painter.moves;
      if (seat.leaving) { seat.fade = still ? 0 : seat.fade - step / LEAVE; }
      if (seat.spot) {
        seat.x = stage.x + drift[0] * 16;
        seat.y = stage.y + (top - camera) * unit * 1.12 + drift[1] * 12;
        seat.radius = stage.radius * (0.86 + 0.14 * seat.fade);
        seat.strength = seat.fade * seat.fade;
      } else {
        seat.x = seat.home[0] * width / 2 + drift[0] * away * 26;
        seat.y = (seat.home[1] - camera) * unit * away * 1.12 + drift[1] * away * 18;
        seat.radius = seat.reach * unit;
        /* Around the spotlight the others step back, and the one that is standing in it leaves its seat at home empty. */
        var veil = seat === side && slim.matches ? 0 : 1 - hero * (seat.tree === chosen ? 1 : 0.5);
        seat.veil = still ? veil : seat.veil + (veil - seat.veil) * (1 - Math.exp(-step * 6));
        seat.strength = (0.62 + 0.38 * away) * seat.veil * seat.fade;
      }
      var limit = seat.radius * 1.07;
      seat.seen = seat.strength > 0.004 && Math.abs(seat.y) < height / 2 + limit && Math.abs(seat.x) < width / 2 + limit;
      if (!seat.seen) { return; }
      seat.grow = still ? 1 : Math.min(1, seat.grow + step / (seat.spot ? RISE : GROW));
      /* A slow roll in the plane of the page, with a small lean both ways that shows the dome. */
      var roll = order * 1.3 + way * clock * (seat.spot ? 0.03 : 0.016);
      var yaw = 0.3 * Math.sin(clock * 0.13 + order * 1.7) + drift[0] * 0.1, pitch = 0.24 * Math.cos(clock * 0.11 + order * 2.3) - drift[1] * 0.08;
      var cr = Math.cos(roll), sr = Math.sin(roll), cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), s = seat.spin;
      /* pitch * yaw * roll, by columns */
      s[0] = cy * cr; s[1] = cp * sr + sp * sy * cr; s[2] = sp * sr - cp * sy * cr;
      s[3] = -cy * sr; s[4] = cp * cr - sp * sy * sr; s[5] = sp * cr + cp * sy * sr;
      s[6] = sy; s[7] = -sp * cy; s[8] = cp * cy;
      if (seat.spot) { apply(seat.orbit, s); }
    }
    function render(step) {
      hero = share_at(glide);
      seats.forEach(function (seat) { place(seat, step); });
      seats = seats.filter(function (seat) { return !seat.leaving || seat.fade > 0; });
      /* The deepest tree goes down first, and the spotlight last. */
      painter.draw(seats.filter(function (seat) { return seat.seen; }).sort(function (a, b) { return a.spot - b.spot || b.leaving - a.leaving || b.home[2] - a.home[2]; }));
      if (portal) { wear(); }
      name();
    }

    /* Let go, the spotlight tree coasts to a stop, and sent home it turns back to where it started. */
    function coast(step) {
      if (!spot || held) { return; }
      if (homing) {
        var ease = 1 - Math.exp(-step * 5), sign = spot.orbit[0] < 0 ? -1 : 1;
        spot.orbit = unitary(spot.orbit.map(function (part, i) { return sign * part + ((i ? 0 : 1) - sign * part) * ease; }));
        if (spot.orbit[0] > 0.99999) { spot.orbit = [1, 0, 0, 0]; homing = false; }
      } else if (Math.abs(spinning[0]) + Math.abs(spinning[1]) + Math.abs(spinning[2]) > 0.004) {
        spot.orbit = turned(about(spinning[0] * step, spinning[1] * step, spinning[2] * step), spot.orbit);
        spinning = spinning.map(function (rate) { return rate * Math.exp(-step * 2.6); });
      }
    }

    /* A machine that cannot hold the rate steps down in order: HiDPI sharpness, halos and extra dots,
       half rate (30 fps), sub-native scale, and finally still mode so scrolling never stutters. */
    var spent = 0, frames = 0;
    function watch(gap) {
      if (gap > 0.25) { spent = 0; frames = 0; return; }
      spent += gap; frames += 1;
      var need = half ? 30 : 45;
      if (frames < need) { return; }
      var mean = spent / frames, limit = half ? 0.042 : 0.0205, before = sharpness();
      spent = 0; frames = 0;
      if (mean <= limit) { return; }
      if (before > 1) {
        while (quality < SHARP.length - 1 && SHARP[quality] >= 1 && sharpness() >= before) { quality += 1; }
        if (sharpness() < before) { resize(); return; }
      }
      if (halos || !lean) { halos = false; lean = true; return; }
      if (!half) { half = true; every = Math.max(1, Math.floor(1 / (30 * refresh) + 0.08)); return; }
      if (quality < SHARP.length - 1) {
        quality = SHARP.length - 1;
        if (sharpness() < before) { resize(); return; }
      }
      if (mean > 0.055 && !forced) { paused = true; label(); }
    }
    /* A screen faster than 100 Hz skips refreshes in a fixed rhythm, which keeps an even
       pace of at least 60 a second (or 30 when stepped down) and leaves the card to the rest of the page. */
    var beat = 0, every = 1, refresh = 1 / 60, seen = 0;
    function tick(now) {
      if (paused || document.hidden) { running = false; return; }
      var since = (now - seen) / 1000;
      seen = now;
      if (since > 0.002 && since < 0.05) {
        refresh += (Math.min(since, 1.5 * refresh) - refresh) * 0.05;
        every = Math.max(1, Math.floor(1 / ((half ? 30 : 60) * refresh) + 0.08));
      }
      beat += 1;
      if (!held && beat % every) { requestAnimationFrame(tick); return; }
      var gap = Math.max(0, (now - last) / 1000), step = Math.min(0.05, gap);
      last = now;
      if (!held) { watch(gap); }
      clock += step;
      camera += (height_at(window.scrollY) - camera) * (1 - Math.exp(-step * 5));
      glide += (window.scrollY - glide) * (1 - Math.exp(-step * 9));
      if (Math.abs(window.scrollY - glide) < 0.5) { glide = window.scrollY; }
      coast(step);
      for (var axis = 0; axis < 2; axis += 1) { drift[axis] += (pointer[axis] - drift[axis]) * (1 - Math.exp(-step * 1.8)); }
      render(step);
      requestAnimationFrame(tick);
    }
    /* Paused, the page still needs a new drawing when it scrolls or changes size. */
    function ask() {
      if (running || queued || document.hidden) { return; }
      queued = true;
      requestAnimationFrame(function () {
        queued = false;
        if (running) { return; }
        glide = window.scrollY; camera = height_at(glide);
        render(0);
      });
    }
    function wake() {
      if (paused || !painter.moves || document.hidden) { ask(); return; }
      if (!running) { running = true; last = performance.now(); seen = last; every = Math.max(1, Math.floor(1 / ((half ? 30 : 60) * refresh) + 0.08)); spent = 0; frames = 0; requestAnimationFrame(tick); }
    }

    /* The pill in the corner names the organism in view and stops the motion. */
    var pill = make("aside", painter.moves ? "canopy-pill" : "canopy-pill plain"), bead = make("i", "", pill), words = make(portal ? "button" : "div", "canopy-next", pill);
    var who = make("span", "canopy-who", words), latin = make("em", "", who), short = make("em", "canopy-short", who), size = make("span", "", who), total = make("span", "canopy-total", words);
    var button = null, named = null;
    pill.setAttribute("aria-label", "Background proteomes");
    bead.setAttribute("aria-hidden", "true");
    total.textContent = grouped(count) + " proteins · " + organisms.length + " proteomes";
    if (painter.moves) {
      button = make("button", "canopy-play", pill);
      button.type = "button";
      button.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path class="stop" d="M2.5 1.5h2.4v9H2.5zM7.1 1.5h2.4v9H7.1z"/><path class="go" d="M3 1.2 10.4 6 3 10.8z"/></svg>';
      /* A mouse click lets go of the button, so the pill can close again. The keyboard keeps its place. */
      button.addEventListener("click", function (event) { paused = !paused; if (!paused) { forced = true; } label(); wake(); if (event.detail) { button.blur(); } });
    }
    function label() {
      if (!button) { return; }
      var text = paused ? "Play background motion" : "Pause background motion";
      pill.classList.toggle("still", paused);
      button.setAttribute("aria-label", text); button.title = text;
    }
    function name() {
      var best = null, least = Infinity;
      seats.forEach(function (seat) {
        if (seat.leaving || seat === side) { return; }
        /* The one already named holds on a little, so the pill does not flicker between two. */
        var gap = Math.abs((seat.spot ? top : seat.home[1]) - camera) - (seat.tree === named ? 0.05 : 0);
        /* The spotlight gives up its name as the hero goes by, before its last branches have left the window. */
        if (seat.spot) { gap += 0.6 * (1 - hero); }
        if (gap < least) { least = gap; best = seat.tree; }
      });
      if (best === named) { return; }
      named = best;
      latin.textContent = best.name; short.textContent = best.name.replace(/^(\w)\w+/, "$1."); size.textContent = " · " + grouped(best.count);
      who.title = best.common_name;
      pill.style.setProperty("--hue", best.palette[0].join(","));
    }

    /* The hero: a box that turns the tree behind it, and a button for each organism. */
    function choose(tree) {
      if (tree === chosen) { return; }
      var before = chosen;
      chosen = tree;
      function hand(seat, next) {
        if (!paused && painter.moves) {
          var ghost = Object.assign({}, seat, { leaving: true, spin: new Float32Array(9) });
          seats = seats.filter(function (other) { return !other.leaving || other.spot !== seat.spot; }).concat(ghost);
        }
        seat.tree = next; seat.order = organisms.indexOf(next); seat.grow = 0; seat.orbit = [1, 0, 0, 0];
      }
      hand(spot, tree);
      spinning = [0, 0, 0]; homing = false;
      /* The neighbor at the edge trades places with the first organism, so no tree shows twice. */
      var edge = organisms[1];
      if (tree === edge) { hand(side, organisms[0]); } else if (before === edge) { hand(side, edge); }
      tell();
      wake();
    }
    var chips = portal ? Array.prototype.slice.call(document.querySelectorAll("[data-organism]")) : [], title = document.getElementById("hero-cosmos-name");
    function tell() {
      chips.forEach(function (chip) { chip.setAttribute("aria-pressed", String(chip.dataset.organism === chosen.slug)); });
      if (title) {
        title.textContent = "";
        make("em", "", title).textContent = chosen.name;
        make("span", "", title).textContent = grouped(chosen.count) + " proteins";
      }
      portal.setAttribute("aria-label", "The " + chosen.name + " proteome, " + grouped(chosen.count) + " proteins drawn as a branching tree. Drag or use the left and right arrow keys to turn it, and press R to turn it back.");
    }
    function send_home() {
      if (!spot || spot.orbit[0] === 1) { return; }
      spinning = [0, 0, 0];
      if (paused || !painter.moves) { spot.orbit = [1, 0, 0, 0]; } else { homing = true; }
      wake();
    }
    /* In the hero the pill puts the next organism in the spotlight, and below it the page moves on to the next one down. */
    function advance() {
      if (hero > 0.4) { choose(organisms[(organisms.indexOf(chosen) + 1) % organisms.length]); return; }
      var now = camera, down = seats.filter(function (seat) { return !seat.spot && seat !== side; }).sort(function (a, b) { return a.home[1] - b.home[1]; });
      down.forEach(function (seat) { if (seat.tree === named) { now = Math.max(now, seat.home[1]); } });
      var next = down.filter(function (seat) { return seat.home[1] > now + 0.01; })[0], goal = 0;
      for (var i = 1; next && i < knots.length; i += 1) {
        var from = knots[i - 1], to = knots[i];
        goal = to[0];
        if (to[1] >= next.home[1]) { goal = from[0] + (to[0] - from[0]) * (next.home[1] - from[1]) / Math.max(1e-6, to[1] - from[1]); break; }
      }
      window.scrollTo({ top: goal, behavior: motion.matches ? "auto" : "smooth" });
    }
    if (portal) {
      chips.forEach(function (chip) {
        var tree = organisms.filter(function (one) { return one.slug === chip.dataset.organism; })[0];
        chip.style.setProperty("--hue", tree.palette[0].join(",")); chip.style.setProperty("--tail", tree.palette[tree.palette.length >> 1].join(","));
        chip.addEventListener("click", function () { choose(tree); });
      });
      words.type = "button"; words.title = "Next organism";
      words.addEventListener("click", function (event) { advance(); if (event.detail) { words.blur(); } });
      tell();

      portal.addEventListener("pointerdown", function (event) {
        if (held || event.button) { return; }
        held = { id: event.pointerId, x: event.clientX, y: event.clientY, when: event.timeStamp };
        spinning = [0, 0, 0]; homing = false;
        portal.setPointerCapture(event.pointerId);
        portal.classList.add("held");
      });
      portal.addEventListener("pointermove", function (event) {
        if (!held || event.pointerId !== held.id) { return; }
        var dx = event.clientX - held.x, dy = event.clientY - held.y, gap = Math.max(1, event.timeStamp - held.when) / 1000;
        if (!dx && !dy) { return; }
        /* A pull across the middle tips the tree over, and a pull around its rim rolls it like a wheel. */
        var px = held.x - width / 2 - spot.x, py = held.y - height / 2 - spot.y, far = Math.sqrt(px * px + py * py) / spot.radius;
        var rim = clamp((far - 0.7) / 0.4, 0, 1), rate = (1 - rim) / (0.62 * spot.radius);
        var turn = [-dy * rate, dx * rate, rim * (px * dy - py * dx) / Math.max(1, px * px + py * py)];
        spot.orbit = turned(about(turn[0], turn[1], turn[2]), spot.orbit);
        spinning = spinning.map(function (was, i) { return clamp(0.6 * was + 0.4 * turn[i] / gap, -5, 5); });
        held.x = event.clientX; held.y = event.clientY; held.when = event.timeStamp;
        ask();
      });
      var drop = function (event) {
        if (!held || event.pointerId !== held.id) { return; }
        /* A pointer that rested before it let go leaves the tree where it is. */
        if (event.type !== "pointerup" || event.timeStamp - held.when > 90) { spinning = [0, 0, 0]; }
        held = null;
        spent = 0; frames = 0;
        portal.classList.remove("held");
      };
      ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (kind) { portal.addEventListener(kind, drop); });
      portal.addEventListener("dblclick", send_home);
      portal.addEventListener("keydown", function (event) {
        var way = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!way || event.ctrlKey || event.metaKey || event.altKey) { return; }
        event.preventDefault();
        homing = false; spot.orbit = turned(about(0, 0.16 * way, 0), spot.orbit);
        ask();
      });
      window.addEventListener("keydown", function (event) {
        if (event.ctrlKey || event.metaKey || event.altKey || hero < 0.2 || event.target.closest && event.target.closest("input, textarea, select, [contenteditable]")) { return; }
        if (event.key === "Escape" || event.key === "r" || event.key === "R") { send_home(); }
      });
    }
    label();
    document.body.appendChild(pill);

    var resizeTimer = 0;
    window.addEventListener("resize", function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 60); });
    window.addEventListener("scroll", function () { if (!running) { ask(); } }, { passive: true });
    window.addEventListener("pointermove", function (event) {
      if (event.pointerType === "mouse" && !held) { pointer[0] = 1 - 2 * event.clientX / width; pointer[1] = 1 - 2 * event.clientY / height; }
    }, { passive: true });
    document.addEventListener("visibilitychange", wake);
    if (motion.addEventListener) { motion.addEventListener("change", function () { paused = motion.matches; label(); wake(); }); }
    /* Late images and fonts move the sections, so the path is charted again when the page changes height. */
    if (window.ResizeObserver) { new ResizeObserver(function () { chart(); if (!running) { ask(); } }).observe(document.body); }
    resize();
    glide = window.scrollY; camera = height_at(glide); hero = share_at(glide);
    if (portal) { wear(); }
    /* Once the canvas has faded in, its opacity follows the scroll without a transition in the way. */
    setTimeout(function () { canvas.classList.add("set"); }, 1000);
    requestAnimationFrame(function () { canvas.classList.add("in"); scrim.classList.add("in"); pill.classList.add("in"); });
    wake();
  }

  function load() {
    fetch(new URL("proteome_canopy.json", base), { cache: "no-cache" }).then(function (reply) {
      if (!reply.ok) { throw new Error("proteome_canopy.json: " + reply.status); }
      return reply.json();
    }).then(function (index) {
      var file = new URL("proteome_canopy.bin", base);
      file.searchParams.set("v", index.digest);
      return fetch(file).then(function (reply) {
        if (!reply.ok) { throw new Error("proteome_canopy.bin: " + reply.status); }
        return reply.arrayBuffer();
      }).then(function (buffer) { start(index, buffer); });
    }).catch(function (error) { console.warn("The proteome canopy did not load.", error); });
  }
  /* The background waits for the page itself, so it never slows the first paint. In the hero it is
     part of the first view, so there it starts as soon as the page has been read. */
  function soon() { if (window.requestIdleCallback) { window.requestIdleCallback(load, { timeout: 1200 }); } else { setTimeout(load, 200); } }
  if (portal) { load(); } else if (document.readyState === "complete") { soon(); } else { window.addEventListener("load", soon, { once: true }); }
})();
