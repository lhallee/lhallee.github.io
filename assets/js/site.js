(function () {
  "use strict";

  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var SVG = "http://www.w3.org/2000/svg";
  var TEAL = [94, 234, 212];
  var AMBER = [251, 182, 94];

  /* Small deterministic generator, so every visitor sees the same decorative layouts. */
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

  function svgNode(name, attributes, parent) {
    var node = document.createElementNS(SVG, name);
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    if (parent) { parent.appendChild(node); }
    return node;
  }

  function rgba(color, alpha) {
    return "rgba(" + color[0] + "," + color[1] + "," + color[2] + "," + alpha.toFixed(3) + ")";
  }

  /* The data files hold typed arrays as base64 text. */
  function bytes(text) {
    var raw = atob(text), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i += 1) { out[i] = raw.charCodeAt(i); }
    return out;
  }

  function onScreen(element) {
    var box = element.getBoundingClientRect();
    return box.bottom > 0 && box.top < window.innerHeight;
  }

  /* Compile a WebGL program, or return null where it does not build. */
  function glProgram(gl, vertexSource, fragmentSource) {
    var program = gl.createProgram();
    var built = [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]].every(function (part) {
      var made = gl.createShader(part[0]);
      gl.shaderSource(made, part[1]); gl.compileShader(made); gl.attachShader(program, made);
      return gl.getShaderParameter(made, gl.COMPILE_STATUS);
    });
    if (!built) { return null; }
    gl.linkProgram(program);
    return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
  }

  function glContext(canvas) {
    try { return canvas.getContext("webgl", { antialias: true, premultipliedAlpha: true }); } catch (error) { return null; }
  }

  /* A canvas that has been asked for WebGL cannot give a 2D context, so a fallback starts from a fresh one. */
  function freshCanvas(canvas) {
    var fresh = canvas.cloneNode(false);
    canvas.parentNode.replaceChild(fresh, canvas);
    return fresh;
  }

  /* Keep a drawing slowly turning, let the pointer turn it, and stop it off screen. The painter
     holds resize(width, height, ratio) and draw(angle, tilt, share), where share is how much of the
     drawing has been revealed. The turn, options.spin, is in radians a second. */
  function turntable(canvas, painter, options) {
    var angle = options.angle, tilt = options.tilt, share = reducedMotion ? 1 : 0;
    function resize() {
      var ratio = Math.min(window.devicePixelRatio || 1, 2), width = canvas.clientWidth, height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      painter.resize(width, height, ratio);
    }
    function draw() { painter.draw(angle, tilt, share); }

    var running = false, visible = onScreen(canvas), dragging = false, lastX = 0, lastY = 0, began = 0, settle = 0, last = 0;
    function tick(now) {
      var step = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      if (!dragging) { angle += options.spin * step; }
      if (share < 1) {
        if (!began) { began = performance.now(); }
        share = Math.min(1, (performance.now() - began) / options.reveal);
      }
      draw();
      if (visible && !document.hidden && !reducedMotion) { requestAnimationFrame(tick); } else { running = false; }
    }
    function start() {
      if (reducedMotion || document.hidden) { share = 1; draw(); return; }
      if (visible && !running) {
        running = true; last = performance.now(); requestAnimationFrame(tick);
        /* A throttled tab may never run a frame, so finish a drawing that is on screen on a timer too. */
        clearTimeout(settle);
        settle = setTimeout(function () { if (share < 1 && onScreen(canvas)) { share = 1; draw(); } }, options.reveal + 1200);
      }
    }

    /* The front of the drawing follows the pointer in both directions. */
    canvas.addEventListener("pointerdown", function (event) {
      dragging = true; lastX = event.clientX; lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", function (event) {
      if (!dragging) { return; }
      angle += (event.clientX - lastX) * 0.008;
      tilt = Math.max(-0.9, Math.min(0.9, tilt - (event.clientY - lastY) * 0.006));
      lastX = event.clientX; lastY = event.clientY;
      if (reducedMotion) { draw(); }
    });
    function release() { dragging = false; }
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);

    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { resize(); draw(); }, 120);
    });
    canvas.addEventListener("webglcontextrestored", function () { resize(); draw(); });
    document.addEventListener("visibilitychange", start);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        if (visible) { start(); }
      }).observe(canvas);
    }
    resize();
    start();
  }

  /* Points and links in three dimensions on the 2D canvas, shaded by depth, for a browser without WebGL.
     The model holds x, y, z, color, and links (index pairs). */
  function chainPainter(canvas, model, options) {
    var context = canvas.getContext("2d");
    var count = model.x.length, links = model.links, linkCount = links.length / 2;
    var px = new Float32Array(count), py = new Float32Array(count), depth = new Float32Array(count);
    /* Marks are drawn in batches by depth and color, far ones first. */
    var LEVELS = 10, shades = [], shade = new Uint8Array(count);
    for (var d = 0; d < count; d += 1) {
      var at = shades.indexOf(model.color[d]);
      if (at < 0) { at = shades.length; shades.push(model.color[d]); }
      shade[d] = at;
    }
    var width = 0, height = 0, scale = 1;
    return {
      resize: function (wide, tall, ratio) {
        width = wide; height = tall;
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        scale = Math.min(height / (2 * options.halfHeight), width / (2 * options.halfWidth));
      },
      draw: function (angle, tilt, share) {
        var cosA = Math.cos(angle), sinA = Math.sin(angle), cosT = Math.cos(tilt), sinT = Math.sin(tilt), shown = Math.ceil(share * count);
        for (var i = 0; i < count; i += 1) {
          var x = model.x[i] * cosA + model.z[i] * sinA, z = model.z[i] * cosA - model.x[i] * sinA;
          var y = model.y[i] * cosT - z * sinT, zz = model.y[i] * sinT + z * cosT;
          var perspective = options.camera / (options.camera - zz);
          px[i] = width / 2 + x * perspective * scale; py[i] = height / 2 + y * perspective * scale; depth[i] = zz;
        }
        var lines = [], key, path;
        for (var k = 0; k < linkCount; k += 1) {
          var from = links[2 * k], to = links[2 * k + 1];
          if (to >= shown) { continue; }
          var near = Math.min(1, Math.max(0, ((depth[from] + depth[to]) / 2 + options.depth) / (2 * options.depth)));
          key = Math.min(LEVELS - 1, Math.floor(near * LEVELS)) * shades.length + shade[to];
          path = lines[key] || (lines[key] = new Path2D());
          path.moveTo(px[from], py[from]); path.lineTo(px[to], py[to]);
        }
        context.clearRect(-1, -1, width + 2, height + 2);
        context.lineCap = "round";
        for (var level = 0; level < LEVELS; level += 1) {
          var front = (level + 0.5) / LEVELS;
          for (var s = 0; s < shades.length; s += 1) {
            key = level * shades.length + s;
            if (!lines[key]) { continue; }
            /* A dark stroke under each layer separates it from the chain behind. */
            context.lineWidth = 3 + 3.4 * front; context.strokeStyle = "rgba(7,9,13,0.7)"; context.stroke(lines[key]);
            context.lineWidth = 1.1 + 1.7 * front; context.strokeStyle = rgba(shades[s], 0.2 + 0.78 * front * front); context.stroke(lines[key]);
          }
        }
      }
    };
  }

  /* A protein drawn as a ribbon from its C-alpha positions alone. Helices and strands are read from the
     distances between nearby residues, and the flat side of the ribbon follows the turn of the chain.
     The mesh sits on the graphics card, which lights it and settles what hides what. */
  function ribbonMesh(chains, colorOf) {
    var SIDES = 8, STEPS = 4, COIL = 0, HELIX = 1, STRAND = 2;
    var place = [], facing = [], color = [], faces = [];
    function minus(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
    function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
    function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
    function unit(a) { var size = Math.sqrt(dot(a, a)) || 1; return [a[0] / size, a[1] / size, a[2] / size]; }
    function apart(a, b) { var d = minus(a, b); return Math.sqrt(dot(d, d)); }
    /* Each entry moves halfway to the mean of its two neighbors, where `free` allows it. */
    function relax(list, free) {
      return list.map(function (at, i) {
        if (i === 0 || i === list.length - 1 || !free(i)) { return at; }
        return at.map(function (value, axis) { return 0.5 * value + 0.25 * (list[i - 1][axis] + list[i + 1][axis]); });
      });
    }

    var runs = [], all = [];
    chains.forEach(function (chain) {
      var run = null;
      for (var k = 0; k < chain.ca.length; k += 3) {
        var at = [chain.ca[k] / 10, -chain.ca[k + 1] / 10, chain.ca[k + 2] / 10];
        /* The chain breaks where residues are missing from the structure. */
        if (!run || apart(run.ca[run.ca.length - 1], at) > 4.3) { run = { ca: [], color: colorOf[chain.id] }; runs.push(run); }
        run.ca.push(at);
      }
    });
    runs.forEach(function (run, r) { run.ca.forEach(function (at, i) { all.push([at, r, i]); }); });

    /* Keep a kind of residue only where it runs for at least `least` in a row. */
    function keepRuns(kind, which, least) {
      for (var i = 0; i < kind.length; i += 1) {
        var end = i;
        while (end < kind.length && kind[end] === which) { end += 1; }
        if (end > i && end - i < least) { for (var j = i; j < end; j += 1) { kind[j] = COIL; } }
        i = Math.max(i, end - 1);
      }
    }
    runs.forEach(function (run, r) {
      var ca = run.ca, n = ca.length, i, j;
      if (n < 4) { return; }
      var kind = ca.map(function () { return COIL; });
      for (i = 0; i + 3 < n; i += 1) {
        var two = apart(ca[i], ca[i + 2]), three = apart(ca[i], ca[i + 3]);
        if (two > 4.9 && two < 6 && three > 4.4 && three < 6) { kind[i] = kind[i + 1] = kind[i + 2] = kind[i + 3] = HELIX; }
      }
      keepRuns(kind, HELIX, 6);
      /* A strand is stretched out and lies beside another stretch of chain. */
      for (i = 1; i < n - 1; i += 1) {
        if (kind[i] !== COIL || apart(ca[i - 1], ca[i + 1]) < 6) { continue; }
        for (j = 0; j < all.length; j += 1) {
          var other = all[j];
          if ((other[1] !== r || Math.abs(other[2] - i) > 2) && apart(ca[i], other[0]) < 5.7) { kind[i] = STRAND; break; }
        }
      }
      for (i = 1; i < n - 1; i += 1) { if (kind[i] === COIL && kind[i - 1] === STRAND && kind[i + 1] === STRAND) { kind[i] = STRAND; } }
      keepRuns(kind, STRAND, 3);

      /* The width of the ribbon points along the binormal, kept from flipping between residues. */
      var across = ca.map(function (at, k) {
        var m = Math.min(n - 2, Math.max(1, k));
        return unit(cross(minus(ca[m], ca[m - 1]), minus(ca[m + 1], ca[m])));
      });
      for (i = 1; i < n; i += 1) { if (dot(across[i], across[i - 1]) < 0) { across[i] = across[i].map(function (value) { return -value; }); } }
      function loose(k) { return kind[k] !== HELIX; }
      function anywhere() { return true; }
      var line = relax(relax(ca, loose), loose);
      across = relax(relax(across, anywhere), anywhere);

      /* Half width and half thickness, in angstroms, with an arrowhead where a strand ends. */
      var WIDE = [0.42, 1.75, 1.5], THICK = [0.42, 0.36, 0.36], last = -1;
      var ends = kind.map(function (value, k) { var end = k; while (end + 1 < n && kind[end + 1] === value) { end += 1; } return end; });
      for (i = 0; i < n - 1; i += 1) {
        var p0 = line[Math.max(0, i - 1)], p1 = line[i], p2 = line[i + 1], p3 = line[Math.min(n - 1, i + 2)];
        for (var s = 0; s < STEPS + (i === n - 2 ? 1 : 0); s += 1) {
          var t = s / STEPS, t2 = t * t, t3 = t2 * t, center = [], along = [];
          for (var axis = 0; axis < 3; axis += 1) {
            var a = p0[axis], b = p1[axis], c = p2[axis], d = p3[axis];
            center.push(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3));
            along.push(0.5 * (c - a + 2 * (2 * a - 5 * b + 4 * c - d) * t + 3 * (3 * b - a - 3 * c + d) * t2));
          }
          along = unit(along);
          var side = across[i].map(function (value, k) { return value + (across[i + 1][k] - value) * t; });
          var lean = dot(side, along);
          side = unit(side.map(function (value, k) { return value - lean * along[k]; }));
          var normal = cross(along, side), ease = t * t * (3 - 2 * t);
          var half = WIDE[kind[i]] + (WIDE[kind[i + 1]] - WIDE[kind[i]]) * ease, deep = THICK[kind[i]] + (THICK[kind[i + 1]] - THICK[kind[i]]) * ease;
          var left = ends[i] - i - t;
          if (kind[i] === STRAND && left <= 1.5) { half = 0.42 + 2.1 * Math.max(0, left) / 1.5; }
          var tone = kind[i] === COIL ? 0.74 : 1, first = place.length / 3;
          for (var q = 0; q < SIDES; q += 1) {
            var turn = 6.283185 * (q + 0.5) / SIDES, u = Math.cos(turn), v = Math.sin(turn), skin = [];
            for (axis = 0; axis < 3; axis += 1) {
              place.push(center[axis] + side[axis] * u * half + normal[axis] * v * deep);
              skin.push(side[axis] * u / half + normal[axis] * v / deep);
            }
            skin = unit(skin);
            facing.push(skin[0], skin[1], skin[2]);
            color.push(run.color[0] * tone, run.color[1] * tone, run.color[2] * tone, 0);
          }
          if (last >= 0) {
            for (q = 0; q < SIDES; q += 1) {
              var next = (q + 1) % SIDES;
              faces.push(last + q, first + q, last + next, last + next, first + q, first + next);
            }
          }
          last = first;
        }
      }
    });
    return { place: new Float32Array(place), facing: new Float32Array(facing), color: new Uint8Array(color), faces: new Uint16Array(faces) };
  }

  /* Every pair of residues, one from each side of the interface, whose C-alpha atoms sit within `reach`
     angstroms, as six numbers a pair. */
  function interfaceContacts(chains, sides, reach) {
    function atoms(ids) {
      var out = [];
      chains.forEach(function (chain) {
        if (ids.indexOf(chain.id) < 0) { return; }
        for (var k = 0; k < chain.ca.length; k += 3) { out.push([chain.ca[k] / 10, -chain.ca[k + 1] / 10, chain.ca[k + 2] / 10]); }
      });
      return out;
    }
    var pairs = [], others = atoms(sides[1]);
    atoms(sides[0]).forEach(function (a) {
      others.forEach(function (b) {
        var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
        if (dx * dx + dy * dy + dz * dz <= reach * reach) { pairs.push(a[0], a[1], a[2], b[0], b[1], b[2]); }
      });
    });
    return pairs;
  }

  /* The spare byte of each vertex color holds how close the ribbon runs to a contact, so the interface glows. */
  function warmInterface(mesh, pairs) {
    var FADE = 7;
    for (var v = 0; v < mesh.place.length / 3; v += 1) {
      var nearest = FADE * FADE;
      for (var k = 0; k < pairs.length; k += 6) {
        var dx = mesh.place[3 * v] - (pairs[k] + pairs[k + 3]) / 2, dy = mesh.place[3 * v + 1] - (pairs[k + 1] + pairs[k + 4]) / 2, dz = mesh.place[3 * v + 2] - (pairs[k + 2] + pairs[k + 5]) / 2;
        nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz);
      }
      mesh.color[4 * v + 3] = Math.round(255 * (1 - Math.sqrt(nearest) / FADE));
    }
  }

  function ribbonPainter(canvas, mesh, options, contacts) {
    var gl = glContext(canvas);
    if (!gl) { return null; }
    var VERTEX = [
      "attribute vec3 place;",
      "attribute vec3 facing;",
      "attribute vec4 paint;",
      "uniform vec2 turn;",
      "uniform vec2 lean;",
      "uniform vec2 view;",
      "uniform vec2 lens;",
      "uniform vec2 rim;",
      "varying vec3 way;",
      "varying vec3 skin;",
      "varying float near;",
      "varying float warm;",
      "vec3 spun(vec3 p) {",
      "  float x = p.x * turn.x + p.z * turn.y;",
      "  float z = p.z * turn.x - p.x * turn.y;",
      "  return vec3(x, p.y * lean.x - z * lean.y, p.y * lean.y + z * lean.x);",
      "}",
      "void main() {",
      "  vec3 at = spun(place + facing * rim.x);",
      "  float zoom = lens.x / (lens.x - at.z);",
      "  near = clamp((at.z / lens.y + 1.0) / 2.0, 0.0, 1.0);",
      "  way = spun(facing) * vec3(1.0, -1.0, 1.0);",
      "  skin = paint.rgb;",
      "  warm = paint.a;",
      "  gl_Position = vec4(at.x * zoom * view.x, -at.y * zoom * view.y, (rim.y - at.z) / 200.0, 1.0);",
      "}"].join("\n");
    /* A key light from the upper left, a weak fill, a small highlight, a Fresnel rim that brightens where the
       surface turns away from the eye, a slow ember at the interface, and air that dims the far side. The first pass draws the mesh a little swollen in the page's own dark, which outlines every fold. */
    var FRAGMENT = [
      "precision mediump float;",
      "uniform float outline;",
      "uniform float pulse;",
      "varying vec3 way;",
      "varying vec3 skin;",
      "varying float near;",
      "varying float warm;",
      "void main() {",
      "  vec3 dark = vec3(0.024, 0.031, 0.045);",
      "  if (outline > 0.5) { gl_FragColor = vec4(dark, 1.0); return; }",
      "  vec3 n = normalize(way);",
      "  vec3 key = vec3(-0.46, 0.58, 0.67);",
      "  float lit = max(dot(n, key), 0.0);",
      "  float fill = max(dot(n, vec3(0.74, -0.25, 0.62)), 0.0);",
      "  float shine = pow(max(dot(n, vec3(-0.25, 0.32, 0.913)), 0.0), 34.0);",
      "  float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(n.z, 0.0, 1.0), 2.6);",
      "  float above = 0.45 + 0.55 * max(dot(n, vec3(-0.45, 0.84, 0.3)), 0.0);",
      "  vec3 color = skin * (0.22 + 0.74 * lit + 0.2 * fill) + vec3(0.95, 1.0, 0.98) * 0.42 * shine;",
      "  color += mix(skin, vec3(0.88, 0.97, 1.0), 0.5) * 0.78 * fresnel * above;",
      "  color += mix(skin, vec3(1.0, 0.95, 0.84), 0.55) * warm * warm * pulse;",
      "  float air = smoothstep(0.08, 0.72, near);",
      "  gl_FragColor = vec4(mix(dark + skin * 0.13, color, 0.16 + 0.84 * air), 1.0);",
      "}"].join("\n");
    /* The contacts: a row of beads along each pair, a spark that runs between the two residues, and a soft halo
       on each residue. All of them are points, and the graphics card moves them from the time alone. */
    var SPARK_VERTEX = [
      "attribute vec3 origin;",
      "attribute vec3 goal;",
      "attribute vec3 tune;",
      "uniform vec2 turn;",
      "uniform vec2 lean;",
      "uniform vec2 view;",
      "uniform vec2 lens;",
      "uniform vec3 beat;",
      "varying vec4 glow;",
      "void main() {",
      "  float phase = tune.y * 6.283185;",
      "  float runner = 1.0 - step(0.5, abs(tune.z - 1.0)), halo = step(1.5, tune.z);",
      "  float along = mix(tune.x, 0.5 - 0.5 * cos(beat.x * 1.7 + phase), runner);",
      "  vec3 p = mix(origin, goal, along);",
      "  float x = p.x * turn.x + p.z * turn.y;",
      "  float z = p.z * turn.x - p.x * turn.y;",
      "  vec3 at = vec3(x, p.y * lean.x - z * lean.y, p.y * lean.y + z * lean.x);",
      "  float zoom = lens.x / (lens.x - at.z);",
      "  float swell = 0.5 + 0.5 * sin(beat.x * 2.3 - phase - along * 3.0);",
      "  float size = mix(mix(1.15, 3.1, runner), 7.5 + 3.0 * swell, halo);",
      "  float power = mix(mix(0.35 + 0.5 * swell, 1.0, runner), 0.08 + 0.13 * swell, halo);",
      "  vec3 hue = mix(vec3(0.37, 0.92, 0.83), vec3(0.98, 0.71, 0.37), along);",
      "  glow = vec4(mix(hue, vec3(1.0, 0.98, 0.93), 0.65 * (1.0 - halo)), power * beat.y);",
      "  gl_Position = vec4(at.x * zoom * view.x, -at.y * zoom * view.y, (-1.2 - at.z) / 200.0, 1.0);",
      "  gl_PointSize = max(1.5, size * beat.z);",
      "}"].join("\n");
    var SPARK_FRAGMENT = [
      "precision mediump float;",
      "varying vec4 glow;",
      "void main() {",
      "  float away = max(0.0, 1.0 - 2.0 * length(gl_PointCoord - 0.5));",
      "  float cover = glow.a * away * away * (1.0 + 0.8 * away);",
      "  gl_FragColor = vec4(glow.rgb * cover, 0.4 * cover);",
      "}"].join("\n");
    var origins = [], goals = [], tunes = [], BEADS = 5;
    for (var c = 0; contacts && c < contacts.length; c += 6) {
      var seed = (c / 6 * 0.618034) % 1, marks = [[0, seed, 2], [1, seed, 2], [0, seed, 1]];
      for (var b = 0; b < BEADS; b += 1) { marks.push([(b + 0.5) / BEADS, seed, 0]); }
      marks.forEach(function (mark) {
        origins.push(contacts[c], contacts[c + 1], contacts[c + 2]); goals.push(contacts[c + 3], contacts[c + 4], contacts[c + 5]);
        tunes.push(mark[0], mark[1], mark[2]);
      });
    }

    var ribbon = null, spark = null, live = false, scale = 1, wide = 1, tall = 1, dense = 1;
    /* One program with its own buffers, and use() to hand them to the graphics card before it draws. */
    function pass(vertex, fragment, fields, uniforms) {
      var program = glProgram(gl, vertex, fragment);
      if (!program) { return null; }
      var made = { at: {}, use: function () {
        gl.useProgram(program);
        slots.forEach(function (slot) { gl.bindBuffer(gl.ARRAY_BUFFER, slot[1]); gl.enableVertexAttribArray(slot[0]); gl.vertexAttribPointer(slot[0], slot[2][2], slot[2][3], slot[2][4], 0, 0); });
      } };
      var slots = fields.map(function (field) {
        var buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, field[1], gl.STATIC_DRAW);
        return [gl.getAttribLocation(program, field[0]), buffer, field];
      });
      uniforms.forEach(function (name) { made.at[name] = gl.getUniformLocation(program, name); });
      return made;
    }
    function build() {
      ribbon = pass(VERTEX, FRAGMENT, [["place", mesh.place, 3, gl.FLOAT, false], ["facing", mesh.facing, 3, gl.FLOAT, false], ["paint", mesh.color, 4, gl.UNSIGNED_BYTE, true]],
        ["turn", "lean", "view", "lens", "rim", "outline", "pulse"]);
      if (!ribbon) { return false; }
      spark = tunes.length ? pass(SPARK_VERTEX, SPARK_FRAGMENT, [["origin", new Float32Array(origins), 3, gl.FLOAT, false], ["goal", new Float32Array(goals), 3, gl.FLOAT, false], ["tune", new Float32Array(tunes), 3, gl.FLOAT, false]],
        ["turn", "lean", "view", "lens", "beat"]) : null;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.faces, gl.STATIC_DRAW);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      return true;
    }
    function aim(at, angle, tilt) {
      gl.uniform2f(at.turn, Math.cos(angle), Math.sin(angle));
      gl.uniform2f(at.lean, Math.cos(tilt), Math.sin(tilt));
      gl.uniform2f(at.view, 2 * scale / wide, 2 * scale / tall);
      gl.uniform2f(at.lens, options.camera, options.depth);
    }
    live = build();
    if (!live) { return null; }
    canvas.addEventListener("webglcontextlost", function (event) { event.preventDefault(); live = false; });
    canvas.addEventListener("webglcontextrestored", function () { live = build(); });
    return {
      resize: function (width, height, ratio) {
        wide = width; tall = height; dense = ratio;
        scale = Math.min(height / (2 * options.halfHeight), width / (2 * options.halfWidth));
        gl.viewport(0, 0, canvas.width, canvas.height);
      },
      draw: function (angle, tilt, share) {
        if (!live) { return; }
        var shown = 3 * Math.floor(share * mesh.faces.length / 3), time = reducedMotion ? 1.3 : performance.now() / 1000 % 3600;
        /* The contacts light once both chains are drawn. */
        var lit = Math.max(0, Math.min(1, (share - 0.9) * 10));
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        ribbon.use(); aim(ribbon.at, angle, tilt);
        gl.uniform1f(ribbon.at.pulse, lit * (0.2 + 0.09 * Math.sin(time * 2.3)));
        gl.uniform1f(ribbon.at.outline, 1); gl.uniform2f(ribbon.at.rim, 0.5, 2.4);
        gl.drawElements(gl.TRIANGLES, shown, gl.UNSIGNED_SHORT, 0);
        gl.uniform1f(ribbon.at.outline, 0); gl.uniform2f(ribbon.at.rim, 0, 0);
        gl.drawElements(gl.TRIANGLES, shown, gl.UNSIGNED_SHORT, 0);
        if (!spark || lit === 0) { return; }
        /* A faint pass shows the contacts through the ribbon, and a bright one draws those in front of it. */
        spark.use(); aim(spark.at, angle, tilt);
        gl.enable(gl.BLEND); gl.depthMask(false);
        gl.disable(gl.DEPTH_TEST);
        gl.uniform3f(spark.at.beat, time, 0.3 * lit, scale * dense);
        gl.drawArrays(gl.POINTS, 0, tunes.length / 3);
        gl.enable(gl.DEPTH_TEST);
        gl.uniform3f(spark.at.beat, time, lit, scale * dense);
        gl.drawArrays(gl.POINTS, 0, tunes.length / 3);
        gl.depthMask(true); gl.disable(gl.BLEND);
      }
    };
  }

  /* Hero: the human proteome arranged by predicted interactions. Every point is a protein, laid
     out in three dimensions from its nearest neighbors, every branch joins two proteins the model
     expects to interact, and color marks the cluster a protein falls in. The drawing grows outward
     along the tree, then turns slowly. It is drawn with WebGL, where the graphics card turns every
     point and a frame costs the page almost nothing, and with the 2D canvas where WebGL is missing. */
  function initProteome(canvas) {
    var data = window.UNIVERSE;
    if (!data) { return; }
    var count = data.count, unit = data.unit;
    var points = new Int16Array(bytes(data.points).buffer), parent = new Uint16Array(bytes(data.parent).buffer);
    var cluster = bytes(data.cluster), groups = data.labels.length;
    /* Hues run around the wheel in the order that puts similar clusters side by side. */
    var hues = [[251, 182, 94], [253, 150, 90], [252, 129, 129], [244, 114, 182], [240, 171, 252], [196, 181, 253], [169, 156, 245], [129, 140, 248],
      [96, 165, 250], [125, 211, 252], [103, 232, 249], [94, 234, 212], [52, 211, 153], [134, 239, 172], [190, 242, 100], [253, 224, 71]];
    var palette = data.order.map(function (position) { return hues[position % hues.length]; });
    /* A branch much longer than its neighbors joins two far regions, and it is left undrawn. */
    var drawn = new Uint8Array(count), longest = data.longest * unit;
    for (var e = 1; e < count; e += 1) {
      var q = parent[e], ax = points[3 * e] - points[3 * q], ay = points[3 * e + 1] - points[3 * q + 1], az = points[3 * e + 2] - points[3 * q + 2];
      drawn[e] = ax * ax + ay * ay + az * az < longest * longest ? 1 : 0;
    }
    var LEVELS = 6;
    var px = new Float32Array(count), py = new Float32Array(count), level = new Uint8Array(count);
    var width = 0, height = 0, scale = 1, ratio = 1, narrow = false, camera = 3.6 * unit;
    /* The drawing turns about its vertical axis, so its widest reach on screen is set by each
       point's distance from that axis, a little enlarged by perspective when the point is near.
       Sizing to that reach keeps every protein inside the canvas at every angle. */
    var girth = 0;
    for (var g = 0; g < count; g += 1) {
      var gx = points[3 * g], gy = points[3 * g + 1], gz = points[3 * g + 2], rho = Math.sqrt(gx * gx + gz * gz);
      for (var turn = 0; turn < 1.3; turn += 0.2) {
        var across = rho * Math.cos(turn), toward = Math.sqrt(gy * gy + rho * rho * Math.sin(turn) * Math.sin(turn));
        girth = Math.max(girth, across * camera / (camera - toward));
      }
    }

    var angle = 0.4, tilt = 0.24, shown = reducedMotion ? count : 0;
    /* The cluster lit up, how strongly, and the one the reader is asking for, or -1 for none. */
    var focus = -1, strength = 0, wanted = -1;
    /* A click pins one cluster. The view then turns about that cluster's densest part, drawn closer, and `grip`
       runs from 0 for the whole map to 1 for the pinned cluster. */
    var pinned = -1, center = [0, 0, 0], goal = [0, 0, 0], zoom = 1, goalZoom = 1, grip = 0, clock = 0;
    var hearts = data.labels.map(function (label, group) {
      var middle = null, spread = 1;
      /* Start at the mean and narrow onto the densest part, because some clusters trail across the map. */
      [Infinity, 0.6, 0.45, 0.35, 0.35].forEach(function (reach) {
        var sum = [0, 0, 0], held = 0, away = 0;
        for (var i = 0; i < count; i += 1) {
          if (cluster[i] !== group) { continue; }
          var x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2];
          var gap = middle ? Math.sqrt(Math.pow(x - middle[0], 2) + Math.pow(y - middle[1], 2) + Math.pow(z - middle[2], 2)) : 0;
          if (gap > reach * unit) { continue; }
          sum[0] += x; sum[1] += y; sum[2] += z; away += gap * gap; held += 1;
        }
        if (held > 0) { middle = sum.map(function (value) { return value / held; }); spread = Math.sqrt(away / held); }
      });
      return { middle: middle || [0, 0, 0], zoom: Math.max(1.5, Math.min(2.5, 0.44 * unit / spread)) };
    });
    /* Where each protein falls on screen, for the pointer and for the 2D drawing. */
    function project() {
      var cosA = Math.cos(angle), sinA = Math.sin(angle), cosT = Math.cos(tilt), sinT = Math.sin(tilt);
      var cx = width / 2, cy = height / 2;
      for (var i = 0; i < shown; i += 1) {
        var x0 = points[3 * i] - center[0], y0 = points[3 * i + 1] - center[1], z0 = points[3 * i + 2] - center[2];
        var x = x0 * cosA + z0 * sinA, z = z0 * cosA - x0 * sinA;
        var y = y0 * cosT - z * sinT, zz = y0 * sinT + z * cosT;
        var perspective = camera / (camera - zz);
        px[i] = cx + x * perspective * scale * zoom; py[i] = cy + y * perspective * scale * zoom;
        var near = (zz / unit + 1) / 2;
        level[i] = near <= 0 ? 0 : near >= 1 ? LEVELS - 1 : Math.floor(near * LEVELS);
      }
    }

    /* WebGL: the points and the branches sit on the graphics card once, and a frame sends it the
       two angles. Nearness sets the size and the strength of each mark, as in the 2D drawing. */
    function glPainter() {
      var gl = glContext(canvas);
      if (!gl) { return null; }
      var VERTEX = [
        "attribute vec3 place;",
        "attribute vec4 hue;",
        "uniform vec2 turn;",
        "uniform vec2 lean;",
        "uniform vec2 view;",
        "uniform vec2 lens;",
        "uniform vec2 dot;",
        "uniform vec3 ink;",
        "uniform vec2 focus;",
        "uniform vec3 center;",
        "uniform vec3 hold;",
        "varying vec4 tint;",
        "void main() {",
        "  vec3 at = place - center;",
        "  float x = at.x * turn.x + at.z * turn.y;",
        "  float z = at.z * turn.x - at.x * turn.y;",
        "  float y = at.y * lean.x - z * lean.y;",
        "  float depth = at.y * lean.y + z * lean.x;",
        "  float zoom = lens.x / (lens.x - depth);",
        "  float near = clamp((depth / lens.y + 1.0) / 2.0, 0.0, 1.0);",
        "  float mine = 1.0 - step(0.5, abs(hue.a * 255.0 - focus.x));",
        "  float lift = focus.y * mine, hush = focus.y * (1.0 - mine);",
        "  gl_Position = vec4(x * zoom * view.x, -y * zoom * view.y, 0.0, 1.0);",
        "  gl_PointSize = (dot.x + dot.y * near * near) * (1.0 + 0.3 * lift);",
        /* The far side sinks into a cool dark, and the near side and the lit cluster lean toward white. */
        "  vec3 color = mix(hue.rgb * 0.62 + vec3(0.02, 0.05, 0.1), hue.rgb, smoothstep(0.1, 0.65, near));",
        "  color = mix(color, vec3(1.0), 0.2 * near * near + 0.16 * lift);",
        "  float alpha = min(1.0, (ink.x + ink.y * mix(near, near * near, ink.z)) * (1.0 + 0.7 * lift) * (1.0 - 0.82 * hush));",
        /* In a pinned cluster the branches brighten, and a slow wave runs out along them from the middle. */
        "  float wave = pow(0.5 + 0.5 * sin(length(at) / lens.y * 26.0 - hold.y * 2.4), 4.0);",
        "  float held = hold.x * hold.z * mine;",
        "  color = mix(color, vec3(1.0), held * (0.12 + 0.4 * wave));",
        "  alpha = min(1.0, alpha * (1.0 + held * (1.1 + 1.6 * wave)));",
        /* A close view runs past the canvas, so it fades out before the edge. */
        "  vec2 margin = abs(gl_Position.xy);",
        "  alpha *= 1.0 - hold.x * smoothstep(0.66, 0.98, max(margin.x, margin.y));",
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
        "    cover = soft > 1.5 ? pow(max(0.0, 1.0 - away), 2.0) : 1.0 - smoothstep(0.66, 1.05, away);",
        "  }",
        "  gl_FragColor = tint * cover;",
        "}"].join("\n");
      var HALO = 4, halos = new Uint16Array(Math.floor(count / HALO)), order = null, glow = null;
      for (var h = 0; h < halos.length; h += 1) { halos[h] = h * HALO; }
      var colors = new Uint8Array(4 * count), pairs = [], before = new Uint32Array(count + 1);
      for (var n = 0; n < count; n += 1) {
        var shade = palette[cluster[n]];
        colors[4 * n] = shade[0]; colors[4 * n + 1] = shade[1]; colors[4 * n + 2] = shade[2]; colors[4 * n + 3] = cluster[n];
        before[n] = pairs.length / 2;
        if (n > 0 && drawn[n]) { pairs.push(parent[n], n); }
      }
      before[count] = pairs.length / 2;
      var uniform = {}, live = false;
      function build() {
        var program = glProgram(gl, VERTEX, FRAGMENT);
        if (!program) { return false; }
        gl.useProgram(program);
        var place = gl.getAttribLocation(program, "place"), hue = gl.getAttribLocation(program, "hue");
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(place); gl.vertexAttribPointer(place, 3, gl.SHORT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(hue); gl.vertexAttribPointer(hue, 4, gl.UNSIGNED_BYTE, true, 4, 0);
        order = gl.createBuffer(); glow = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(pairs), gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glow);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, halos, gl.STATIC_DRAW);
        ["turn", "lean", "view", "lens", "dot", "ink", "focus", "soft", "center", "hold"].forEach(function (name) { uniform[name] = gl.getUniformLocation(program, name); });
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.clearColor(0, 0, 0, 0);
        return true;
      }
      live = build();
      if (!live) { return null; }
      var painter = {
        sharp: 2,
        resize: function () { gl.viewport(0, 0, canvas.width, canvas.height); },
        draw: function () {
          if (!live) { return; }
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.uniform2f(uniform.turn, Math.cos(angle), Math.sin(angle));
          gl.uniform2f(uniform.lean, Math.cos(tilt), Math.sin(tilt));
          gl.uniform2f(uniform.view, 2 * scale * zoom / width, 2 * scale * zoom / height);
          gl.uniform2f(uniform.lens, camera, unit);
          gl.uniform2f(uniform.focus, focus, strength);
          gl.uniform3f(uniform.center, center[0], center[1], center[2]);
          gl.uniform3f(uniform.hold, grip, clock, 0);
          /* A halo under every fourth protein adds up to a glow where the map is dense. */
          gl.uniform1f(uniform.soft, 2);
          gl.uniform2f(uniform.dot, ratio * (narrow ? 8 : 11), ratio * (narrow ? 9 : 13));
          gl.uniform3f(uniform.ink, 0.02, 0.1, 0);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glow);
          gl.drawElements(gl.POINTS, Math.floor(shown / HALO), gl.UNSIGNED_SHORT, 0);
          gl.uniform1f(uniform.soft, 0);
          gl.uniform3f(uniform.ink, 0.09, 0.58, 1);
          gl.uniform3f(uniform.hold, grip, clock, 1);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
          gl.drawElements(gl.LINES, 2 * before[shown], gl.UNSIGNED_SHORT, 0);
          gl.uniform1f(uniform.soft, 1);
          gl.uniform3f(uniform.hold, grip, clock, 0.4);
          gl.uniform2f(uniform.dot, ratio * (narrow ? 0.95 : 1.2) * (1 + 0.35 * grip), ratio * 2 * (1 + 0.35 * grip));
          gl.uniform3f(uniform.ink, 0.18, 0.8, 0);
          gl.drawArrays(gl.POINTS, 0, shown);
        }
      };
      canvas.addEventListener("webglcontextlost", function (event) { event.preventDefault(); live = false; });
      canvas.addEventListener("webglcontextrestored", function () {
        live = build();
        if (live) { painter.resize(); painter.draw(); }
      });
      return painter;
    }

    /* The 2D canvas: lines and points go down in batches by color and depth, because there are
       too many to style one at a time. */
    function flatPainter() {
      var context = canvas.getContext("2d");
      return {
        sharp: 1.5,
        resize: function () { context.setTransform(ratio, 0, 0, ratio, 0, 0); },
        draw: function () {
          project();
          var lines = [], dots = [], key, path;
          for (var n = 1; n < shown; n += 1) {
            key = level[n] * groups + cluster[n];
            var size = (narrow ? 0.7 : 0.9) + 0.32 * level[n];
            path = dots[key] || (dots[key] = new Path2D());
            path.rect(px[n] - size / 2, py[n] - size / 2, size, size);
            if (!drawn[n]) { continue; }
            path = lines[key] || (lines[key] = new Path2D());
            path.moveTo(px[parent[n]], py[parent[n]]); path.lineTo(px[n], py[n]);
          }
          context.clearRect(-1, -1, width + 2, height + 2);
          context.lineCap = "butt";
          /* Far layers first, so the near side of the cloud sits on top. */
          for (var depth = 0; depth < LEVELS; depth += 1) {
            var front = (depth + 0.5) / LEVELS;
            context.lineWidth = (narrow ? 0.4 : 0.5) + 0.5 * front;
            for (var c = 0; c < groups; c += 1) {
              key = depth * groups + c;
              var share = c === focus ? 1 + 0.5 * strength : 1 - 0.82 * strength;
              if (lines[key]) { context.strokeStyle = rgba(palette[c], Math.min(1, (0.1 + 0.5 * front * front) * share)); context.stroke(lines[key]); }
              if (dots[key]) { context.fillStyle = rgba(palette[c], Math.min(1, (0.22 + 0.72 * front) * share)); context.fill(dots[key]); }
            }
          }
        }
      };
    }

    var painter = glPainter();
    if (!painter) {
      canvas = freshCanvas(canvas);
      painter = flatPainter();
    }
    function resize() {
      ratio = Math.min(window.devicePixelRatio || 1, painter.sharp);
      width = canvas.clientWidth; height = canvas.clientHeight; narrow = width < 520;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      scale = Math.min((width - 8) / (2 * girth), (height - 8) / (2.09 * unit));
      painter.resize();
    }
    function draw() { painter.draw(); }

    /* Light up the cluster under the pointer and name it. The map turns under a still pointer, so the
       choice is made again a few times a second, and a new cluster has to win twice before it takes over. */
    var tag = document.getElementById("cosmos-tag"), sizes = data.labels.map(function () { return 0; });
    for (var m = 0; m < count; m += 1) { sizes[cluster[m]] += 1; }
    var pointer = null, label = [0, 0], rival = -1, picked = 0, named = -1, wide = 0, tall = 0;
    if (tag) { ["i", "b", "span"].forEach(function (name) { tag.appendChild(document.createElement(name)); }); }
    function pick() {
      project();
      var best = -1, bestScore = 196;
      for (var i = 0; i < shown; i += 1) {
        var dx = px[i] - pointer[0], dy = py[i] - pointer[1], score = dx * dx + dy * dy - 12 * level[i];
        if (score < bestScore) { bestScore = score; best = i; }
      }
      return best < 0 ? -1 : cluster[best];
    }
    function name(now) {
      if (!pointer) { return; }
      if (now - picked > 80) {
        picked = now;
        var found = pick();
        if (found === rival || reducedMotion) { wanted = found; canvas.style.cursor = wanted < 0 ? "" : "pointer"; }
        rival = found;
      }
      if (!tag) { return; }
      /* The chip already names a pinned group, so the label under the pointer names only the others. */
      var silent = wanted < 0 || wanted === pinned;
      tag.hidden = silent;
      if (silent) { named = -1; return; }
      if (named < 0) { label = pointer.slice(); }
      if (named !== wanted) {
        named = wanted;
        tag.style.setProperty("--hue", palette[named].join(","));
        tag.children[1].textContent = data.labels[named];
        tag.children[2].textContent = String(sizes[named]).replace(/(...)$/, ",$1").replace(/^,/, "") + " proteins";
        wide = tag.offsetWidth; tall = tag.offsetHeight;
      }
      label[0] += (pointer[0] - label[0]) * 0.22; label[1] += (pointer[1] - label[1]) * 0.22;
      /* The label stays inside the drawing, and it drops under the pointer near the top. */
      var half = wide / 2 + 6, below = label[1] < tall + 40;
      var x = Math.min(width - half, Math.max(half, label[0])), y = below ? label[1] + 30 : label[1] - 34 - tall;
      tag.style.transform = "translate(" + (x - half + 6).toFixed(1) + "px," + y.toFixed(1) + "px)";
    }
    function forget() { pointer = null; wanted = rival = named = -1; canvas.style.cursor = ""; if (tag) { tag.hidden = true; } if (reducedMotion) { settleLight(); draw(); } }
    /* The cluster to light: the pinned one, or else the one under the pointer. */
    function chosen() { return pinned >= 0 ? pinned : wanted; }
    function settleLight() { focus = chosen(); strength = focus < 0 ? 0 : 1; }
    /* A click on a cluster eases the view onto it. A click on empty space, the chip, or Escape eases back out. */
    var chip = document.getElementById("cosmos-reset");
    function pin(group) {
      pinned = group;
      goal = group < 0 ? [0, 0, 0] : hearts[group].middle; goalZoom = group < 0 ? 1 : hearts[group].zoom;
      if (chip) {
        chip.hidden = group < 0;
        if (group >= 0) { chip.style.setProperty("--hue", palette[group].join(",")); chip.querySelector("b").textContent = data.labels[group]; }
      }
      if (reducedMotion) { center = goal.slice(); zoom = goalZoom; grip = group < 0 ? 0 : 1; settleLight(); draw(); }
    }
    function glide(step) {
      var ease = 1 - Math.exp(-step * 3.4);
      for (var axis = 0; axis < 3; axis += 1) { center[axis] += (goal[axis] - center[axis]) * ease; }
      zoom += (goalZoom - zoom) * ease;
      grip += ((pinned >= 0 ? 1 : 0) - grip) * ease;
      clock = (clock + step) % 1000;
    }
    if (chip) { chip.addEventListener("click", function () { pin(-1); }); }
    document.addEventListener("keydown", function (event) { if (event.key === "Escape" && pinned >= 0) { pin(-1); } });
    /* The lit cluster fades out before another one fades in. */
    function light(step) {
      var asked = chosen();
      if (asked >= 0 && asked !== focus && strength < 0.25) { focus = asked; }
      var aim = asked >= 0 && asked === focus ? 1 : 0;
      strength += (aim - strength) * (1 - Math.exp(-step * 9));
      if (aim === 0 && strength < 0.004) { strength = 0; }
    }

    /* The turn is set in radians a second, so it looks the same at any frame rate. */
    var REVEAL = 4200, SPIN = 0.084;
    var running = false, visible = onScreen(canvas), dragging = false, lastX = 0, lastY = 0, began = 0, settle = 0, last = 0;
    function tick(now) {
      var step = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      /* The map slows down while a cluster is lit, so its name can be read. */
      if (!dragging) { angle += SPIN * step * (1 - 0.65 * strength); }
      name(now); light(step); glide(step);
      if (shown < count) {
        if (!began) { began = performance.now(); }
        var t = Math.min(1, (performance.now() - began) / REVEAL);
        shown = Math.ceil(count * t * t * (3 - 2 * t));
      }
      draw();
      if (visible && !document.hidden && !reducedMotion) { requestAnimationFrame(tick); } else { running = false; }
    }
    function start() {
      if (reducedMotion || document.hidden) { shown = count; draw(); return; }
      if (visible && !running) {
        running = true; last = performance.now(); requestAnimationFrame(tick);
        /* A throttled tab may never run a frame, so finish a drawing that is on screen on a timer too. */
        clearTimeout(settle);
        settle = setTimeout(function () { if (shown < count && onScreen(canvas)) { shown = count; draw(); } }, REVEAL + 1200);
      }
    }
    var pressed = null;
    canvas.addEventListener("pointerdown", function (event) {
      dragging = true; lastX = event.clientX; lastY = event.clientY; pressed = [lastX, lastY];
      canvas.setPointerCapture(event.pointerId);
      forget();
    });
    canvas.addEventListener("pointermove", function (event) {
      if (!dragging) {
        if (event.pointerType !== "mouse") { return; }
        var box = canvas.getBoundingClientRect();
        pointer = [event.clientX - box.left, event.clientY - box.top];
        if (reducedMotion) { name(performance.now()); settleLight(); draw(); }
        return;
      }
      /* A press that has moved is a drag, and it turns the map. */
      if (pressed && Math.abs(event.clientX - pressed[0]) + Math.abs(event.clientY - pressed[1]) > 6) { pressed = null; }
      angle += (event.clientX - lastX) * 0.008;
      tilt = Math.max(-0.9, Math.min(0.9, tilt - (event.clientY - lastY) * 0.006));
      lastX = event.clientX; lastY = event.clientY;
      if (reducedMotion) { draw(); }
    });
    function release() { dragging = false; pressed = null; }
    canvas.addEventListener("pointerup", function (event) {
      if (pressed) {
        var box = canvas.getBoundingClientRect();
        pointer = [event.clientX - box.left, event.clientY - box.top];
        pin(pick());
        if (event.pointerType !== "mouse") { pointer = null; }
      }
      release();
    });
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("pointerleave", forget);
    /* The groups named in the caption light up too. */
    document.querySelectorAll(".key[data-group]").forEach(function (key) {
      var group = data.labels.indexOf(key.dataset.group);
      if (group < 0) { return; }
      key.addEventListener("pointerenter", function () { wanted = group; if (reducedMotion) { settleLight(); draw(); } });
      key.addEventListener("pointerleave", forget);
      key.addEventListener("click", function () { pin(pinned === group ? -1 : group); });
    });

    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { resize(); draw(); }, 120);
    });
    document.addEventListener("visibilitychange", start);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        if (visible) { start(); }
      }).observe(canvas);
    }
    resize();
    start();
  }

  /* Design thread: PDB 1YY9, EGFR with the cetuximab Fab, as a lit ribbon. Sparks run between the residues of the
     receptor and the antibody whose C-alpha atoms sit within 8 angstroms, read from the structure itself. */
  function initStructure(canvas) {
    var data = window.COMPLEX_1YY9;
    if (!data) { return; }
    var chainColor = { A: TEAL, C: AMBER, D: [253, 214, 160] };
    var options = { halfWidth: 58, halfHeight: 91, depth: 46, camera: 520, angle: 0.9, tilt: 0.1, spin: 0.156, reveal: 2200 };
    var mesh = ribbonMesh(data.chains, chainColor), contacts = interfaceContacts(data.chains, [["A"], ["C", "D"]], 8);
    warmInterface(mesh, contacts);
    var painter = ribbonPainter(canvas, mesh, options, contacts);
    if (!painter) {
      canvas = freshCanvas(canvas);
      var model = { x: [], y: [], z: [], color: [], links: [] };
      data.chains.forEach(function (chain) {
        var first = model.x.length;
        for (var k = 0; k < chain.ca.length; k += 3) {
          model.x.push(chain.ca[k] / 10); model.y.push(-chain.ca[k + 1] / 10); model.z.push(chain.ca[k + 2] / 10);
          model.color.push(chainColor[chain.id]);
        }
        for (var i = first + 1; i < model.x.length; i += 1) {
          var dx = model.x[i] - model.x[i - 1], dy = model.y[i] - model.y[i - 1], dz = model.z[i] - model.z[i - 1];
          if (dx * dx + dy * dy + dz * dz < 4.3 * 4.3) { model.links.push(i - 1, i); }
        }
      });
      painter = chainPainter(canvas, model, options);
    }
    turntable(canvas, painter, options);
  }

  /* Thread 01: embeddings that separate by species, which is the shortcut. True pairs join two proteins
     of one species, and randomly sampled negatives mostly join two species. */
  function drawClusters(svg) {
    var random = generator(7);
    var palette = [TEAL, AMBER, [169, 156, 245], [125, 211, 252]];
    var centers = [[70, 52], [212, 48], [112, 124], [226, 122]];
    var shades = svgNode("defs", {}, svg), across = svgNode("g", {}, svg), halos = svgNode("g", {}, svg), pairs = svgNode("g", {}, svg), dots = svgNode("g", {}, svg);
    var members = centers.map(function (center, index) {
      var color = palette[index], placed = [];
      var glow = svgNode("radialGradient", { id: "species-" + index }, shades);
      svgNode("stop", { offset: 0, "stop-color": rgba(color, 1), "stop-opacity": 0.2 }, glow);
      svgNode("stop", { offset: 0.6, "stop-color": rgba(color, 1), "stop-opacity": 0.06 }, glow);
      svgNode("stop", { offset: 1, "stop-color": rgba(color, 1), "stop-opacity": 0 }, glow);
      svgNode("ellipse", { cx: center[0], cy: center[1], rx: 62, ry: 48, fill: "url(#species-" + index + ")" }, halos);
      svgNode("ellipse", { cx: center[0], cy: center[1], rx: 46, ry: 35, fill: "none", stroke: rgba(color, 0.32), "stroke-width": 0.8, "stroke-dasharray": "1 4", "stroke-linecap": "round" }, halos);
      for (var n = 0; n < 34; n += 1) {
        var radius = Math.min(2.1, Math.sqrt(-2 * Math.log(1 - random() * 0.999))) * 15, theta = random() * 6.2832;
        placed.push([center[0] + radius * Math.cos(theta) * 1.25, center[1] + radius * Math.sin(theta)]);
        svgNode("circle", {
          cx: placed[n][0].toFixed(1), cy: placed[n][1].toFixed(1), r: (n < 8 ? 2.5 : 1 + random() * 1.1).toFixed(1), fill: rgba(color, n < 8 ? 0.98 : 0.35 + random() * 0.4)
        }, dots);
      }
      /* The first six proteins hold the three true pairs, and the next two take part in the negatives. */
      for (var pair = 0; pair < 6; pair += 2) {
        svgNode("line", { x1: placed[pair][0].toFixed(1), y1: placed[pair][1].toFixed(1), x2: placed[pair + 1][0].toFixed(1), y2: placed[pair + 1][1].toFixed(1), stroke: rgba(color, 0.85), "stroke-width": 1.3, "stroke-linecap": "round" }, pairs);
      }
      return placed;
    });
    [[0, 1, 6], [1, 3, 7], [2, 3, 6], [0, 2, 7]].forEach(function (link) {
      var a = members[link[0]][link[2]], b = members[link[1]][link[2]];
      svgNode("line", { x1: a[0].toFixed(1), y1: a[1].toFixed(1), x2: b[0].toFixed(1), y2: b[1].toFixed(1), stroke: "rgba(241,243,246,0.4)", "stroke-width": 0.9, "stroke-dasharray": "3 4", "stroke-linecap": "round" }, across);
    });
  }

  /* Thread 02: one attention head split into a past triangle and a future triangle. The two triangles
     share the diagonal, where a token sees itself, and a frame steps down the rows. */
  function drawTriangles(svg) {
    var size = 12, cell = 14, gap = 3, pitch = cell + gap, left = (292 - size * pitch + gap) / 2, top = 4;
    var shades = svgNode("defs", {}, svg);
    [["past", TEAL, 0, 1, 1, 0], ["future", AMBER, 1, 0, 0, 1]].forEach(function (side) {
      var wash = svgNode("linearGradient", { id: "wash-" + side[0], x1: side[2], y1: side[3], x2: side[4], y2: side[5] }, shades);
      svgNode("stop", { offset: 0, "stop-color": rgba(side[1], 1), "stop-opacity": 0.13 }, wash);
      svgNode("stop", { offset: 0.6, "stop-color": rgba(side[1], 1), "stop-opacity": 0 }, wash);
      svgNode("rect", { x: left - 4, y: 0, width: size * pitch + 5, height: size * pitch + 5, rx: 8, fill: "url(#wash-" + side[0] + ")" }, svg);
    });
    for (var i = 0; i < size; i += 1) {
      for (var j = 0; j < size; j += 1) {
        var distance = Math.abs(i - j), own = i === j, color = own ? [241, 243, 246] : i > j ? TEAL : AMBER, strength = own ? 0.95 : Math.max(0.09, 0.88 * Math.exp(-distance * 0.24));
        svgNode("rect", { x: (left + j * pitch).toFixed(1), y: (top + i * pitch).toFixed(1), width: cell, height: cell, rx: 3.5, fill: rgba(color, strength), stroke: rgba(color, Math.min(1, strength + 0.12)), "stroke-width": 0.6 }, svg);
      }
    }
    svgNode("rect", { "class": "query", x: (left - 2.5).toFixed(1), y: top - 2.5, width: size * pitch - gap + 5, height: cell + 5, rx: 5.5, fill: "rgba(241,243,246,0.05)", stroke: "rgba(241,243,246,0.75)", "stroke-width": 1.1 }, svg);
  }

  /* Thread 03: masked diffusion on the first 72 residues of human HSP90-alpha (UniProt P07900). */
  var HSP90 = "MPEETQTQDQPMEEEEVETFAFQAEIAQLMSLIINTFYSNKEIFLRELISNSSDALDKIRYESLTDPSKLDS";
  function initSequence(holder) {
    if (!holder) { return; }
    var spans = HSP90.split("").map(function (letter) {
      var span = document.createElement("span");
      span.dataset.letter = letter;
      holder.appendChild(span);
      return span;
    });
    var random = generator(11);
    function mask(span) { span.textContent = "·"; span.className = "m"; }
    function show(span, fresh) { span.textContent = span.dataset.letter; span.className = fresh ? "new" : ""; }
    /* The line under the sequence shows how much of it has been written. */
    function measure(masked) { holder.style.setProperty("--done", (1 - masked / spans.length).toFixed(3)); }
    if (reducedMotion) {
      var hidden = 0;
      spans.forEach(function (span) { if (random() < 0.4) { mask(span); hidden += 1; } else { show(span, false); } });
      measure(hidden);
      return;
    }
    spans.forEach(mask);
    measure(spans.length);
    var hold = 0;
    setInterval(function () {
      if (document.hidden || !onScreen(holder)) { return; }
      if (hold > 0) { hold -= 1; if (hold === 0) { spans.forEach(mask); measure(spans.length); } return; }
      var masked = spans.filter(function (span) { return span.className === "m"; });
      spans.forEach(function (span) { if (span.className === "new") { span.className = ""; } });
      if (masked.length === 0) { hold = 22; return; }
      for (var n = 0; n < 3 && masked.length > 0; n += 1) {
        show(masked.splice(Math.floor(random() * masked.length), 1)[0], true);
      }
      measure(masked.length);
    }, 130);
  }

  /* Rule 30 from one cell, exact: the row is padded so no boundary reaches the window. */
  function drawRule30(canvas) {
    var ratio = Math.min(window.devicePixelRatio || 1, 2);
    var width = canvas.clientWidth, height = canvas.clientHeight, cell = 2;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    var context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = getComputedStyle(canvas).color;
    var columns = Math.ceil(width / cell), rows = Math.ceil(height / cell), pad = rows + 2, total = columns + 2 * pad;
    var row = new Uint8Array(total), next = new Uint8Array(total);
    row[pad + (columns >> 1)] = 1;
    for (var y = 0; y < rows; y += 1) {
      for (var x = 0; x < columns; x += 1) {
        if (row[pad + x]) { context.fillRect(x * cell, y * cell, cell - 0.4, cell - 0.4); }
      }
      for (var i = 1; i < total - 1; i += 1) { next[i] = row[i - 1] ^ (row[i] | row[i + 1]); }
      var swap = row; row = next; next = swap;
    }
  }

  /* Company: E. coli K-12 against the human cell, drawn from the data of Synthyra's public
     Atlas pages. Every point is a protein in its cell compartment. The membrane proteins that
     hold a top-scored contact across the two cells sit on the sides that face each other, so
     each contact crosses only the gap between the cells and covers nothing inside them. The
     contacts stay undrawn until the reader asks for them, and moving signals show the network. */
  function initInteractome(canvas) {
    var data = window.INTERACTOME;
    if (!data) { return; }
    var sides = [data.ecoli, data.human].map(function (organism, index) {
      return {
        points: new Int16Array(bytes(organism.points).buffer), terms: bytes(organism.terms),
        intra: new Uint16Array(bytes(organism.intra).buffer), gates: new Uint16Array(bytes(organism.gates).buffer),
        flow: new Uint16Array(bytes(organism.flow).buffer),
        count: organism.drawn, half: organism.half, membrane: organism.membrane,
        center: index === 0 ? 0.16 : 0.7, maxWidth: index === 0 ? 0.2 : 0.52, maxHeight: index === 0 ? 0.78 : 0.88
      };
    });
    var edges = new Uint16Array(bytes(data.edges).buffer), edgeCount = data.edgeCount;
    var warm = [[236, 160, 96], AMBER];
    var cool = [TEAL, [169, 156, 245], [125, 211, 252], [134, 239, 172], [94, 200, 234], [196, 181, 253], [240, 171, 252], [103, 232, 249]];
    var context = canvas.getContext("2d");
    var layer = document.createElement("canvas"), ink = layer.getContext("2d");
    var width = 0, height = 0, ratio = 1;
    /* Without motion there are no signals, so the still drawing shows the contacts instead. */
    var contacts = reducedMotion;

    function place(side) {
      side.scale = Math.min(width * side.maxWidth / (2 * side.half[0]), height * side.maxHeight / (2 * side.half[1]));
      side.cx = width * side.center; side.cy = height * 0.48;
    }
    /* The outline of a cell, read from its membrane proteins. Around the center, the median distance in
       each direction gives the membrane, and E. coli's two membranes are told apart by the gap between them. */
    var TURNS = 120;
    sides.forEach(function (side, index) {
      var rays = [], wall = [[], []], i;
      for (i = 0; i < TURNS; i += 1) { rays.push([]); }
      for (i = 0; i < side.count; i += 1) {
        if (side.terms[i] === side.membrane) { wall[0].push(side.points[2 * i]); wall[1].push(side.points[2 * i + 1]); }
      }
      /* The center and the half extents of the membrane itself, with the outermost strays left out. */
      var span = wall.map(function (axis) {
        var sorted = axis.slice().sort(function (a, b) { return a - b; }), low = sorted[Math.floor(sorted.length * 0.015)], high = sorted[Math.floor(sorted.length * 0.985)];
        return [(low + high) / 2, (high - low) / 2];
      });
      side.span = span;
      for (i = 0; i < wall[0].length; i += 1) {
        var x = (wall[0][i] - span[0][0]) / span[0][1], y = (wall[1][i] - span[1][0]) / span[1][1];
        if (x * x + y * y < 0.3) { continue; }
        rays[Math.floor((Math.atan2(y, x) / 6.2832 + 1) * TURNS) % TURNS].push(Math.sqrt(x * x + y * y));
      }
      var walls = index === 0 ? [[], []] : [[]];
      rays.forEach(function (ray) {
        ray.sort(function (a, b) { return a - b; });
        var parts = [ray];
        if (index === 0) {
          var cut = 0, widest = 0;
          for (var k = 1; k < ray.length; k += 1) { if (ray[k] - ray[k - 1] > widest) { widest = ray[k] - ray[k - 1]; cut = k; } }
          parts = [ray.slice(cut), widest > 0.03 ? ray.slice(0, cut) : []];
        }
        parts.forEach(function (part, wall) { walls[wall].push(part.length ? part[part.length >> 1] : NaN); });
      });
      side.walls = walls.map(function (wall) {
        /* A median over seven directions drops strays, and two passes of averaging settle the line. */
        function around(k) { return [-3, -2, -1, 0, 1, 2, 3].map(function (step) { return wall[(k + step + TURNS) % TURNS]; }).filter(function (value) { return value === value; }).sort(function (a, b) { return a - b; }); }
        var line = wall.map(function (value, k) { var near = around(k); return near[near.length >> 1]; });
        for (var pass = 0; pass < 2; pass += 1) {
          line = line.map(function (value, k) { return (line[(k + TURNS - 1) % TURNS] + 2 * value + line[(k + 1) % TURNS]) / 4; });
        }
        return line;
      });
    });
    function outline(side, wall, shift) {
      var path = new Path2D(), at = side.walls[wall].map(function (reach, k) {
        var turn = (k + 0.5) / TURNS * 6.2832, x = Math.cos(turn) * reach * side.span[0][1] * side.scale, y = Math.sin(turn) * reach * side.span[1][1] * side.scale;
        var size = Math.sqrt(x * x + y * y) || 1;
        return [side.cx + side.span[0][0] * side.scale + x * (1 + shift / size), side.cy + side.span[1][0] * side.scale + y * (1 + shift / size)];
      });
      at.forEach(function (p, k) {
        var q = at[(k + 1) % TURNS], x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2, r = at[(k + 2) % TURNS];
        if (k === 0) { path.moveTo(x, y); }
        path.quadraticCurveTo(q[0], q[1], (q[0] + r[0]) / 2, (q[1] + r[1]) / 2);
      });
      path.closePath();
      return path;
    }
    function spot(side, i) {
      return [side.cx + side.points[2 * i] * side.scale, side.cy + side.points[2 * i + 1] * side.scale];
    }
    /* A contact leaves and arrives level, so the threads run side by side across the gap. */
    function curveOf(edge) {
      var a = spot(sides[0], edges[2 * edge]), b = spot(sides[1], edges[2 * edge + 1]);
      var reach = Math.max(1, b[0] - a[0]) * 0.46;
      return [a[0], a[1], a[0] + reach, a[1], b[0] - reach, b[1], b[0], b[1]];
    }
    function paint() {
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = layer.width = Math.round(width * ratio); canvas.height = layer.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      ink.setTransform(ratio, 0, 0, ratio, 0, 0);
      ink.clearRect(-1, -1, width + 2, height + 2);
      sides.forEach(place);
      var narrow = width < 640;
      ink.lineCap = "round";

      /* The body of each cell and its membranes: a soft wash inside, and two thin leaflets with a glow around them. */
      sides.forEach(function (side, index) {
        var color = index === 0 ? AMBER : [120, 205, 246], reach = Math.max(side.span[0][1], side.span[1][1]) * side.scale;
        var mx = side.cx + side.span[0][0] * side.scale, my = side.cy + side.span[1][0] * side.scale, wash = ink.createRadialGradient(mx, my, 0, mx, my, reach);
        wash.addColorStop(0, rgba(color, index === 0 ? 0.07 : 0.025)); wash.addColorStop(0.75, rgba(color, 0.03)); wash.addColorStop(1, rgba(color, 0.085));
        ink.fillStyle = wash; ink.fill(outline(side, 0, 0));
        side.walls.forEach(function (line, wall) {
          var gap = narrow ? 1.6 : 3.2, strong = wall === 0 ? 1 : 0.7;
          var body = outline(side, wall, 0);
          [[narrow ? 12 : 26, 0.035], [narrow ? 7 : 13, 0.055], [2 * gap, 0.1]].forEach(function (glow) {
            ink.lineWidth = glow[0]; ink.strokeStyle = rgba(color, glow[1] * strong); ink.stroke(body);
          });
          ink.lineWidth = narrow ? 0.6 : 0.9; ink.strokeStyle = rgba(color, 0.6 * strong);
          ink.stroke(outline(side, wall, gap)); ink.stroke(outline(side, wall, -gap));
        });
      });

      /* Inside each cell: a share of its own strongest contacts, kept short so they read as a web. */
      sides.forEach(function (side, index) {
        if (!contacts) { return; }
        ink.strokeStyle = rgba(index === 0 ? AMBER : TEAL, 1);
        ink.globalAlpha = index === 0 ? 0.26 : 0.17;
        ink.lineWidth = narrow ? 0.35 : 0.5;
        ink.beginPath();
        for (var k = 0; k < side.intra.length; k += 2) {
          var a = spot(side, side.intra[k]), b = spot(side, side.intra[k + 1]);
          ink.moveTo(a[0], a[1]); ink.lineTo(b[0], b[1]);
        }
        ink.stroke();
      });

      /* Every protein, quiet, with the membrane a little brighter so each cell keeps its outline. */
      var dot = narrow ? 0.9 : 1.25;
      sides.forEach(function (side, index) {
        var palette = index === 0 ? warm : cool;
        for (var region = 0; region < palette.length; region += 1) {
          ink.fillStyle = rgba(palette[region], 1);
          ink.globalAlpha = region === side.membrane ? 0.62 : (index === 0 ? 0.42 : 0.34);
          for (var i = 0; i < side.count; i += 1) {
            if (side.terms[i] !== region) { continue; }
            var p = spot(side, i);
            ink.fillRect(p[0] - dot / 2, p[1] - dot / 2, dot, dot);
          }
        }
      });

      /* The contacts between the two membranes, and the proteins that hold them. */
      var blend = ink.createLinearGradient(sides[0].cx, 0, sides[1].cx - sides[1].half[0] * sides[1].scale, 0);
      blend.addColorStop(0, rgba(AMBER, 1)); blend.addColorStop(1, rgba(TEAL, 1));
      ink.strokeStyle = blend;
      /* The crossings carry the story, so they are the strongest of the still lines. */
      ink.globalAlpha = narrow ? 0.24 : 0.34;
      ink.lineWidth = narrow ? 0.5 : 0.8;
      for (var n = 0; contacts && n < edgeCount; n += 1) {
        var c = curveOf(n);
        ink.beginPath(); ink.moveTo(c[0], c[1]); ink.bezierCurveTo(c[2], c[3], c[4], c[5], c[6], c[7]); ink.stroke();
      }
      ink.globalAlpha = 1;
      sides.forEach(function (side, index) {
        ink.fillStyle = rgba(index === 0 ? [255, 214, 150] : [170, 246, 232], 1);
        for (var g = 0; g < side.gates.length; g += 1) {
          var p = spot(side, side.gates[g]);
          ink.globalAlpha = 0.16;
          ink.beginPath(); ink.arc(p[0], p[1], narrow ? 2.6 : 4.4, 0, 6.2832); ink.fill();
          ink.globalAlpha = 1;
          ink.beginPath(); ink.arc(p[0], p[1], narrow ? 1 : 1.7, 0, 6.2832); ink.fill();
        }
      });
    }

    /* Signals. No contact is drawn until a signal runs along it. A signal starts at one protein
       inside the bacterium and spreads to that protein's partners, one contact at a time, until
       it reaches the membrane. There it crosses several contacts to the human membrane, and each
       landing fans out along contacts that lead into the cell. A contact stays lit for a moment
       after a signal has passed, so each signal leaves its tree behind it, and only a few signals
       run at once. */
    var random = generator(61);
    var GLOW = [196, 250, 238], WARM = [255, 214, 150];
    var flows = sides.map(function (side) {
      var up = {}, down = {}, depth = {};
      for (var k = 0; k < side.flow.length; k += 2) {
        var parent = side.flow[k], child = side.flow[k + 1];
        up[child] = parent; (down[parent] = down[parent] || []).push(child);
        depth[child] = (depth[parent] || 0) + 1;
      }
      return { up: up, down: down, depth: depth };
    });
    /* A signal starts two or more contacts away from the membrane, so it has somewhere to spread. */
    var crossings = {}, origins = [];
    for (var e = 0; e < edgeCount; e += 1) { (crossings[edges[2 * e]] = crossings[edges[2 * e]] || []).push(e); }
    Object.keys(flows[0].depth).forEach(function (key) { if (flows[0].depth[key] >= 2) { origins.push(+key); } });
    function pick(list) { return list[Math.floor(random() * list.length)]; }
    /* Up to `most` entries of a list, in random order. */
    function some(list, most) {
      var pool = list.slice(), out = [];
      while (pool.length && out.length < most) { out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]); }
      return out;
    }
    function along(c, t) {
      var u = 1 - t, a = u * u * u, b = 3 * u * u * t, g = 3 * u * t * t, h = t * t * t;
      return [a * c[0] + b * c[2] + g * c[4] + h * c[6], a * c[1] + b * c[3] + g * c[5] + h * c[7]];
    }
    /* A contact inside a cell is a shallow arc between its two proteins. */
    function arc(a, b) {
      var lean = (random() < 0.5 ? -0.16 : 0.16), mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * lean, my = (a[1] + b[1]) / 2 + (b[0] - a[0]) * lean;
      return function (t) {
        var u = 1 - t;
        return [u * u * a[0] + 2 * u * t * mx + t * t * b[0], u * u * a[1] + 2 * u * t * my + t * t * b[1]];
      };
    }
    var E_HOP = 620, CROSS = 1500, H_HOP = 640, FAN = [3, 2, 2, 1];
    function launch(now) {
      var legs = [], length = 0, narrow = width < 640;
      function leg(path, start, time, first, last, weight, ring) {
        legs.push({ path: path, start: start, time: time, first: first, last: last, weight: weight, ring: ring });
        length = Math.max(length, start + time);
      }
      /* Inside the bacterium the signal climbs toward its membrane protein and spills sideways on the way. */
      var flow = flows[0], origin = pick(origins), seen = {}, wave = [[origin, 0]], gate = -1, gateAt = 0;
      seen[origin] = true;
      for (var step = flow.depth[origin]; step > 0; step -= 1) {
        var next = [];
        wave.forEach(function (item) {
          var node = item[0], targets = some((flow.down[node] || []).filter(function (child) { return !seen[child]; }), 2);
          if (flow.up[node] !== undefined && !seen[flow.up[node]]) { targets.push(flow.up[node]); }
          targets.forEach(function (to) {
            var atGate = flow.depth[to] === undefined;
            seen[to] = true;
            leg(arc(spot(sides[0], node), spot(sides[0], to)), item[1], E_HOP, AMBER, atGate ? WARM : AMBER, 1, atGate);
            next.push([to, item[1] + E_HOP]);
            if (atGate) { gate = to; gateAt = item[1] + E_HOP; }
          });
        });
        wave = next;
      }
      /* Across the gap, then into the human cell along contacts that lead away from the membrane. */
      var human = flows[1];
      some(crossings[gate], narrow ? 2 : 3).forEach(function (edge, index) {
        var c = curveOf(edge), start = gateAt + 160 * index, front = [[edges[2 * edge + 1], start + CROSS]], level = 0;
        leg(function (t) { return along(c, t); }, start, CROSS, WARM, TEAL, 1.3, true);
        while (front.length && level < FAN.length) {
          var after = [];
          front.forEach(function (item) {
            some(human.down[item[0]] || [], FAN[level]).forEach(function (child) {
              leg(arc(spot(sides[1], item[0]), spot(sides[1], child)), item[1], H_HOP, level === 0 ? TEAL : GLOW, GLOW, Math.pow(0.85, level), !human.down[child] || level === FAN.length - 1);
              after.push([child, item[1] + H_HOP]);
            });
          });
          front = after; level += 1;
        }
      });
      return { born: now, legs: legs, length: length, from: spot(sides[0], origin) };
    }
    function ease(t) { return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); }
    function shade(first, last, t) {
      return [Math.round(first[0] + (last[0] - first[0]) * t), Math.round(first[1] + (last[1] - first[1]) * t), Math.round(first[2] + (last[2] - first[2]) * t)];
    }
    /* A soft round light, drawn once for each color and stamped wherever a signal needs it. */
    var lights = {};
    function shine(color, x, y, radius, alpha) {
      var key = color.join(","), light = lights[key];
      if (!light) {
        light = lights[key] = document.createElement("canvas");
        light.width = light.height = 64;
        var brush = light.getContext("2d"), fall = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
        fall.addColorStop(0, rgba(color, 1)); fall.addColorStop(0.18, rgba(color, 0.55)); fall.addColorStop(0.5, rgba(color, 0.14)); fall.addColorStop(1, rgba(color, 0));
        brush.fillStyle = fall; brush.fillRect(0, 0, 64, 64);
      }
      context.globalAlpha = Math.max(0, Math.min(1, alpha));
      context.drawImage(light, x - radius, y - radius, 2 * radius, 2 * radius);
      context.globalAlpha = 1;
    }
    var signals = [], nextAt = 0, TAIL = 0.72, AFTER = 1800, PIECES = 14;
    function frame(now) {
      now = now || performance.now();
      context.clearRect(-1, -1, width + 2, height + 2);
      context.drawImage(layer, 0, 0, canvas.width / ratio, canvas.height / ratio);
      if (reducedMotion) { return; }
      var narrow = width < 640, size = narrow ? 0.6 : 1;
      signals = signals.filter(function (signal) { return now - signal.born < signal.length + AFTER; });
      if (now >= nextAt && signals.length < (narrow ? 2 : 3)) {
        signals.push(launch(now));
        nextAt = now + 1500 + 1200 * random();
      }
      context.globalCompositeOperation = "lighter";
      context.lineCap = "round";
      signals.forEach(function (signal) {
        var age = now - signal.born;
        /* The protein a signal starts from flashes once. */
        if (age < 900) {
          var born = age / 900;
          context.strokeStyle = rgba(WARM, 0.6 * (1 - born) * (1 - born));
          context.lineWidth = 1 * size;
          context.beginPath(); context.arc(signal.from[0], signal.from[1], (2 + 12 * ease(born)) * size, 0, 6.2832); context.stroke();
          context.fillStyle = rgba(WARM, 0.9 * (1 - born));
          context.beginPath(); context.arc(signal.from[0], signal.from[1], 2.4 * size, 0, 6.2832); context.fill();
          shine(WARM, signal.from[0], signal.from[1], 16 * size, 0.7 * (1 - born));
        }
        signal.legs.forEach(function (leg) {
          var u = (age - leg.start) / leg.time;
          if (u <= 0) { return; }
          var since = age - leg.start - leg.time, fade = since <= 0 ? 1 : 1 - since / AFTER;
          if (fade <= 0) { return; }
          var head = ease(u), last = leg.path(0), i, at;
          /* The stretch already traveled stays lit and then fades. */
          context.strokeStyle = rgba(shade(leg.first, leg.last, 0.5), 0.36 * leg.weight * fade * fade);
          context.lineWidth = 0.9 * size;
          context.beginPath(); context.moveTo(last[0], last[1]);
          for (i = 1; i <= PIECES; i += 1) { at = leg.path(head * i / PIECES); context.lineTo(at[0], at[1]); }
          context.stroke();
          if (u < 1 + TAIL) {
            /* The light itself is one stretch that brightens toward its head, a wide faint stroke under a thin clear one. */
            var tail = ease(u - TAIL), from = leg.path(tail), to = leg.path(head), color = shade(leg.first, leg.last, head);
            var fall = context.createLinearGradient(from[0], from[1], to[0], to[1]);
            fall.addColorStop(0, rgba(leg.first, 0)); fall.addColorStop(0.55, rgba(shade(leg.first, leg.last, (tail + head) / 2), 0.3 * Math.min(1, leg.weight))); fall.addColorStop(1, rgba(color, Math.min(1, 0.95 * leg.weight)));
            context.strokeStyle = fall;
            context.beginPath(); context.moveTo(from[0], from[1]);
            for (i = 1; i <= PIECES; i += 1) { at = leg.path(tail + (head - tail) * i / PIECES); context.lineTo(at[0], at[1]); }
            context.globalAlpha = 0.22; context.lineWidth = 5 * leg.weight * size; context.stroke();
            context.globalAlpha = 1; context.lineWidth = (0.9 + 0.8 * leg.weight) * size; context.stroke();
            if (u < 1) {
              shine(head < 0.5 ? leg.first : leg.last, to[0], to[1], 13 * leg.weight * size, 0.85 * leg.weight);
              context.fillStyle = rgba([240, 255, 251], Math.min(1, 0.95 * leg.weight));
              context.beginPath(); context.arc(to[0], to[1], (0.8 + 0.9 * leg.weight) * size, 0, 6.2832); context.fill();
            }
          }
          /* The protein a signal reaches lights up, and a ring spreads where a path crosses or ends. */
          if (since > 0) {
            var end = leg.path(1), q = since / AFTER;
            context.fillStyle = rgba(leg.last, Math.min(1, 0.85 * leg.weight) * fade);
            context.beginPath(); context.arc(end[0], end[1], (1 + 1 * leg.weight) * size, 0, 6.2832); context.fill();
            shine(leg.last, end[0], end[1], 8 * leg.weight * size, 0.32 * leg.weight * fade * fade);
            if (leg.ring) {
              context.strokeStyle = rgba(leg.last, 0.4 * leg.weight * fade * fade);
              context.lineWidth = 0.9 * size;
              context.beginPath(); context.arc(end[0], end[1], (2 + 12 * ease(q)) * size, 0, 6.2832); context.stroke();
            }
          }
        });
      });
      context.globalCompositeOperation = "source-over";
    }

    var running = false, visible = false, ready = false;
    function tick() {
      frame();
      if (visible && !document.hidden && !reducedMotion) { requestAnimationFrame(tick); } else { running = false; }
    }
    function start() {
      if (!visible) { return; }
      if (!ready) { paint(); ready = true; frame(); }
      if (reducedMotion || document.hidden) { context.clearRect(-1, -1, width + 2, height + 2); context.drawImage(layer, 0, 0, canvas.width / ratio, canvas.height / ratio); return; }
      if (!running) { running = true; requestAnimationFrame(tick); }
    }
    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { if (ready) { signals = []; paint(); frame(); } }, 160);
    });
    var toggle = document.getElementById("interactome-contacts");
    if (toggle) {
      var label = function () {
        toggle.setAttribute("aria-pressed", String(contacts));
        toggle.textContent = contacts ? "Hide contacts" : "Show contacts";
      };
      label();
      toggle.addEventListener("click", function () {
        contacts = !contacts;
        label();
        if (ready) { paint(); frame(); }
      });
    }
    document.addEventListener("visibilitychange", start);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        start();
      }, { rootMargin: "240px 0px" }).observe(canvas);
    }
    visible = onScreen(canvas);
    start();
  }

  /* Company: swap the drawing for Synthyra's live interactive map when the reader asks for it. */
  var LIVE_WIDTH = 1600, LIVE_STACKED = 880;
  function initLiveMap(button) {
    var stage = document.getElementById(button.getAttribute("aria-controls"));
    button.addEventListener("click", function () {
      var frame = document.createElement("iframe");
      frame.src = button.dataset.src;
      frame.title = button.dataset.title;
      frame.loading = "eager";
      frame.setAttribute("referrerpolicy", "no-referrer");
      var note = document.createElement("span");
      note.className = "loading";
      note.textContent = "Loading the live map from synthyra.com";
      frame.addEventListener("load", function () { frame.classList.add("in"); note.remove(); });
      stage.classList.add("live");
      stage.appendChild(note);
      stage.appendChild(frame);
      button.hidden = true;
      /* Synthyra's page is laid out for a full window, and at the width of this stage its panels
         crowd the plot. The frame is given the layout that suits the stage and scaled down to fit.
         A wide stage gets the page's side-by-side layout at a width that leaves the cell room, a
         middling one gets the page's stacked layout, and a phone gets the stacked layout a little
         reduced. */
      var fit = function () {
        var wide = stage.clientWidth, tall = stage.clientHeight;
        var layout = wide >= 1000 ? LIVE_WIDTH : wide >= 640 ? Math.max(wide, LIVE_STACKED) : wide / 0.78;
        var shrink = Math.min(1, wide / layout);
        frame.style.width = Math.ceil(wide / shrink) + "px";
        frame.style.height = Math.ceil(tall / shrink) + "px";
        frame.style.transform = "scale(" + shrink + ")";
      };
      fit();
      window.addEventListener("resize", fit);
    });
  }

  /* Writing: one sketch for each essay, shown beside the list and drawn after that essay's cover. The
     sketch follows the essay under the pointer or the keyboard focus, and it moves on by itself while
     the reader is elsewhere. Every sketch is drawn from a seeded generator and a rule, and none is data. */
  function initEssayArt(canvas) {
    var essays = Array.prototype.slice.call(document.querySelectorAll(".essay[data-art]"));
    if (!essays.length) { return; }
    var context = canvas.getContext("2d"), width = 0, height = 0;
    var VIOLET = [169, 156, 245], PALE = [226, 250, 244], random = generator(29);
    function solid() { context.globalCompositeOperation = "source-over"; }
    function light() { context.globalCompositeOperation = "lighter"; }
    function disc(x, y, radius) { context.beginPath(); context.arc(x, y, radius, 0, 6.2832); context.fill(); }
    function halo(x, y, radius, color, alpha) {
      var fall = context.createRadialGradient(x, y, 0, x, y, radius);
      fall.addColorStop(0, rgba(color, alpha)); fall.addColorStop(0.4, rgba(color, alpha * 0.32)); fall.addColorStop(1, rgba(color, 0));
      context.fillStyle = fall; disc(x, y, radius);
    }

    /* A data center aisle that rushes past, with one warm machine at the end that looks back. */
    function speed() {
      var FAR = 9, TALL = 0.86, lamps = [];
      for (var i = 0; i < 230; i += 1) {
        lamps.push({ side: random() < 0.5 ? -1 : 1, row: (Math.floor(random() * 13) + 0.5) / 13 * 2 - 1, z: 0.6 + random() * FAR, warm: random() < 0.14, long: 0.06 + random() * 0.22 });
      }
      return function (time, step) {
        var cx = width / 2, cy = height / 2, lens = Math.min(width, height * 1.25) * 0.5, pace = 1.5 + 0.7 * Math.sin(time * 0.5);
        function at(x, y, z) { return [cx + x * lens / z, cy + y * lens / z]; }
        function fog(z) { return Math.max(0, 1 - z / FAR) * Math.min(1, (z - 0.55) * 2.2); }
        context.lineCap = "round";
        /* Rack edges and floor lines move with the lamps. */
        for (var n = 0; n < 12; n += 1) {
          var z = FAR - ((time * 1.5 - 1.4 * Math.cos(time * 0.5) + n * 0.75) % FAR), dim = fog(z);
          if (dim <= 0) { continue; }
          context.strokeStyle = rgba([150, 178, 204], 0.3 * dim); context.lineWidth = 0.5 + 1.1 / z;
          context.beginPath();
          [-1, 1].forEach(function (side) { var a = at(side, -TALL, z), b = at(side, TALL, z); context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); });
          context.stroke();
          var l = at(-1, TALL, z), r = at(1, TALL, z);
          context.strokeStyle = rgba(TEAL, 0.17 * dim);
          context.beginPath(); context.moveTo(l[0], l[1]); context.lineTo(r[0], r[1]); context.stroke();
        }
        context.strokeStyle = rgba([150, 178, 204], 0.2); context.lineWidth = 0.8;
        context.beginPath();
        [[-1, -TALL], [1, -TALL], [-1, TALL], [1, TALL]].forEach(function (rail) { var a = at(rail[0], rail[1], 0.6), b = at(rail[0], rail[1], FAR); context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); });
        context.stroke();
        lamps.forEach(function (lamp) {
          lamp.z -= step * pace;
          if (lamp.z < 0.6) { lamp.z += FAR - 0.6; }
          var a = at(lamp.side, lamp.row * TALL * 0.96, lamp.z), b = at(lamp.side, lamp.row * TALL * 0.96, lamp.z + lamp.long);
          context.strokeStyle = rgba(lamp.warm ? AMBER : TEAL, 0.95 * fog(lamp.z)); context.lineWidth = 0.7 + 1.9 / lamp.z;
          context.beginPath(); context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); context.stroke();
        });
        /* The machine, and an eye that opens, blinks, and looks about. */
        var half = lens * 0.2, beat = 0.5 + 0.5 * Math.sin(time * 1.9);
        halo(cx, cy, half * 4.2, AMBER, 0.32 + 0.1 * beat);
        solid();
        context.fillStyle = "#1d1206"; context.strokeStyle = rgba(AMBER, 0.95); context.lineWidth = 1.6;
        context.beginPath(); context.rect(cx - half * 0.86, cy - half * 1.15, half * 1.72, half * 2.3); context.fill(); context.stroke();
        context.strokeStyle = rgba(AMBER, 0.2); context.lineWidth = 0.7;
        context.beginPath();
        for (var bar = -8; bar <= 8; bar += 1) { context.moveTo(cx - half * 0.76, cy + bar * half * 0.13); context.lineTo(cx + half * 0.76, cy + bar * half * 0.13); }
        context.stroke();
        var phase = time % 5.2, open = phase < 0.16 ? Math.abs(phase - 0.08) / 0.08 : 1, look = half * 0.13 * Math.sin(time * 0.8), lid = half * 0.62 * open;
        context.fillStyle = "#07090d"; context.strokeStyle = "#ffeccb"; context.lineWidth = 1.8;
        context.beginPath(); context.moveTo(cx - half * 0.7, cy); context.quadraticCurveTo(cx, cy - lid, cx + half * 0.7, cy); context.quadraticCurveTo(cx, cy + lid, cx - half * 0.7, cy); context.closePath(); context.fill(); context.stroke();
        if (open > 0.5) {
          context.fillStyle = "#ffeccb"; disc(cx + look, cy, half * 0.21);
          context.fillStyle = "#1d1206"; disc(cx + look, cy, half * 0.09);
        }
        light();
      };
    }

    /* A range of ridge lines. A warm path wanders over it and a clear one climbs straight to the summit,
       where the cube of four dimensions turns. */
    function landscape() {
      var ROWS = 30, COLS = 64, corners = [], links = [], stars = [], wander = [], i;
      for (i = 0; i < 16; i += 1) {
        corners.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
        for (var bit = 1; bit < 16; bit *= 2) { if (!(i & bit)) { links.push([i, i | bit]); } }
      }
      for (i = 0; i < 70; i += 1) { stars.push([random(), random() * 0.5, 0.3 + random() * 0.8, random() * 6.2832]); }
      function hill(u, v, x, y, spread) { return Math.exp(-((u - x) * (u - x) + (v - y) * (v - y) * 0.7) / spread); }
      function lift(u, v, time) {
        return 1.02 * hill(u, v, 0.67, 0.36, 0.016) + 0.5 * hill(u, v, 0.3, 0.26, 0.02) + 0.36 * hill(u, v, 0.14, 0.52, 0.012) + 0.24 * hill(u, v, 0.45, 0.62, 0.01) + 0.2 * hill(u, v, 0.9, 0.3, 0.012)
          + 0.018 * Math.sin(u * 19 + time * 0.5 + v * 9) + 0.014 * Math.sin(u * 31 - time * 0.35 + v * 17);
      }
      /* The wandering path is a random walk held loosely to the lower slopes. */
      var spot = [0.2, 0.86];
      for (i = 0; i < 90; i += 1) {
        wander.push(spot.slice());
        var pull = i / 90;
        spot = [Math.min(0.6, Math.max(0.06, spot[0] + (random() - 0.5) * 0.13 + 0.05 * (0.08 + 0.42 * pull - spot[0]))), Math.min(0.95, Math.max(0.12, spot[1] + (random() - 0.5) * 0.15 + 0.06 * (0.9 - 0.75 * pull - spot[1])))];
      }
      function turn(p, a, b, angle) {
        var c = Math.cos(angle), s = Math.sin(angle), u = p[a], v = p[b];
        p[a] = u * c - v * s; p[b] = u * s + v * c;
      }
      return function (time) {
        var size = Math.min(width, height * 1.35), wide = size * 0.98, base = height * 0.5, deep = Math.min(height * 0.42, size * 0.4), high = size * 0.37;
        function at(u, v) {
          var spread = 0.8 + 0.26 * v;
          return [width / 2 + (u - 0.5) * wide * spread, base + v * deep - lift(u, v, time) * high * (0.72 + 0.28 * v)];
        }
        context.fillStyle = rgba(PALE, 1);
        stars.forEach(function (star) { context.globalAlpha = 0.16 + 0.3 * (0.5 + 0.5 * Math.sin(time * 0.9 + star[3])); disc(star[0] * width, star[1] * height, star[2]); });
        context.globalAlpha = 1;
        var top = at(0.67, 0.36);
        halo(top[0], top[1] - size * 0.09, size * 0.36, TEAL, 0.26);
        /* Each ridge hides what stands behind it, so the rows go down from the far one to the near one. */
        solid();
        context.lineJoin = "round";
        for (var row = 0; row < ROWS; row += 1) {
          var v = row / (ROWS - 1), line = new Path2D(), k, p;
          for (k = 0; k <= COLS; k += 1) { p = at(k / COLS, v); if (k) { line.lineTo(p[0], p[1]); } else { line.moveTo(p[0], p[1]); } }
          var skirt = new Path2D(line), right = at(1, v), left = at(0, v);
          skirt.lineTo(right[0], right[1] + deep * 0.3); skirt.lineTo(left[0], left[1] + deep * 0.3); skirt.closePath();
          context.fillStyle = "#06090c"; context.fill(skirt);
          var tone = context.createLinearGradient(left[0], 0, right[0], 0), glow = 0.24 + 0.4 * Math.exp(-Math.pow((v - 0.36) / 0.2, 2));
          tone.addColorStop(0, rgba(TEAL, 0)); tone.addColorStop(0.2, rgba(TEAL, 0.5 * glow)); tone.addColorStop(0.67, rgba([170, 246, 232], glow)); tone.addColorStop(1, rgba(TEAL, 0));
          context.strokeStyle = tone; context.lineWidth = 0.9; context.stroke(line);
        }
        light();
        context.lineCap = "round";
        /* The wandering path is drawn as far as it has got. */
        var got = (time * 7) % (wander.length + 40), last = Math.min(wander.length - 1, Math.floor(got));
        context.strokeStyle = rgba(AMBER, 0.62); context.lineWidth = 1.1;
        context.beginPath();
        wander.slice(0, last + 1).forEach(function (step, k) { var p = at(step[0], step[1]); if (k) { context.lineTo(p[0], p[1]); } else { context.moveTo(p[0], p[1]); } });
        context.stroke();
        context.fillStyle = rgba(AMBER, 0.85);
        wander.slice(0, last + 1).forEach(function (step, k) { if (k % 3 === 0) { var p = at(step[0], step[1]); disc(p[0], p[1], 1.5); } });
        var lost = at(wander[last][0], wander[last][1]);
        halo(lost[0], lost[1], 12, AMBER, 0.7);
        /* The clear path, with a light that climbs it. */
        function climb(t) { return at(0.2 + 0.47 * (t * t * (3 - 2 * t)), 0.86 - 0.5 * t); }
        context.beginPath();
        for (k = 0; k <= 40; k += 1) { p = climb(k / 40); if (k) { context.lineTo(p[0], p[1]); } else { context.moveTo(p[0], p[1]); } }
        context.strokeStyle = rgba(TEAL, 0.14); context.lineWidth = 8; context.stroke();
        context.strokeStyle = rgba(TEAL, 0.95); context.lineWidth = 2.1; context.stroke();
        var foot = climb(0), mover = climb((time * 0.16) % 1);
        halo(mover[0], mover[1], 15, PALE, 0.9);
        context.fillStyle = rgba(PALE, 0.95); disc(foot[0], foot[1], 3.2); disc(top[0], top[1], 3.2);
        /* The cube, turned in three planes and projected twice. */
        var unit = size * 0.062, middle = [top[0], top[1] - size * 0.135];
        var flat = corners.map(function (corner) {
          var q = corner.slice();
          turn(q, 0, 3, time * 0.31); turn(q, 1, 2, time * 0.22); turn(q, 2, 3, time * 0.17);
          var inner = 2.2 / (3.2 - q[3]), outer = 3.2 / (4.4 - q[2] * inner);
          return [middle[0] + q[0] * inner * outer * unit, middle[1] + q[1] * inner * outer * unit, Math.max(0, Math.min(1, (q[3] + 2) / 4))];
        });
        links.forEach(function (link) {
          var a = flat[link[0]], b = flat[link[1]], near = (a[2] + b[2]) / 2;
          context.strokeStyle = rgba(near > 0.5 ? PALE : VIOLET, 0.3 + 0.6 * near); context.lineWidth = 0.6 + 0.8 * near;
          context.beginPath(); context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); context.stroke();
        });
      };
    }

    /* Three patterns on a grid that wraps around. A cell copies itself onto a neighbor it beats. A cell
       grows with the number of neighbors that agree with it, and one that has just changed flashes. */
    function selection() {
      var COLS = 44, cells = new Uint8Array(COLS * COLS), flash = new Float32Array(COLS * COLS), colors = [TEAL, AMBER, VIOLET];
      for (var i = 0; i < cells.length; i += 1) { cells[i] = Math.floor(random() * 3); }
      function mix(times) {
        for (var n = 0; n < times; n += 1) {
          var a = Math.floor(random() * cells.length), way = Math.floor(random() * 4), x = a % COLS, y = (a - x) / COLS;
          if (way === 0) { x = (x + 1) % COLS; } else if (way === 1) { x = (x + COLS - 1) % COLS; } else if (way === 2) { y = (y + 1) % COLS; } else { y = (y + COLS - 1) % COLS; }
          var b = y * COLS + x;
          if ((cells[a] + 1) % 3 === cells[b]) { cells[b] = cells[a]; flash[b] = 1; }
        }
      }
      mix(cells.length * 400);
      flash.fill(0);
      return function (time, step) {
        mix(Math.round(cells.length * step * 5));
        var size = width / COLS, rows = Math.min(COLS, Math.ceil(height / size)), fresh = new Path2D(), x, y;
        for (var kind = 0; kind < 3; kind += 1) {
          var inner = new Path2D(), border = new Path2D();
          for (y = 0; y < rows; y += 1) {
            for (x = 0; x < COLS; x += 1) {
              var c = y * COLS + x;
              if (cells[c] !== kind) { continue; }
              var agree = (cells[y * COLS + (x + 1) % COLS] === kind) + (cells[y * COLS + (x + COLS - 1) % COLS] === kind) + (cells[((y + 1) % COLS) * COLS + x] === kind) + (cells[((y + COLS - 1) % COLS) * COLS + x] === kind);
              var dot = size * (0.13 + 0.065 * agree), path = agree === 4 ? inner : border, px = (x + 0.5) * size, py = (y + 0.5) * size;
              path.moveTo(px + dot, py); path.arc(px, py, dot, 0, 6.2832);
              if (flash[c] > 0.05) { var spark = size * 0.2 * flash[c]; fresh.moveTo(px + spark, py); fresh.arc(px, py, spark, 0, 6.2832); }
            }
          }
          context.fillStyle = rgba(colors[kind], 0.5); context.fill(inner);
          context.fillStyle = rgba(colors[kind], 0.95); context.fill(border);
        }
        context.fillStyle = "rgba(255,255,255,0.7)"; context.fill(fresh);
        var keep = Math.exp(-step * 5);
        for (var f = 0; f < flash.length; f += 1) { flash[f] *= keep; }
      };
    }

    /* A network in the shape of a brain. Signals wander it, with a ring each time one runs back into its own path. */
    function loop() {
      var nodes = [], links = [], near = [], tries = 0, i, j;
      var SHELL = [[-0.99, 0.02], [-0.94, -0.26], [-0.76, -0.5], [-0.44, -0.69], [-0.04, -0.77], [0.36, -0.72], [0.7, -0.52], [0.92, -0.24], [1, 0.06], [0.92, 0.27], [0.84, 0.33], [0.9, 0.46],
        [0.82, 0.62], [0.58, 0.7], [0.34, 0.63], [0.27, 0.6], [0.31, 0.92], [0.09, 0.92], [0.11, 0.55], [-0.02, 0.52], [-0.3, 0.52], [-0.56, 0.42], [-0.66, 0.35], [-0.88, 0.3]];
      function inside(x, y) {
        var within = false;
        for (var a = 0, b = SHELL.length - 1; a < SHELL.length; b = a, a += 1) {
          if ((SHELL[a][1] > y) !== (SHELL[b][1] > y) && x < (SHELL[b][0] - SHELL[a][0]) * (y - SHELL[a][1]) / (SHELL[b][1] - SHELL[a][1]) + SHELL[a][0]) { within = !within; }
        }
        return within;
      }
      while (nodes.length < 130 && tries < 20000) {
        var spot = [2 * random() - 1, 2 * random() - 1], free = inside(spot[0] * 1.07, spot[1] * 1.09) && spot[1] < 0.64;
        for (i = 0; free && i < nodes.length; i += 1) {
          if (Math.pow(nodes[i][0] - spot[0], 2) + Math.pow(nodes[i][1] - spot[1], 2) < 0.0105) { free = false; }
        }
        if (free) { nodes.push(spot); near.push([]); }
        tries += 1;
      }
      for (i = 0; i < nodes.length; i += 1) {
        var others = [];
        for (j = 0; j < nodes.length; j += 1) {
          if (j !== i) { others.push([Math.pow(nodes[i][0] - nodes[j][0], 2) + Math.pow(nodes[i][1] - nodes[j][1], 2), j]); }
        }
        others.sort(function (a, b) { return a[0] - b[0]; });
        for (j = 0; j < 4; j += 1) {
          var other = others[j][1];
          if (near[i].indexOf(other) < 0) { near[i].push(other); near[other].push(i); links.push([i, other]); }
        }
      }
      var lit = nodes.map(function () { return -9; }), rings = [];
      var walkers = [AMBER, TEAL, [255, 226, 170]].map(function (color, index) {
        var from = Math.floor(random() * nodes.length);
        return { color: color, from: from, to: near[from][0], part: index / 3, path: [from], trail: [] };
      });
      return function (time, step) {
        var cx = width / 2, reach = Math.min(width * 0.44, height * 0.52), cy = height / 2 - reach * 0.06;
        function at(node) { return [cx + nodes[node][0] * reach, cy + nodes[node][1] * reach]; }
        context.beginPath();
        SHELL.forEach(function (corner, k) {
          var after = SHELL[(k + 1) % SHELL.length], x = cx + corner[0] * reach, y = cy + corner[1] * reach, mx = (x + cx + after[0] * reach) / 2, my = (y + cy + after[1] * reach) / 2;
          if (k === 0) { var ahead = SHELL[SHELL.length - 1]; context.moveTo((x + cx + ahead[0] * reach) / 2, (y + cy + ahead[1] * reach) / 2); }
          context.quadraticCurveTo(x, y, mx, my);
        });
        context.closePath();
        context.fillStyle = "rgba(94,234,212,0.035)"; context.fill();
        [[14, 0.05], [7, 0.1], [1.8, 0.95]].forEach(function (ring) { context.lineWidth = ring[0]; context.strokeStyle = rgba(TEAL, ring[1]); context.stroke(); });
        halo(cx - 0.02 * reach, cy - 0.14 * reach, reach * 0.7, AMBER, 0.2);
        context.lineCap = "round";
        context.strokeStyle = rgba(TEAL, 0.2);
        context.lineWidth = 0.8;
        context.beginPath();
        links.forEach(function (link) { var a = at(link[0]), b = at(link[1]); context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); });
        context.stroke();
        walkers.forEach(function (walker) {
          walker.part += step * 3.2;
          if (walker.part >= 1) {
            walker.part -= 1;
            walker.trail.push([walker.from, walker.to, time]);
            if (walker.trail.length > 22) { walker.trail.shift(); }
            /* The signal has been at this node before, so its path has closed on itself. */
            if (walker.path.indexOf(walker.to) >= 0) { rings.push([walker.to, time, walker.color]); }
            walker.path.push(walker.to);
            if (walker.path.length > 16) { walker.path.shift(); }
            lit[walker.to] = time;
            var onward = near[walker.to].filter(function (node) { return node !== walker.from; });
            var next = onward.length ? onward[Math.floor(random() * onward.length)] : walker.from;
            walker.from = walker.to; walker.to = next;
          }
          walker.trail.forEach(function (edge) {
            var fade = 1 - (time - edge[2]) / 6;
            if (fade <= 0) { return; }
            var a = at(edge[0]), b = at(edge[1]);
            context.strokeStyle = rgba(walker.color, 0.75 * fade * fade);
            context.lineWidth = 0.8 + 1.4 * fade;
            context.beginPath(); context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); context.stroke();
          });
          var a = at(walker.from), b = at(walker.to), x = a[0] + (b[0] - a[0]) * walker.part, y = a[1] + (b[1] - a[1]) * walker.part;
          context.strokeStyle = rgba(walker.color, 0.9);
          context.lineWidth = 2.2;
          context.beginPath(); context.moveTo(a[0], a[1]); context.lineTo(x, y); context.stroke();
          halo(x, y, 16, walker.color, 0.75);
          context.fillStyle = rgba(PALE, 0.95); disc(x, y, 2.2);
        });
        nodes.forEach(function (node, index) {
          var glow = Math.max(0, 1 - (time - lit[index]) / 1.6), p = at(index);
          context.fillStyle = rgba(glow > 0 ? PALE : TEAL, 0.6 + 0.4 * glow);
          disc(p[0], p[1], 1.6 + 1.5 * glow);
        });
        rings = rings.filter(function (ring) { return time - ring[1] < 1.5; });
        rings.forEach(function (ring) {
          var age = (time - ring[1]) / 1.5, p = at(ring[0]);
          context.strokeStyle = rgba(ring[2], 0.7 * (1 - age) * (1 - age));
          context.lineWidth = 1.3;
          context.beginPath(); context.arc(p[0], p[1], 4 + 26 * (1 - (1 - age) * (1 - age)), 0, 6.2832); context.stroke();
        });
      };
    }

    /* A sketch is built the first time its essay comes into focus. */
    var makers = { speed: speed, landscape: landscape, selection: selection, loop: loop }, arts = {};

    var active = -1, drawing = null, held = false, since = 0, clock = 0, last = 0, swapTimer = 0;
    var running = false, visible = onScreen(canvas);
    function resize() {
      var ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    function render(step) {
      if (!drawing) { return; }
      clock += step;
      context.clearRect(-1, -1, width + 2, height + 2);
      context.globalCompositeOperation = "lighter";
      drawing(clock, step);
      context.globalCompositeOperation = "source-over";
    }
    function show(index) {
      var name = essays[index].dataset.art;
      drawing = arts[name] || (arts[name] = makers[name]());
      /* Sizing the canvas again hands the new sketch a bitmap with nothing of the last one on it. */
      resize();
      canvas.style.opacity = 1;
      if (!running) { render(0); }
    }
    function select(index) {
      since = performance.now();
      if (index === active) { return; }
      var first = active < 0;
      active = index;
      essays.forEach(function (essay, i) { essay.classList.toggle("lit", i === index); });
      clearTimeout(swapTimer);
      if (first) { show(index); return; }
      canvas.style.opacity = 0;
      swapTimer = setTimeout(function () { show(index); }, 220);
    }
    function tick(now) {
      var step = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      if (!held && now - since > 7000) { select((active + 1) % essays.length); }
      render(step);
      if (visible && !document.hidden) { requestAnimationFrame(tick); } else { running = false; }
    }
    function start() {
      if (reducedMotion || document.hidden || !visible || running) { return; }
      running = true; last = performance.now(); since = last;
      requestAnimationFrame(tick);
    }
    essays.forEach(function (essay, index) {
      essay.addEventListener("pointerenter", function (event) { if (event.pointerType === "mouse") { held = true; select(index); } });
      essay.addEventListener("pointerleave", function () { held = false; since = performance.now(); });
      essay.addEventListener("focus", function () { held = true; select(index); });
      essay.addEventListener("blur", function () { held = false; since = performance.now(); });
    });
    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { resize(); if (!running) { render(0); } }, 140);
    });
    document.addEventListener("visibilitychange", start);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        start();
      }, { rootMargin: "120px 0px" }).observe(canvas);
    }
    resize();
    select(0);
    start();
  }

  /* About: one selection loop at five scales, from chemistry up to the cosmos. Each medallion runs its own small
     simulation inside a ring of three arcs, which are variation (scattered dots), selection (a stroke that narrows),
     and memory (a doubled line). Light climbs from each scale to the next, and the reshape curve carries culture
     and minds back down into biology and chemistry. The Trigger reshape button sends a burst along that curve, and
     the two lower simulations take the energy when it lands. The drawing is an illustration and carries no data. */
  function initHierarchy(canvas) {
    var context = canvas.getContext("2d"), figure = canvas.closest(".hierarchy-stage"), random = generator(30);
    var buttons = Array.prototype.slice.call(figure.querySelectorAll(".scale"));
    var caption = document.getElementById("hierarchy-caption"), trigger = document.getElementById("hierarchy-reshape");
    var PALE = [241, 243, 246], ICE = [205, 214, 228], SKY = [125, 211, 252], MINT = [182, 245, 208], VIOLET = [169, 156, 245];
    var TURN = 6.283185, HUES = [SKY, TEAL, MINT, AMBER, VIOLET], CHEMISTRY = 0, BIOLOGY = 1, MINDS = 2, CULTURE = 3;
    var narrow = window.matchMedia("(max-width: 760px)");
    var width = 0, height = 0, ratio = 1, size = 1, spots = [], curves = [], links = [], still = null, rings = [];
    /* `ink` scales every mark of the medallion being drawn, so its siblings can soften while one is in focus. */
    var ink = 1, time = 0;

    var sprites = {};
    function sprite(color) {
      var key = color.join(), made = sprites[key];
      if (made) { return made; }
      made = sprites[key] = document.createElement("canvas");
      made.width = made.height = 64;
      var brush = made.getContext("2d"), wash = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
      wash.addColorStop(0, rgba(color, 1)); wash.addColorStop(0.22, rgba(color, 0.5)); wash.addColorStop(0.55, rgba(color, 0.12)); wash.addColorStop(1, rgba(color, 0));
      brush.fillStyle = wash; brush.fillRect(0, 0, 64, 64);
      return made;
    }
    function glow(x, y, radius, color, alpha) {
      context.globalAlpha = Math.min(1, alpha * ink);
      context.drawImage(sprite(color), x - radius, y - radius, 2 * radius, 2 * radius);
      context.globalAlpha = 1;
    }
    function dot(path, x, y, radius) { path.moveTo(x + radius, y); path.arc(x, y, radius, 0, TURN); }
    function fill(path, color, alpha) { context.fillStyle = rgba(color, Math.min(1, alpha * ink)); context.fill(path); }
    function stroke(path, color, alpha, wide) { context.strokeStyle = rgba(color, Math.min(1, alpha * ink)); context.lineWidth = wide; context.stroke(path); }
    function smooth(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }
    function blend(a, b, t) { return a.map(function (value, k) { return Math.round(value + (b[k] - value) * t); }); }

    /* Every simulation below lives in a disc of radius one. step() advances it, draw() paints it about the origin at
       the given radius, and energize() is the jolt that arrives along the reshape curve. */

    /* Atoms wander, bond end to end into chains of up to six, and curl into rings. An open chain breaks easily and a
       closed ring seldom does, so rings are what is left. */
    function chemistry() {
      var COUNT = 30, BOND = 0.185, atoms = [], chains = [], heat = 0, dye = 0;
      /* The distances between corners of a hexagon, by how many bonds apart they are. */
      var APART = [0, 1, 1.732, 2, 1.732, 1];
      for (var i = 0; i < COUNT; i += 1) {
        var r = 0.8 * Math.sqrt(random()), turn = random() * TURN;
        atoms.push({ x: r * Math.cos(turn), y: r * Math.sin(turn), vx: 0, vy: 0, chain: null });
        chains.push({ parts: [i], closed: false, dye: 0, age: 0 });
        atoms[i].chain = chains[i];
      }
      function own(chain) { chain.parts.forEach(function (part) { atoms[part].chain = chain; }); chains.push(chain); }
      function drop(chain) { chains.splice(chains.indexOf(chain), 1); }
      function split(chain, at) {
        drop(chain);
        [chain.parts.slice(0, at), chain.parts.slice(at)].forEach(function (parts) { if (parts.length) { own({ parts: parts, closed: false, dye: chain.dye, age: 0 }); } });
      }
      function spring(a, b, length, force, step) {
        var dx = b.x - a.x, dy = b.y - a.y, far = Math.sqrt(dx * dx + dy * dy) || 0.001, push = force * (far - length) * step / far;
        a.vx += dx * push; a.vy += dy * push; b.vx -= dx * push; b.vy -= dy * push;
      }
      return {
        energize: function (amount) { heat = Math.min(1, heat + amount); dye = Math.min(1, dye + 2 * amount); },
        step: function (step) {
          var i, j, k;
          heat *= Math.exp(-step * 0.9); dye *= Math.exp(-step * 0.16);
          for (i = 0; i < COUNT; i += 1) {
            for (j = i + 1; j < COUNT; j += 1) {
              var a = atoms[i], b = atoms[j];
              if (a.chain === b.chain) { continue; }
              var dx = b.x - a.x, dy = b.y - a.y, near = dx * dx + dy * dy;
              if (near > 0.1) { continue; }
              var one = a.chain, two = b.chain, lead = one.parts, tail = two.parts;
              var ends = !one.closed && !two.closed && lead.length + tail.length <= 6 && (lead[0] === i || lead[lead.length - 1] === i) && (tail[0] === j || tail[tail.length - 1] === j);
              if (!ends) { if (near < 0.075) { spring(a, b, 0.274, 34, step); } continue; }
              if (near < BOND * BOND * 2.4 && random() < step * 9 * (1 - heat)) {
                if (lead[0] === i) { lead = lead.slice().reverse(); }
                if (tail[tail.length - 1] === j) { tail = tail.slice().reverse(); }
                drop(one); drop(two);
                own({ parts: lead.concat(tail), closed: false, dye: dye, age: 0 });
              } else { spring(a, b, BOND, 2.5, step); }
            }
          }
          chains.slice().forEach(function (chain) {
            var parts = chain.parts, n = parts.length;
            chain.age += step;
            for (j = 0; j < n; j += 1) { for (k = j + 1; k < n; k += 1) { spring(atoms[parts[j]], atoms[parts[k]], BOND * APART[k - j], k - j === 1 ? 130 : 42, step); } }
            if (n === 6 && !chain.closed) {
              var head = atoms[parts[0]], end = atoms[parts[5]];
              if (Math.abs(head.x - end.x) + Math.abs(head.y - end.y) < 1.5 * BOND) { chain.closed = true; chain.age = 0; }
            }
            if (n > 1 && random() < step * (chain.closed ? 0.035 + 2.6 * heat : 0.1 + 1.6 * heat)) { split(chain, 1 + Math.floor(random() * (n - 1))); }
          });
          var wild = Math.sqrt(step) * (0.42 + 3.2 * heat), drag = Math.exp(-step * 3.2);
          atoms.forEach(function (atom) {
            atom.vx = (atom.vx + (random() - 0.5) * wild) * drag; atom.vy = (atom.vy + (random() - 0.5) * wild) * drag;
            var away = Math.sqrt(atom.x * atom.x + atom.y * atom.y);
            if (away > 0.8) { atom.vx -= atom.x / away * (away - 0.8) * 22 * step; atom.vy -= atom.y / away * (away - 0.8) * 22 * step; }
            atom.x += atom.vx * step; atom.y += atom.vy * step;
            if (away > 0.95) { atom.x *= 0.95 / away; atom.y *= 0.95 / away; }
          });
        },
        draw: function (reach) {
          var open = new Path2D(), shut = new Path2D(), loose = new Path2D(), firm = new Path2D(), dyed = new Path2D(), dyedAtoms = new Path2D();
          chains.forEach(function (chain) {
            var line = chain.dye > 0.3 ? dyed : chain.closed ? shut : open, beads = chain.dye > 0.3 ? dyedAtoms : chain.closed ? firm : loose, mx = 0, my = 0;
            chain.dye *= 0.9985;
            chain.parts.forEach(function (part, k) {
              var x = atoms[part].x * reach, y = atoms[part].y * reach;
              mx += x; my += y;
              if (k) { line.lineTo(x, y); } else { line.moveTo(x, y); }
              dot(beads, x, y, reach * (chain.closed ? 0.044 : 0.036));
            });
            if (chain.closed) {
              line.closePath();
              glow(mx / 6, my / 6, reach * (0.42 + 0.5 * Math.exp(-chain.age * 2.5)), chain.dye > 0.3 ? AMBER : SKY, 0.26 + 0.6 * Math.exp(-chain.age * 2.5));
            }
          });
          stroke(open, ICE, 0.5, reach * 0.018); stroke(shut, SKY, 0.95, reach * 0.028); stroke(dyed, AMBER, 0.95, reach * 0.028);
          fill(loose, ICE, 0.75); fill(firm, [224, 244, 255], 1); fill(dyedAtoms, [255, 236, 206], 1);
        }
      };
    }

    /* A double helix that opens at a moving fork, copies itself with a change or two, and lets the copy drift off. */
    function biology() {
      var RUNGS = 30, LONG = 9, own = new Float32Array(RUNGS), copy = new Float32Array(RUNGS), clock = 2.6, heat = 0, spin = 0;
      function helix(reach, side, apart, wobble, changes, alpha) {
        var front = [new Path2D(), new Path2D()], back = new Path2D(), rungs = new Path2D(), marked = new Path2D(), tips = new Path2D(), before = null;
        for (var k = 0; k < RUNGS; k += 1) {
          var s = -1 + 2 * k / (RUNGS - 1), phase = s * 5.4 + spin, open = apart(s);
          var middle = side * open + 0.055 * Math.sin(s * 2.3 + time * 0.9) + wobble * Math.sin(s * 7 - time * 11), wide = 0.225 * (1 - 0.18 * open / 0.3), y = s * 0.8 * reach;
          var x1 = (middle + wide * Math.sin(phase)) * reach, x2 = (middle - wide * Math.sin(phase)) * reach, near = Math.cos(phase);
          var path = changes[k] > 0.15 ? marked : rungs;
          path.moveTo(x1, y); path.lineTo(x2, y);
          if (changes[k] > 0.15) { dot(tips, near > 0 ? x1 : x2, y, reach * 0.045); }
          if (before) {
            [[x1, near], [x2, -near]].forEach(function (end, strand) {
              var line = end[1] > 0 ? front[strand] : back;
              line.moveTo(before[strand], before[2]); line.lineTo(end[0], y);
            });
          }
          before = [x1, x2, y];
        }
        context.lineCap = "round";
        stroke(back, TEAL, 0.4 * alpha, reach * 0.024);
        stroke(rungs, [160, 240, 226], 0.32 * alpha, reach * 0.016); stroke(marked, AMBER, 0.95 * alpha, reach * 0.032);
        stroke(front[0], TEAL, 0.16 * alpha, reach * 0.12); stroke(front[1], PALE, 0.08 * alpha, reach * 0.12);
        stroke(front[0], TEAL, alpha, reach * 0.045); stroke(front[1], [226, 252, 246], 0.95 * alpha, reach * 0.045);
        fill(tips, [255, 236, 206], alpha);
      }
      return {
        energize: function (amount) {
          heat = Math.min(1, heat + amount);
          if (random() < 0.12) { own[Math.floor(random() * RUNGS)] = 1.4; }
        },
        step: function (step) {
          heat *= Math.exp(-step * 0.8); spin += step * (0.85 + 5 * heat);
          var after = clock + step * (1 + 0.8 * heat);
          if (after >= LONG) {
            after -= LONG; copy.fill(0);
            copy[4 + Math.floor(random() * (RUNGS - 8))] = 1; copy[4 + Math.floor(random() * (RUNGS - 8))] = 1;
          }
          clock = after;
          for (var k = 0; k < RUNGS; k += 1) { own[k] *= Math.exp(-step * 0.13); }
        },
        draw: function (reach) {
          var part = clock / LONG, fork = -1.1 + 2.7 * Math.min(1, part / 0.62), leave = smooth((part - 0.72) / 0.28), wobble = 0.09 * heat;
          function apart(s) { return 0.29 * smooth((fork - s) / 0.6); }
          context.rotate(0.3);
          glow(0, 0, reach * 0.95, TEAL, 0.16 + 0.4 * heat);
          if (part > 0.01) { helix(reach, 1, function (s) { return apart(s) * (1 + 0.7 * leave); }, wobble, copy, (1 - leave) * Math.min(1, part * 12)); }
          helix(reach, -1, function (s) { return apart(s) * (1 - leave); }, wobble, own, 1);
          context.rotate(-0.3);
        }
      };
    }

    /* A small recurrent network. Each pulse follows a closed path, so it comes back to the node it left, and that node
       is still changed from the last time. Paths that carry pulses stay brighter. */
    function minds() {
      var nodes = [], near = [], edges = [], weight = {}, pulses = [], bursts = [], i, j;
      while (nodes.length < 20) {
        var turn = random() * TURN, r = 0.84 * Math.sqrt(random()), spot = { x: r * Math.cos(turn), y: r * Math.sin(turn), mark: 0 };
        if (nodes.every(function (node) { return Math.pow(node.x - spot.x, 2) + Math.pow(node.y - spot.y, 2) > 0.075; })) { nodes.push(spot); near.push([]); }
      }
      function name(a, b) { return a < b ? a + "-" + b : b + "-" + a; }
      for (i = 0; i < nodes.length; i += 1) {
        var others = nodes.map(function (node, k) { return [Math.pow(node.x - nodes[i].x, 2) + Math.pow(node.y - nodes[i].y, 2), k]; }).sort(function (a, b) { return a[0] - b[0]; });
        for (j = 1; j < 4; j += 1) {
          var other = others[j][1];
          if (near[i].indexOf(other) < 0) { near[i].push(other); near[other].push(i); edges.push([i, other]); weight[name(i, other)] = 0; }
        }
      }
      /* The shortest way back to where the pulse began that does not simply turn around. */
      function circuit() {
        var from = Math.floor(random() * nodes.length), first = near[from][Math.floor(random() * near[from].length)], came = {}, queue = [first];
        came[first] = from;
        while (queue.length) {
          var at = queue.shift(), next = near[at].filter(function (node) { return !(at === first && node === from) && (came[node] === undefined); });
          if (at === from) { break; }
          next.forEach(function (node) { came[node] = at; queue.push(node); });
        }
        if (came[from] === undefined) { return [from, first, from]; }
        var path = [from], step = came[from];
        while (step !== from) { path.unshift(step); step = came[step]; }
        path.unshift(from);
        return path;
      }
      for (i = 0; i < 4; i += 1) { pulses.push({ path: circuit(), at: 0, part: i / 4, hue: [TEAL, AMBER, MINT, PALE][i] }); }
      return {
        energize: function () { return; },
        step: function (step) {
          pulses.forEach(function (pulse) {
            var a = nodes[pulse.path[pulse.at]], b = nodes[pulse.path[pulse.at + 1]];
            pulse.part += step * 0.62 / Math.max(0.12, Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2)));
            if (pulse.part < 1) { return; }
            weight[name(pulse.path[pulse.at], pulse.path[pulse.at + 1])] = 1;
            pulse.part = 0; pulse.at += 1; b.mark = Math.max(b.mark, 0.45);
            if (pulse.at === pulse.path.length - 1) {
              b.mark = 1; bursts.push({ node: b, age: 0, hue: pulse.hue });
              pulse.path = circuit(); pulse.at = 0;
            }
          });
          nodes.forEach(function (node) { node.mark *= Math.exp(-step * 0.28); });
          Object.keys(weight).forEach(function (key) { weight[key] *= Math.exp(-step * 0.3); });
          bursts.forEach(function (burst) { burst.age += step; });
          bursts = bursts.filter(function (burst) { return burst.age < 1.3; });
        },
        draw: function (reach) {
          var quiet = new Path2D(), base = new Path2D();
          edges.forEach(function (edge) {
            var a = nodes[edge[0]], b = nodes[edge[1]], used = weight[name(edge[0], edge[1])];
            quiet.moveTo(a.x * reach, a.y * reach); quiet.lineTo(b.x * reach, b.y * reach);
            if (used < 0.08) { return; }
            var line = new Path2D();
            line.moveTo(a.x * reach, a.y * reach); line.lineTo(b.x * reach, b.y * reach);
            stroke(line, MINT, 0.75 * used, reach * (0.016 + 0.03 * used));
          });
          stroke(quiet, MINT, 0.22, reach * 0.014);
          nodes.forEach(function (node) {
            dot(base, node.x * reach, node.y * reach, reach * (0.038 + 0.035 * node.mark));
            if (node.mark > 0.1) { glow(node.x * reach, node.y * reach, reach * 0.24, MINT, 0.6 * node.mark); }
          });
          fill(base, [226, 252, 236], 0.92);
          bursts.forEach(function (burst) {
            var part = burst.age / 1.3, ring = new Path2D();
            dot(ring, burst.node.x * reach, burst.node.y * reach, reach * (0.06 + 0.26 * (1 - Math.pow(1 - part, 2))));
            stroke(ring, burst.hue, 0.9 * (1 - part), reach * 0.02);
          });
          pulses.forEach(function (pulse) {
            var a = nodes[pulse.path[pulse.at]], b = nodes[pulse.path[pulse.at + 1]], x = (a.x + (b.x - a.x) * pulse.part) * reach, y = (a.y + (b.y - a.y) * pulse.part) * reach, line = new Path2D();
            line.moveTo(a.x * reach, a.y * reach); line.lineTo(x, y);
            stroke(line, pulse.hue, 0.9, reach * 0.034);
            glow(x, y, reach * 0.2, pulse.hue, 1);
          });
        }
      };
    }

    /* Ideas drift into a lens of attention. The kind in fashion passes, grows, and leaves as three copies, and the
       other kinds fade. Which kind is in fashion changes every few seconds. */
    function culture() {
      var glyphs = [], wait = 0, fashion = 0, change = 9;
      function glyph(path, kind, x, y, r, turn) {
        var corners = [3, 4, 0, 10][kind];
        if (!corners) { dot(path, x, y, r * 0.86); return; }
        for (var k = 0; k <= corners; k += 1) {
          var angle = turn + TURN * k / corners - TURN / 4, far = kind === 3 && k % 2 ? r * 0.46 : r;
          if (k) { path.lineTo(x + far * Math.cos(angle), y + far * Math.sin(angle)); } else { path.moveTo(x + far * Math.cos(angle), y + far * Math.sin(angle)); }
        }
        path.closePath();
      }
      function add(kind, x, y, vy, size, passed) { glyphs.push({ kind: kind, x: x, y: y, vy: vy, size: size, passed: passed, fade: 0, turn: random() * TURN, spin: (random() - 0.5) * 1.2 }); }
      return {
        energize: function () { return; },
        step: function (step) {
          wait -= step; change -= step;
          if (change < 0) { change = 9; fashion = (fashion + 1) % 4; }
          if (wait < 0) { wait = 0.34; add(random() < 0.38 ? fashion : (fashion + 1 + Math.floor(random() * 3)) % 4, -0.86, (random() - 0.5) * 0.9, 0, 0.1, false); }
          glyphs.slice().forEach(function (one) {
            var was = one.x;
            one.x += step * (one.passed ? 0.34 : 0.3); one.turn += one.spin * step;
            if (one.x < 0) { one.y += (0.45 * one.y - one.y) * step * 0.9; } else { one.y += one.vy * step; }
            if (was < 0 && one.x >= 0) {
              if (one.kind === fashion) {
                one.passed = true; one.size = 0.12; one.vy = 0.02;
                add(one.kind, one.x, one.y, -0.3, 0.12, true); add(one.kind, one.x, one.y, 0.3, 0.12, true);
              } else { one.fade = 0.01; one.vy = 0.12; }
            }
            if (one.fade > 0) { one.fade += step * 1.1; }
            if (one.x * one.x + one.y * one.y > 0.74 && one.x > 0 && one.fade === 0) { one.fade = 0.01; }
          });
          glyphs = glyphs.filter(function (one) { return one.fade < 1; });
        },
        draw: function (reach) {
          var lens = new Path2D(), tall = reach * 0.7, deep = reach * 0.52;
          lens.moveTo(0, -tall); lens.quadraticCurveTo(deep, 0, 0, tall); lens.quadraticCurveTo(-deep, 0, 0, -tall);
          glow(0, 0, reach * 0.8, AMBER, 0.28 + 0.06 * Math.sin(time * 1.7));
          fill(lens, AMBER, 0.13); stroke(lens, [255, 226, 176], 0.8, reach * 0.02);
          var waiting = new Path2D(), passed = new Path2D();
          glyphs.forEach(function (one) {
            var born = Math.min(1, (one.x + 0.86) * 6), x = one.x * reach, y = one.y * reach;
            if (one.fade > 0) { var gone = new Path2D(); glyph(gone, one.kind, x, y, one.size * reach * (1 - 0.35 * one.fade), one.turn); stroke(gone, one.passed ? AMBER : ICE, 0.7 * (1 - one.fade), reach * 0.02); return; }
            if (one.passed) { glow(x, y, reach * 0.24, AMBER, 0.6); }
            glyph(one.passed ? passed : waiting, one.kind, x, y, one.size * reach * born, one.turn);
          });
          stroke(waiting, [232, 205, 166], 0.75, reach * 0.022);
          fill(passed, AMBER, 0.95);
        }
      };
    }

    /* A spiral galaxy, with small daughter rings that bud from the core and drift outward. */
    function cosmos() {
      var stars = [], buds = [], wait = 0.4, spin = 0, i;
      for (i = 0; i < 230; i += 1) {
        var r = 0.05 + 0.76 * Math.pow(random(), 0.72), blur = (random() + random() - 1) * (0.62 - 0.36 * r);
        stars.push([r, (i % 2) * TURN / 2 + r * 5.4 + blur, 0.5 + random() * 1.1, random() < 0.24 ? 1 : 0]);
      }
      function lay(r, angle) { var x = r * Math.cos(angle), y = r * Math.sin(angle) * 0.56; return [x * 0.94 + y * 0.34, y * 0.94 - x * 0.34]; }
      return {
        energize: function () { return; },
        step: function (step) {
          spin -= step * 0.22; wait -= step;
          if (wait < 0) { wait = 2.1; buds.push({ way: random() * TURN, age: 0 }); }
          buds.forEach(function (bud) { bud.age += step / 5.5; });
          buds = buds.filter(function (bud) { return bud.age < 1; });
        },
        draw: function (reach) {
          var plain = new Path2D(), pale = new Path2D();
          glow(0, 0, reach * 0.8, VIOLET, 0.42); glow(0, 0, reach * 0.3, [255, 236, 214], 0.95);
          stars.forEach(function (star) {
            var p = lay(star[0], star[1] + spin), wide = star[2] * reach * 0.021;
            (star[3] ? pale : plain).rect(p[0] * reach - wide / 2, p[1] * reach - wide / 2, wide, wide);
          });
          fill(plain, [190, 180, 255], 0.85); fill(pale, PALE, 0.95);
          buds.forEach(function (bud) {
            var out = 0.12 + 0.78 * smooth(bud.age), x = out * Math.cos(bud.way) * reach, y = out * Math.sin(bud.way) * reach, ring = new Path2D(), seen = Math.sin(Math.PI * bud.age);
            dot(ring, x, y, reach * (0.04 + 0.13 * bud.age));
            context.setLineDash([reach * 0.045, reach * 0.035]); stroke(ring, VIOLET, seen, reach * 0.018); context.setLineDash([]);
            glow(x, y, reach * (0.08 + 0.13 * bud.age), VIOLET, 0.8 * seen);
          });
        }
      };
    }

    var scales = [chemistry(), biology(), minds(), culture(), cosmos()];

    /* The ring around a medallion, drawn once and then turned. */
    function ringSprite(index) {
      var RADIUS = size * 1.2, half = Math.ceil(RADIUS * 1.22), made = document.createElement("canvas"), hue = HUES[index], k;
      made.width = made.height = Math.round(2 * half * ratio);
      var brush = made.getContext("2d");
      brush.setTransform(ratio, 0, 0, ratio, half * ratio, half * ratio);
      brush.lineCap = "round";
      var SPAN = 1.62, START = [0, TURN / 3, 2 * TURN / 3].map(function (turn) { return turn - TURN / 4 - SPAN / 2; });
      var dashed = index === 4 ? [size * 0.05, size * 0.075] : [];
      brush.shadowColor = rgba(hue, 0.9); brush.shadowBlur = size * 0.12 * ratio;
      /* Variation: many dots of different sizes. */
      var chance = generator(5 + index);
      brush.fillStyle = rgba(hue, 0.95);
      for (k = 0; k < 11; k += 1) {
        var at = START[0] + SPAN * k / 11, off = RADIUS + (chance() - 0.5) * size * 0.09;
        brush.beginPath(); brush.arc(off * Math.cos(at), off * Math.sin(at), size * (0.014 + 0.024 * chance()), 0, TURN); brush.fill();
      }
      /* Selection: a stroke that narrows. */
      brush.strokeStyle = rgba(hue, 0.95);
      if (index === 4) { brush.setLineDash(dashed); brush.lineWidth = size * 0.035; brush.beginPath(); brush.arc(0, 0, RADIUS, START[1], START[1] + SPAN * 0.93); brush.stroke(); }
      else {
        brush.beginPath();
        for (k = 0; k <= 24; k += 1) { var outer = RADIUS + size * 0.052 * (1 - k / 27), a = START[1] + SPAN * 0.95 * k / 24; brush.lineTo(outer * Math.cos(a), outer * Math.sin(a)); }
        for (k = 24; k >= 0; k -= 1) { var inner = RADIUS - size * 0.052 * (1 - k / 27), c = START[1] + SPAN * 0.95 * k / 24; brush.lineTo(inner * Math.cos(c), inner * Math.sin(c)); }
        brush.closePath(); brush.fill();
      }
      /* Memory: the same line kept twice. */
      brush.lineWidth = size * 0.022;
      [-0.035, 0.035].forEach(function (shift) { brush.beginPath(); brush.arc(0, 0, RADIUS + shift * size, START[2], START[2] + SPAN * 0.93); brush.stroke(); });
      brush.setLineDash([]);
      START.forEach(function (start) {
        var tip = start + SPAN + 0.05;
        brush.save(); brush.rotate(tip); brush.translate(RADIUS, 0);
        brush.beginPath(); brush.moveTo(0, size * 0.045); brush.lineTo(-size * 0.075, -size * 0.07); brush.lineTo(size * 0.075, -size * 0.07); brush.closePath(); brush.fill();
        brush.restore();
      });
      if (index === 4) {
        brush.shadowBlur = 0; brush.strokeStyle = rgba(hue, 0.5); brush.lineWidth = 1; brush.setLineDash([2, 6]);
        brush.beginPath(); brush.arc(0, 0, RADIUS * 1.13, 0, TURN); brush.stroke();
      }
      return { image: made, half: half };
    }

    /* A cubic curve as evenly numbered samples with its normals, so a particle costs one lookup. */
    function sampled(p0, p1, p2, p3) {
      var STEPS = 90, at = [];
      for (var k = 0; k <= STEPS; k += 1) {
        var t = k / STEPS, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        var tx = 3 * (u * u * (p1[0] - p0[0]) + 2 * u * t * (p2[0] - p1[0]) + t * t * (p3[0] - p2[0])), ty = 3 * (u * u * (p1[1] - p0[1]) + 2 * u * t * (p2[1] - p1[1]) + t * t * (p3[1] - p2[1])), long = Math.sqrt(tx * tx + ty * ty) || 1;
        at.push([a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1], -ty / long, tx / long]);
      }
      return at;
    }
    function along(curve, t, side) {
      var place = Math.max(0, Math.min(0.9999, t)) * (curve.length - 1), k = Math.floor(place), f = place - k, a = curve[k], b = curve[k + 1];
      return [a[0] + (b[0] - a[0]) * f + a[2] * side, a[1] + (b[1] - a[1]) * f + a[3] * side];
    }

    /* A wide screen lays the scales out left to right, rising. A narrow one stacks them, with chemistry at the foot. */
    function layout() {
      var tall = narrow.matches, i;
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      size = tall ? Math.min(width * 0.15, height * 0.068) : width * 0.0715;
      var far = size * 1.42;
      spots = scales.map(function (scale, k) { return tall ? [width * 0.46, height * (0.895 - 0.199 * k)] : [width * (0.108 + 0.196 * k), height * (0.478 - 0.04 * k)]; });
      buttons.forEach(function (button, k) {
        button.style.left = (tall ? spots[k][0] + size * 1.42 : spots[k][0]).toFixed(1) + "px";
        button.style.top = (tall ? spots[k][1] : spots[k][1] - size * 1.2 - Math.max(18, size * 0.34)).toFixed(1) + "px";
      });
      /* Each reshape curve leaves the higher scale, swings out past the medallions, and comes back in lower down. */
      curves = [[CULTURE, CHEMISTRY, tall ? 0.055 : 0.9], [CULTURE, BIOLOGY, tall ? 0.105 : 0.825], [MINDS, BIOLOGY, tall ? 0.165 : 0.75]].map(function (route) {
        var from = spots[route[0]], to = spots[route[1]], p0, p3, bow;
        if (tall) {
          p0 = [from[0] - far, from[1]]; p3 = [to[0] - far, to[1] - (route[1] === BIOLOGY && route[0] === CULTURE ? 0 : 0)];
          bow = (route[2] * width - 0.25 * p0[0]) / 0.75;
          return { from: route[0], to: route[1], at: sampled(p0, [bow, p0[1]], [bow, p3[1]], p3) };
        }
        p0 = [from[0], from[1] + far]; p3 = [to[0], to[1] + far];
        bow = (route[2] * height - 0.125 * (p0[1] + p3[1])) / 0.75;
        return { from: route[0], to: route[1], at: sampled(p0, [p0[0], bow], [p3[0], bow], p3) };
      });
      links = [];
      for (i = 0; i < 4; i += 1) {
        var a = spots[i], b = spots[i + 1], reach = size * 1.36;
        if (tall) { links.push(sampled([a[0], a[1] - reach], [a[0], a[1] - reach - 4], [b[0], b[1] + reach + 4], [b[0], b[1] + reach])); }
        else {
          var one = [a[0] + reach * 0.78, a[1] - reach * 0.62], two = [b[0] - reach * 0.78, b[1] - reach * 0.62 + size * 0.1], lift = size * 0.42;
          links.push(sampled(one, [one[0] + size * 0.25, one[1] - lift], [two[0] - size * 0.25, two[1] - lift], two));
        }
      }
      rings = scales.map(function (scale, k) { return ringSprite(k); });
      still = backdrop();
      if (trigger) { trigger.style.left = tall ? "" : ((spots[CULTURE][0] + spots[CHEMISTRY][0]) / 2).toFixed(1) + "px"; trigger.style.top = tall ? "" : (0.9 * height).toFixed(1) + "px"; }
    }

    /* Everything that holds still: faint stars, the glow behind each medallion, its dark glass, and the curves. */
    function backdrop() {
      var made = document.createElement("canvas"), chance = generator(77), live = context, k;
      made.width = canvas.width; made.height = canvas.height;
      context = made.getContext("2d"); ink = 1;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      for (k = 0; k < 190; k += 1) { context.fillStyle = rgba(PALE, 0.04 + 0.2 * chance() * chance()); context.fillRect(chance() * width, chance() * height, 1.2, 1.2); }
      spots.forEach(function (spot, index) { glow(spot[0], spot[1], size * 2.5, HUES[index], 0.2); });
      context.lineCap = "round";
      curves.forEach(function (curve) {
        var line = new Path2D(), foot = along(curve.at, 1, 0), start = along(curve.at, 0, 0);
        curve.at.forEach(function (p) { line.lineTo(p[0], p[1]); });
        var tone = context.createLinearGradient(start[0], start[1], foot[0], foot[1]);
        tone.addColorStop(0, rgba(HUES[curve.from], 1)); tone.addColorStop(0.5, rgba(VIOLET, 1)); tone.addColorStop(1, rgba(HUES[curve.to], 1));
        context.strokeStyle = tone;
        [[size * 0.26, 0.045], [size * 0.12, 0.08], [Math.max(1.3, size * 0.024), 0.75]].forEach(function (coat) { context.globalAlpha = coat[1]; context.lineWidth = coat[0]; context.stroke(line); });
        /* Two finer strands beside the main one. */
        [-1, 1].forEach(function (side) {
          var strand = new Path2D();
          curve.at.forEach(function (p, n) { var off = side * size * 0.1 * Math.sin(Math.PI * n / (curve.at.length - 1)); strand.lineTo(p[0] + p[2] * off, p[1] + p[3] * off); });
          context.globalAlpha = 0.28; context.lineWidth = 0.8; context.stroke(strand);
        });
        context.globalAlpha = 1;
        var back = along(curve.at, 0.97, 0), angle = Math.atan2(foot[1] - back[1], foot[0] - back[0]), wide = size * 0.13;
        context.save(); context.translate(foot[0], foot[1]); context.rotate(angle);
        context.fillStyle = rgba(HUES[curve.to], 0.95);
        context.beginPath(); context.moveTo(wide * 0.9, 0); context.lineTo(-wide * 0.7, -wide * 0.75); context.lineTo(-wide * 0.35, 0); context.lineTo(-wide * 0.7, wide * 0.75); context.closePath(); context.fill();
        context.restore();
      });
      links.forEach(function (link, index) {
        var line = new Path2D(), from = link[0], to = link[link.length - 1], tone = context.createLinearGradient(from[0], from[1], to[0], to[1]);
        link.forEach(function (p) { line.lineTo(p[0], p[1]); });
        tone.addColorStop(0, rgba(HUES[index], 0.1)); tone.addColorStop(1, rgba(HUES[index + 1], 0.5));
        context.strokeStyle = tone; context.lineWidth = 1; context.stroke(line);
      });
      spots.forEach(function (spot, index) {
        var glass = context.createRadialGradient(spot[0] - size * 0.3, spot[1] - size * 0.45, size * 0.1, spot[0], spot[1], size * 1.06);
        glass.addColorStop(0, rgba(blend([13, 17, 24], HUES[index], 0.1), 1)); glass.addColorStop(0.7, "rgba(8,11,16,1)"); glass.addColorStop(1, rgba(blend([7, 9, 13], HUES[index], 0.13), 1));
        context.fillStyle = glass; context.beginPath(); context.arc(spot[0], spot[1], size * 1.05, 0, TURN); context.fill();
        context.strokeStyle = rgba(HUES[index], 0.3); context.lineWidth = 1; context.stroke();
      });
      context = live;
      return made;
    }

    /* Light in flight. A particle holds a curve, how far along it is, and how far to one side. */
    var climbers = [], falling = [], jolts = [0, 0, 0, 0, 0], waves = [], surge = 0, idle = 0;
    for (var c = 0; c < 36; c += 1) { climbers.push({ link: c % 4, t: random(), pace: 0.2 + 0.16 * random(), side: (random() - 0.5) * 0.2, size: 0.07 + 0.07 * random() }); }
    function drop(route, t, pace, hue, strong) { falling.push({ curve: curves[route], t: t, pace: pace, hue: hue, side: (random() + random() - 1) * (strong ? 0.34 : 0.12), size: strong ? 0.12 + 0.14 * random() : 0.11, strong: strong }); }
    function reshape() {
      if (falling.length > 420) { return; }
      surge = 1;
      jolts[CULTURE] = 1; jolts[MINDS] = 0.8;
      waves.push({ at: CULTURE, age: 0 }, { at: MINDS, age: 0 });
      for (var k = 0; k < 170; k += 1) { drop(k % 3, -0.85 * random() * random(), 0.44 + 0.2 * random(), [TEAL, AMBER, VIOLET][Math.floor(random() * 3)], true); }
    }

    var hovered = -1, pinned = -1, near = [1, 1, 1, 1, 1], resting = caption ? caption.textContent : "";
    function chosen() { return hovered >= 0 ? hovered : pinned; }
    function tell(line) { if (caption && caption.textContent !== line) { caption.textContent = line; } }
    function choose() {
      var index = chosen();
      buttons.forEach(function (button, k) { button.setAttribute("aria-pressed", k === pinned ? "true" : "false"); button.classList.toggle("lit", k === index); button.classList.toggle("soft", index >= 0 && k !== index); });
      tell(index < 0 ? resting : buttons[index].dataset.line);
      if (reducedMotion) { near = near.map(function (value, k) { return index < 0 || k === index ? 1 : 0.34; }); draw(); }
    }

    function advance(step) {
      time += step;
      scales.forEach(function (scale) { scale.step(step); });
      var index = chosen();
      near.forEach(function (value, k) { near[k] += ((index < 0 || k === index ? 1 : 0.34) - value) * (1 - Math.exp(-step * 8)); jolts[k] *= Math.exp(-step * 1.5); });
      surge *= Math.exp(-step * 0.75);
      climbers.forEach(function (one) { one.t = (one.t + one.pace * step) % 1; });
      idle -= step;
      if (idle < 0) { idle = 0.42; drop(Math.floor(random() * 3), 0, 0.2 + 0.05 * random(), VIOLET, false); }
      falling.forEach(function (one) {
        one.t += one.pace * step * (0.55 + 0.9 * Math.max(0, one.t));
        if (one.t < 1 || !one.strong) { return; }
        var to = one.curve.to;
        scales[to].energize(0.022);
        if (jolts[to] < 0.25) { waves.push({ at: to, age: 0 }); }
        jolts[to] = Math.min(1, jolts[to] + 0.09);
      });
      falling = falling.filter(function (one) { return one.t < 1; });
      waves.forEach(function (wave) { wave.age += step / 1.4; });
      waves = waves.filter(function (wave) { return wave.age < 1; });
    }

    function draw() {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalCompositeOperation = "source-over";
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(still, 0, 0);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.lineCap = "round"; context.lineJoin = "round";
      ink = 1;
      if (surge > 0.02) {
        curves.forEach(function (curve) {
          var line = new Path2D();
          curve.at.forEach(function (p) { line.lineTo(p[0], p[1]); });
          stroke(line, VIOLET, 0.22 * surge, size * 0.3); stroke(line, [255, 228, 190], 0.6 * surge, size * 0.05);
        });
      }
      climbers.forEach(function (one) {
        var p = along(links[one.link], one.t, one.side * size), seen = Math.sin(Math.PI * one.t);
        glow(p[0], p[1], size * one.size * 1.5, one.t < 0.5 ? HUES[one.link] : HUES[one.link + 1], seen);
      });
      falling.forEach(function (one) {
        if (one.t <= 0) { return; }
        var spread = one.side * size * (0.4 + Math.sin(Math.PI * one.t)), p = along(one.curve.at, one.t, spread), seen = Math.min(1, one.t * 10);
        if (one.strong) {
          var tail = along(one.curve.at, one.t - 0.035, spread), line = new Path2D();
          line.moveTo(tail[0], tail[1]); line.lineTo(p[0], p[1]); stroke(line, one.hue, 0.6 * seen, size * 0.026);
        }
        glow(p[0], p[1], size * one.size * (one.strong ? 1.15 : 1.5), one.hue, seen);
      });
      spots.forEach(function (spot, index) {
        var ring = rings[index], jolt = jolts[index], swell = 1 + 0.05 * (chosen() === index ? smooth((near[index] - 0.34) / 0.66) : 0) + 0.04 * jolt;
        ink = near[index];
        if (jolt > 0.02) { glow(spot[0], spot[1], size * 2.3, HUES[index], 0.6 * jolt); }
        context.setTransform(ratio * swell, 0, 0, ratio * swell, spot[0] * ratio, spot[1] * ratio);
        scales[index].draw(size * 0.96);
        var turn = time * 0.09 + index * 0.7;
        context.globalAlpha = ink;
        context.rotate(turn); context.drawImage(ring.image, -ring.half, -ring.half, 2 * ring.half, 2 * ring.half); context.rotate(-turn);
        context.globalAlpha = 1;
        /* A light runs around the loop, from variation through selection to memory and on. */
        var at = time * 0.8 + index * 1.3;
        glow(size * 1.2 * Math.cos(at), size * 1.2 * Math.sin(at), size * 0.2, PALE, 0.85);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
      });
      ink = 1;
      waves.forEach(function (wave) {
        var ring = new Path2D(), out = 1 - Math.pow(1 - wave.age, 3);
        dot(ring, spots[wave.at][0], spots[wave.at][1], size * (1.1 + 0.85 * out));
        stroke(ring, HUES[wave.at], 0.75 * (1 - wave.age), size * 0.04 * (1 - wave.age) + 0.5);
      });
    }

    function hit(event) {
      var box = canvas.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top, best = -1;
      spots.forEach(function (spot, index) { if (Math.pow(spot[0] - x, 2) + Math.pow(spot[1] - y, 2) < Math.pow(size * 1.36, 2)) { best = index; } });
      return best;
    }
    function hover(index) { if (index !== hovered) { hovered = index; canvas.style.cursor = index < 0 ? "" : "pointer"; choose(); } }
    function toggle(index) { pinned = index === pinned ? -1 : index; choose(); }
    canvas.addEventListener("pointermove", function (event) { if (event.pointerType === "mouse") { hover(hit(event)); } });
    canvas.addEventListener("pointerleave", function () { hover(-1); });
    canvas.addEventListener("click", function (event) { var index = hit(event); if (index >= 0) { toggle(index); } else if (pinned >= 0) { toggle(pinned); } });
    buttons.forEach(function (button, index) {
      button.addEventListener("click", function () { toggle(index); });
      button.addEventListener("pointerenter", function (event) { if (event.pointerType === "mouse") { hover(index); } });
      button.addEventListener("pointerleave", function () { hover(-1); });
    });
    if (trigger) {
      trigger.addEventListener("click", function () {
        pinned = -1; hovered = -1; choose();
        tell(trigger.dataset.line);
        reshape();
        /* Without motion the page shows the moment after the burst lands. */
        if (reducedMotion) { for (var k = 0; k < 110; k += 1) { advance(1 / 60); } draw(); }
      });
    }

    var running = false, visible = false, last = 0, ready = false;
    function tick(now) {
      var step = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      advance(step); draw();
      if (visible && !document.hidden) { requestAnimationFrame(tick); } else { running = false; }
    }
    function start() {
      if (!visible) { return; }
      /* The simulations run ahead unseen once, so the first frame already has rings, copies, and copies of copies. */
      if (!ready) { ready = true; for (var k = 0; k < 540; k += 1) { advance(1 / 60); } draw(); }
      if (reducedMotion || document.hidden || running) { return; }
      running = true; last = performance.now(); requestAnimationFrame(tick);
    }
    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { falling = []; layout(); draw(); }, 140);
    });
    document.addEventListener("visibilitychange", start);
    layout(); draw();
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; start(); }, { rootMargin: "80px 0px" }).observe(canvas);
    } else { visible = true; start(); }
  }

  /* Academic work: filter the list by kind, and keep it short until the reader asks for all of it. */
  function initAcademic(list) {
    var items = Array.prototype.slice.call(list.children);
    var filters = Array.prototype.slice.call(document.querySelectorAll(".filters button"));
    var more = document.getElementById("academic-more");
    var kind = "all", expanded = false, limit = 10;
    function apply() {
      var matched = 0, total = 0;
      items.forEach(function (item) {
        var match = kind === "all" || item.dataset.kind === kind;
        if (match) { total += 1; }
        var show = match && (expanded || matched < limit);
        if (show) { matched += 1; }
        item.hidden = !show;
      });
      more.hidden = expanded || total <= limit;
      more.textContent = "Show all " + total;
    }
    filters.forEach(function (button) {
      button.addEventListener("click", function () {
        kind = button.dataset.kind; expanded = false;
        filters.forEach(function (other) { other.setAttribute("aria-pressed", other === button ? "true" : "false"); });
        apply();
      });
    });
    more.addEventListener("click", function () { expanded = true; apply(); });
    apply();
  }

  /* Essay page: a field of unread points where a few light up one at a time. */
  function initUniverse(canvas) {
    var context = canvas.getContext("2d");
    var random = generator(41);
    var stars = [];
    for (var n = 0; n < 1500; n += 1) {
      stars.push({ x: random(), y: random(), r: 0.5 + random() * 0.9, a: 0.08 + random() * 0.22, lit: n % 37 === 0 ? 1 : 0, amber: random() < 0.3 });
    }
    var width = 0, height = 0;
    function paint() {
      var ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(-1, -1, width + 2, height + 2);
      stars.forEach(function (star) {
        var x = star.x * width, y = star.y * height;
        if (star.lit > 0) {
          var color = star.amber ? AMBER : TEAL;
          context.fillStyle = rgba(color, 0.12 * star.lit);
          context.beginPath(); context.arc(x, y, 7, 0, 6.2832); context.fill();
          context.fillStyle = rgba(color, 0.95 * star.lit);
          context.beginPath(); context.arc(x, y, star.r + 0.9, 0, 6.2832); context.fill();
        } else {
          context.fillStyle = "rgba(255,255,255," + star.a.toFixed(3) + ")";
          context.beginPath(); context.arc(x, y, star.r, 0, 6.2832); context.fill();
        }
      });
    }
    paint();
    window.addEventListener("resize", paint);
    if (reducedMotion) { return; }
    var budget = 90;
    setInterval(function () {
      if (document.hidden || budget <= 0) { return; }
      var star = stars[Math.floor(random() * stars.length)];
      if (star.lit === 0) { star.lit = 1; budget -= 1; paint(); }
    }, 420);
  }

  /* Essay page: how far the reader is through the article. */
  function initProgress(bar) {
    var article = document.querySelector("article.essay-body");
    if (!article) { return; }
    function update() {
      var box = article.getBoundingClientRect();
      var total = box.height - window.innerHeight * 0.6;
      var done = Math.min(1, Math.max(0, -box.top / total));
      bar.style.transform = "scaleX(" + done.toFixed(4) + ")";
    }
    window.addEventListener("scroll", update, { passive: true });
    update();
  }

  var cosmos = document.getElementById("cosmos");
  if (cosmos) { initProteome(cosmos); }
  var structure = document.getElementById("structure");
  if (structure) { initStructure(structure); }
  var clusters = document.getElementById("viz-clusters");
  if (clusters) { drawClusters(clusters); }
  var triangles = document.getElementById("viz-triangles");
  if (triangles) { drawTriangles(triangles); }
  initSequence(document.getElementById("viz-sequence"));
  var rule30 = document.getElementById("rule30");
  if (rule30) { drawRule30(rule30); }
  var interactome = document.getElementById("interactome");
  if (interactome) { initInteractome(interactome); }
  var live = document.getElementById("interactome-live");
  if (live) { initLiveMap(live); }
  var essayArt = document.getElementById("essay-canvas");
  if (essayArt) { initEssayArt(essayArt); }
  var hierarchy = document.getElementById("selection-hierarchy");
  if (hierarchy) { initHierarchy(hierarchy); }
  var academic = document.getElementById("academic-list");
  if (academic) { initAcademic(academic); }
  var universe = document.getElementById("universe");
  if (universe) { initUniverse(universe); }
  var progress = document.getElementById("progress");
  if (progress) { initProgress(progress); }

  /* Cards: a glow that follows the pointer. */
  document.querySelectorAll(".glow").forEach(function (card) {
    card.addEventListener("pointermove", function (event) {
      var box = card.getBoundingClientRect();
      card.style.setProperty("--mx", (event.clientX - box.left) + "px");
      card.style.setProperty("--my", (event.clientY - box.top) + "px");
    });
  });

  /* Navigation: a stronger border once scrolled, and the current section highlighted. */
  var nav = document.querySelector(".nav");
  function onScroll() { nav.classList.toggle("scrolled", window.scrollY > 8); }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  var links = Array.prototype.slice.call(document.querySelectorAll(".nav-links a[href^='#']"));
  var byId = {};
  links.forEach(function (link) { byId[link.getAttribute("href").slice(1)] = link; });
  if ("IntersectionObserver" in window) {
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) { return; }
        links.forEach(function (link) { link.classList.remove("active"); });
        var link = byId[entry.target.dataset.nav || entry.target.id];
        if (link) { link.classList.add("active"); }
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    document.querySelectorAll("main section[id]").forEach(function (section) { spy.observe(section); });

    var reveal = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { entry.target.classList.add("in"); reveal.unobserve(entry.target); }
      });
    }, { rootMargin: "0px 0px -8% 0px" });
    document.querySelectorAll(".reveal").forEach(function (element) { reveal.observe(element); });
  } else {
    document.querySelectorAll(".reveal").forEach(function (element) { element.classList.add("in"); });
  }
})();
