import { ART_CATALOG_ENTRIES } from './artCatalogMeta';

const SERIALIZED_CATALOG = JSON.stringify(
  ART_CATALOG_ENTRIES.map((e) => ({
    id: e.id,
    category: e.category,
    tags: e.tags,
    description: e.description,
    aspect: e.aspect,
    anchors: e.anchors,
    idle: e.idle,
    ...(e.poses ? { poses: e.poses } : {}),
  }))
);

/**
 * Self-contained ES2020 vector illustration engine (`api.art`) embedded into
 * SANDBOX_RUNTIME_API_SOURCE so browser Preview, MP4 Export, and Node headless smoke tests
 * execute the exact same deterministic illustration code.
 */
export const SANDBOX_ART_LIBRARY_SOURCE = String.raw`
  function createArtModule(helpers) {
    var clampFn = helpers.clamp;
    var lerpFn = helpers.lerp;
    var rgbaFn = helpers.rgba;
    var mixFn = helpers.mixColor;
    var rrFn = helpers.roundRect;
    var polyFn = helpers.drawPolygon;

    var CATALOG_LIST = ${SERIALIZED_CATALOG};
    var CATALOG_BY_ID = {};
    for (var ci = 0; ci < CATALOG_LIST.length; ci++) {
      var cItem = CATALOG_LIST[ci];
      CATALOG_BY_ID[cItem.id] = cItem;
    }

    var ALIAS_MAP = {
      computer: 'laptop', notebook: 'laptop', smartphone: 'phone', mobile: 'phone',
      ipad: 'tablet', server: 'server-rack', servers: 'server-rack', datacenter: 'server-rack',
      db: 'database', sql: 'database', storage: 'database', terminal: 'terminal-window',
      console: 'terminal-window', cli: 'terminal-window', shell: 'terminal-window',
      code: 'code-file', file: 'code-file', script: 'code-file', folder: 'folder-repository',
      repository: 'folder-repository', repo: 'folder-repository', git: 'git-branch',
      branch: 'git-branch', cpu: 'chip', processor: 'chip', microchip: 'chip',
      robot: 'robot-ai-core', ai: 'robot-ai-core', bot: 'robot-ai-core',
      cog: 'gear', settings: 'gear', verified: 'shield-check', padlock: 'lock',
      locked: 'lock', unlocked: 'unlock', openlock: 'unlock', apikey: 'key',
      token: 'coin-token', coin: 'coin-token', virus: 'bug', search: 'magnifier',
      lens: 'magnifier', warning: 'warning-triangle', alert: 'warning-triangle',
      hazard: 'warning-triangle', check: 'check-badge', success: 'check-badge',
      cross: 'cross-badge', error: 'cross-badge', fail: 'cross-badge',
      document: 'document-report', report: 'document-report', audit: 'document-report',
      network: 'network-nodes', nodes: 'network-nodes', mesh: 'network-nodes',
      wireless: 'wifi', signal: 'wifi', video: 'camera', gauge: 'gauge-meter',
      meter: 'gauge-meter', speedometer: 'gauge-meter', tag: 'price-tag', price: 'price-tag',
      chart: 'bar-chart', barchart: 'bar-chart', analytics: 'bar-chart',
      shoppingcart: 'cart', office: 'building', company: 'building',
      motorbike: 'motorcycle', bike: 'motorcycle', sedan: 'car', vehicle: 'car',
      lorry: 'truck', delivery: 'truck', gaspump: 'fuel-pump', petrolpump: 'fuel-pump',
      fuel: 'fuel-pump', jerrycan: 'fuel-can', gascan: 'fuel-can', bulb: 'lightbulb',
      idea: 'lightbulb', date: 'calendar', timer: 'clock', watch: 'clock',
      email: 'mail', envelope: 'mail', earth: 'globe', world: 'globe', manual: 'book',
      person: 'character', human: 'character', user: 'character', developer: 'character',
      team: 'people-group', group: 'people-group', crowd: 'people-group', users: 'people-group',
      dairycow: 'cow'
    };

    var defaultPalette = ['#0B1020', '#161E35', '#F5C451', '#60A5FA', '#F8FAFC', '#94A3B8'];
    var defaultLowEnd = false;
    var customSpecs = {};

    // Caches: parsed command lists & Path2D objects keyed by (id, sizeBucket)
    var parsedPathCache = {};
    var parsedPathKeys = [];
    var bucketPathCache = {};
    var bucketPathKeys = [];
    var MAX_CACHE = 320;

    function rememberCache(map, keyList, key, val) {
      if (!Object.prototype.hasOwnProperty.call(map, key)) {
        if (keyList.length >= MAX_CACHE) {
          var oldest = keyList.shift();
          if (oldest !== undefined) delete map[oldest];
        }
        keyList.push(key);
      }
      map[key] = val;
      return val;
    }

    function normalizeId(rawId) {
      if (typeof rawId !== 'string') return '';
      var trimmed = rawId.trim();
      if (!trimmed) return '';
      var lower = trimmed.toLowerCase();
      if (CATALOG_BY_ID[lower]) return lower;
      if (customSpecs[lower]) return lower;
      if (customSpecs[trimmed]) return trimmed;
      var kebab = lower.replace(/[_\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
      if (CATALOG_BY_ID[kebab]) return kebab;
      if (customSpecs[kebab]) return kebab;
      var compact = kebab.replace(/-/g, '');
      if (ALIAS_MAP[lower]) return ALIAS_MAP[lower];
      if (ALIAS_MAP[kebab]) return ALIAS_MAP[kebab];
      if (ALIAS_MAP[compact]) return ALIAS_MAP[compact];
      return lower;
    }

    function isSafeHex(val) {
      return typeof val === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(val.trim());
    }

    function isSafeColor(val) {
      if (typeof val !== 'string') return false;
      var s = val.trim();
      if (isSafeHex(s)) return true;
      return /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*[01]?(?:\.\d+)?)?\s*\)$/.test(s);
    }

    // Strict SVG path validator & command compiler (works with Path2D OR canvas ctx fallback)
    var PATH_ALLOWED_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]{1,1800}$/;
    var PATH_TOKEN_RE = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;

    function parseSvgPath(d) {
      if (typeof d !== 'string') return null;
      var clean = d.trim();
      if (!clean || clean.length > 1800 || !PATH_ALLOWED_RE.test(clean)) return null;
      if (Object.prototype.hasOwnProperty.call(parsedPathCache, clean)) {
        return parsedPathCache[clean];
      }

      var tokens = [];
      var m;
      PATH_TOKEN_RE.lastIndex = 0;
      while ((m = PATH_TOKEN_RE.exec(clean)) !== null) {
        if (m[1]) tokens.push({ type: 'cmd', val: m[1] });
        else {
          var num = Number(m[2]);
          if (!Number.isFinite(num)) return null;
          tokens.push({ type: 'num', val: num });
        }
      }
      if (tokens.length === 0) return null;

      var ops = [];
      var i = 0;
      var cx = 0;
      var cy = 0;
      var sx = 0;
      var sy = 0;
      var lastC2x = 0;
      var lastC2y = 0;
      var lastQx = 0;
      var lastQy = 0;
      var prevCmd = '';
      var cmd = '';

      function nextNum() {
        if (i < tokens.length && tokens[i].type === 'num') {
          return tokens[i++].val;
        }
        return null;
      }

      while (i < tokens.length) {
        if (tokens[i].type === 'cmd') {
          cmd = tokens[i++].val;
        } else if (!cmd) {
          return null;
        } else if (cmd === 'M') cmd = 'L';
        else if (cmd === 'm') cmd = 'l';

        if (cmd === 'Z' || cmd === 'z') {
          ops.push(['Z']);
          cx = sx;
          cy = sy;
          prevCmd = cmd;
          cmd = '';
          continue;
        }

        if (cmd === 'M' || cmd === 'm') {
          var mx = nextNum();
          var my = nextNum();
          if (mx === null || my === null) return null;
          if (cmd === 'm') { mx += cx; my += cy; }
          cx = mx; cy = my; sx = mx; sy = my;
          ops.push(['M', cx, cy]);
          prevCmd = cmd;
          cmd = cmd === 'm' ? 'l' : 'L';
          continue;
        }

        if (cmd === 'L' || cmd === 'l') {
          var lx = nextNum();
          var ly = nextNum();
          if (lx === null || ly === null) return null;
          if (cmd === 'l') { lx += cx; ly += cy; }
          cx = lx; cy = ly;
          ops.push(['L', cx, cy]);
          prevCmd = cmd;
          continue;
        }

        if (cmd === 'H' || cmd === 'h') {
          var hx = nextNum();
          if (hx === null) return null;
          cx = cmd === 'h' ? cx + hx : hx;
          ops.push(['L', cx, cy]);
          prevCmd = cmd;
          continue;
        }

        if (cmd === 'V' || cmd === 'v') {
          var vy = nextNum();
          if (vy === null) return null;
          cy = cmd === 'v' ? cy + vy : vy;
          ops.push(['L', cx, cy]);
          prevCmd = cmd;
          continue;
        }

        if (cmd === 'C' || cmd === 'c') {
          var c1x = nextNum(), c1y = nextNum(), c2x = nextNum(), c2y = nextNum(), x = nextNum(), y = nextNum();
          if (x === null || y === null || c1x === null || c1y === null || c2x === null || c2y === null) return null;
          if (cmd === 'c') {
            c1x += cx; c1y += cy; c2x += cx; c2y += cy; x += cx; y += cy;
          }
          ops.push(['C', c1x, c1y, c2x, c2y, x, y]);
          lastC2x = c2x; lastC2y = c2y; cx = x; cy = y;
          prevCmd = cmd;
          continue;
        }

        if (cmd === 'S' || cmd === 's') {
          var sc2x = nextNum(), sc2y = nextNum(), sx2 = nextNum(), sy2 = nextNum();
          if (sx2 === null || sy2 === null || sc2x === null || sc2y === null) return null;
          var sc1x = (prevCmd === 'C' || prevCmd === 'c' || prevCmd === 'S' || prevCmd === 's') ? (2 * cx - lastC2x) : cx;
          var sc1y = (prevCmd === 'C' || prevCmd === 'c' || prevCmd === 'S' || prevCmd === 's') ? (2 * cy - lastC2y) : cy;
          if (cmd === 's') { sc2x += cx; sc2y += cy; sx2 += cx; sy2 += cy; }
          ops.push(['C', sc1x, sc1y, sc2x, sc2y, sx2, sy2]);
          lastC2x = sc2x; lastC2y = sc2y; cx = sx2; cy = sy2;
          prevCmd = cmd;
          continue;
        }

        if (cmd === 'Q' || cmd === 'q') {
          var qcx = nextNum(), qcy = nextNum(), qx = nextNum(), qy = nextNum();
          if (qx === null || qy === null || qcx === null || qcy === null) return null;
          if (cmd === 'q') { qcx += cx; qcy += cy; qx += cx; qy += cy; }
          ops.push(['Q', qcx, qcy, qx, qy]);
          lastQx = qcx; lastQy = qcy; cx = qx; cy = qy;
          prevCmd = cmd;
          continue;
        }

        if (cmd === 'T' || cmd === 't') {
          var tx = nextNum(), ty = nextNum();
          if (tx === null || ty === null) return null;
          var tcx = (prevCmd === 'Q' || prevCmd === 'q' || prevCmd === 'T' || prevCmd === 't') ? (2 * cx - lastQx) : cx;
          var tcy = (prevCmd === 'Q' || prevCmd === 'q' || prevCmd === 'T' || prevCmd === 't') ? (2 * cy - lastQy) : cy;
          if (cmd === 't') { tx += cx; ty += cy; }
          ops.push(['Q', tcx, tcy, tx, ty]);
          lastQx = tcx; lastQy = tcy; cx = tx; cy = ty;
          prevCmd = cmd;
          continue;
        }

        if (cmd === 'A' || cmd === 'a') {
          var rx = nextNum(), ry = nextNum(), rot = nextNum(), laf = nextNum(), sf = nextNum(), ax = nextNum(), ay = nextNum();
          if (ax === null || ay === null || rx === null || ry === null || rot === null || laf === null || sf === null) return null;
          if (cmd === 'a') { ax += cx; ay += cy; }
          // Linearize fallback arc midpoint smoothly for uniform cross-runtime support
          var midX = (cx + ax) * 0.5;
          var midY = (cy + ay) * 0.5;
          var dx = ax - cx, dy = ay - cy;
          var dLen = Math.sqrt(dx * dx + dy * dy) || 1;
          var bulge = clampFn(Math.max(Math.abs(rx), Math.abs(ry)) * 0.55, 0, dLen * 0.9) * (sf ? 1 : -1);
          var nx = -dy / dLen, ny = dx / dLen;
          ops.push(['Q', midX + nx * bulge, midY + ny * bulge, ax, ay]);
          cx = ax; cy = ay;
          prevCmd = cmd;
          continue;
        }

        return null;
      }

      return rememberCache(parsedPathCache, parsedPathKeys, clean, ops);
    }

    function replayOpsToTarget(target, ops, scale) {
      var s = typeof scale === 'number' && scale !== 1 ? scale : 1;
      for (var k = 0; k < ops.length; k++) {
        var op = ops[k];
        var t = op[0];
        if (t === 'M') target.moveTo(op[1] * s, op[2] * s);
        else if (t === 'L') target.lineTo(op[1] * s, op[2] * s);
        else if (t === 'C') target.bezierCurveTo(op[1] * s, op[2] * s, op[3] * s, op[4] * s, op[5] * s, op[6] * s);
        else if (t === 'Q') target.quadraticCurveTo(op[1] * s, op[2] * s, op[3] * s, op[4] * s);
        else if (t === 'Z') target.closePath();
      }
    }

    function getCachedPathEntry(cacheId, sizeBucket, d) {
      var key = cacheId + ':' + sizeBucket;
      if (Object.prototype.hasOwnProperty.call(bucketPathCache, key)) {
        return bucketPathCache[key];
      }
      var ops = parseSvgPath(d);
      if (!ops) return null;
      var entry = { ops: ops, path2d: null };
      if (typeof Path2D === 'function') {
        try {
          var p = new Path2D();
          replayOpsToTarget(p, ops, 1);
          entry.path2d = p;
        } catch (_e) {
          entry.path2d = null;
        }
      }
      return rememberCache(bucketPathCache, bucketPathKeys, key, entry);
    }

    function drawSvgPath(ctx, cacheId, sizeBucket, d, fillStyle, strokeStyle, lineWidth, alpha) {
      var entry = getCachedPathEntry(cacheId, sizeBucket, d);
      if (!entry) return false;
      ctx.save();
      if (typeof alpha === 'number') ctx.globalAlpha *= clampFn(alpha, 0, 1);
      if (entry.path2d) {
        if (fillStyle) {
          ctx.fillStyle = fillStyle;
          ctx.fill(entry.path2d);
        }
        if (strokeStyle && lineWidth > 0) {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke(entry.path2d);
        }
      } else {
        ctx.beginPath();
        replayOpsToTarget(ctx, entry.ops, 1);
        if (fillStyle) {
          ctx.fillStyle = fillStyle;
          ctx.fill();
        }
        if (strokeStyle && lineWidth > 0) {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke();
        }
      }
      ctx.restore();
      return true;
    }

    // Palette & gradient helpers
    function makeToneFill(ctx, c1, c2, x1, y1, x2, y2, lowDetail) {
      if (lowDetail) return c1;
      try {
        var g = ctx.createLinearGradient(x1, y1, x2, y2);
        g.addColorStop(0, c1);
        g.addColorStop(1, c2);
        return g;
      } catch (_e) {
        return c1;
      }
    }

    function resolveTheme(colors) {
      var opts = colors && typeof colors === 'object' ? colors : {};
      var bg = isSafeColor(defaultPalette[0]) ? defaultPalette[0] : '#0B1020';
      var bgAlt = isSafeColor(defaultPalette[1]) ? defaultPalette[1] : '#161E35';
      var palAcc = isSafeColor(defaultPalette[2]) ? defaultPalette[2] : '#F5C451';
      var palAcc2 = isSafeColor(defaultPalette[3]) ? defaultPalette[3] : '#60A5FA';
      var palText = isSafeColor(defaultPalette[4]) ? defaultPalette[4] : '#F8FAFC';
      var palMuted = isSafeColor(defaultPalette[5]) ? defaultPalette[5] : '#94A3B8';

      var primary = isSafeColor(opts.primary) ? opts.primary : (isSafeColor(opts.accent) ? opts.accent : palAcc);
      var secondary = isSafeColor(opts.secondary) ? opts.secondary : (isSafeColor(opts.accent2) ? opts.accent2 : palAcc2);
      var surface = isSafeColor(opts.surface) ? opts.surface : mixFn(bgAlt, '#FFFFFF', 0.14);
      var text = isSafeColor(opts.text) ? opts.text : palText;
      var outline = isSafeColor(opts.outline) ? opts.outline : (isSafeColor(opts.stroke) ? opts.stroke : mixFn(text, bg, 0.28));

      return {
        bg: bg,
        surface: surface,
        surfaceHi: mixFn(surface, '#FFFFFF', 0.2),
        surfaceLo: mixFn(surface, '#000000', 0.34),
        primary: primary,
        primaryHi: mixFn(primary, '#FFFFFF', 0.26),
        primaryLo: mixFn(primary, '#000000', 0.28),
        secondary: secondary,
        secondaryHi: mixFn(secondary, '#FFFFFF', 0.26),
        secondaryLo: mixFn(secondary, '#000000', 0.28),
        text: text,
        muted: palMuted,
        outline: outline,
        danger: isSafeColor(opts.danger) ? opts.danger : '#EF4444',
        success: isSafeColor(opts.success) ? opts.success : '#22C55E',
        warn: isSafeColor(opts.warn) ? opts.warn : '#F59E0B',
        skin: isSafeColor(opts.skin) ? opts.skin : '#F3C19D',
        hair: isSafeColor(opts.hair) ? opts.hair : '#1E293B',
        shirt: isSafeColor(opts.shirt) ? opts.shirt : primary,
        pants: isSafeColor(opts.pants) ? opts.pants : mixFn(bgAlt, secondary, 0.35),
        highlight: 'rgba(255,255,255,0.28)'
      };
    }

    function drawShadowEllipse(ctx, cx, cy, rx, ry, alpha) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,' + clampFn(alpha || 0.28, 0.05, 0.6) + ')';
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(2, rx), Math.max(1.5, ry), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Compose building-block helpers (exported as api.art.compose)
    function composeCapsule(ctx, x1, y1, x2, y2, r, fill, stroke, lw) {
      var rad = Math.max(1, r || 4);
      var dx = x2 - x1;
      var dy = y2 - y1;
      var angle = Math.atan2(dy, dx);
      var len = Math.sqrt(dx * dx + dy * dy);
      ctx.save();
      ctx.translate(x1, y1);
      ctx.rotate(angle);
      rrFn(ctx, -rad, -rad, len + rad * 2, rad * 2, rad);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke && (lw === undefined || lw > 0)) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw !== undefined ? lw : 2;
        ctx.stroke();
      }
      ctx.restore();
    }

    function composeWheel(ctx, cx, cy, r, angleRad, rimColor, tireColor, hubColor, strokeColor) {
      var rad = Math.max(3, r || 12);
      var ang = angleRad || 0;
      ctx.save();
      // Tire
      ctx.fillStyle = tireColor || '#1E293B';
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      if (strokeColor) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(1, rad * 0.12);
        ctx.stroke();
      }
      // Rim
      ctx.fillStyle = rimColor || '#94A3B8';
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.64, 0, Math.PI * 2);
      ctx.fill();
      // Inner brake / hub cavity
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.48, 0, Math.PI * 2);
      ctx.fill();
      // Rotating spokes
      ctx.strokeStyle = rimColor || '#CBD5E1';
      ctx.lineWidth = Math.max(1, rad * 0.11);
      ctx.lineCap = 'round';
      for (var i = 0; i < 5; i++) {
        var a = ang + (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * rad * 0.15, cy + Math.sin(a) * rad * 0.15);
        ctx.lineTo(cx + Math.cos(a) * rad * 0.56, cy + Math.sin(a) * rad * 0.56);
        ctx.stroke();
      }
      // Center hub
      ctx.fillStyle = hubColor || '#F5C451';
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function composeGear(ctx, cx, cy, r, teeth, angleRad, fill, stroke, holeFill) {
      var rad = Math.max(4, r || 20);
      var count = Math.max(6, Math.min(16, Math.round(teeth || 8)));
      var ang = angleRad || 0;
      var rOuter = rad;
      var rRoot = rad * 0.78;
      ctx.save();
      ctx.beginPath();
      for (var i = 0; i < count; i++) {
        var step = (Math.PI * 2) / count;
        var a0 = ang + i * step;
        var a1 = a0 + step * 0.2;
        var a2 = a0 + step * 0.45;
        var a3 = a0 + step * 0.65;
        var p0x = cx + Math.cos(a0) * rRoot, p0y = cy + Math.sin(a0) * rRoot;
        var p1x = cx + Math.cos(a1) * rOuter, p1y = cy + Math.sin(a1) * rOuter;
        var p2x = cx + Math.cos(a2) * rOuter, p2y = cy + Math.sin(a2) * rOuter;
        var p3x = cx + Math.cos(a3) * rRoot, p3y = cy + Math.sin(a3) * rRoot;
        if (i === 0) ctx.moveTo(p0x, p0y);
        else ctx.lineTo(p0x, p0y);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.lineTo(p3x, p3y);
      }
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1.2, rad * 0.08); ctx.stroke(); }
      ctx.fillStyle = holeFill || '#0B1020';
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.34, 0, Math.PI * 2);
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(1, rad * 0.06);
        ctx.stroke();
      }
      ctx.restore();
    }

    function composeCloud(ctx, cx, cy, w, h, fill, stroke, lw) {
      var hw = Math.max(10, (w || 60) * 0.5);
      var hh = Math.max(6, (h || 36) * 0.5);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - hw * 0.68, cy + hh * 0.55);
      ctx.arc(cx - hw * 0.52, cy + hh * 0.14, hw * 0.32, Math.PI * 0.5, Math.PI * 1.45);
      ctx.arc(cx - hw * 0.1, cy - hh * 0.25, hw * 0.38, Math.PI * 1.05, Math.PI * 1.9);
      ctx.arc(cx + hw * 0.42, cy - hh * 0.02, hw * 0.3, Math.PI * 1.35, Math.PI * 0.45);
      ctx.lineTo(cx - hw * 0.68, cy + hh * 0.55);
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw !== undefined ? lw : 2;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
      ctx.restore();
    }

    function composeBubble(ctx, x, y, w, h, r, tailX, tailY, fill, stroke, lw) {
      var rad = clampFn(r || 10, 2, Math.min(w, h) * 0.45);
      ctx.save();
      rrFn(ctx, x, y, w, h, rad);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw !== undefined ? lw : 2; ctx.stroke(); }
      if (typeof tailX === 'number' && typeof tailY === 'number') {
        var bx = clampFn(tailX, x + rad + 6, x + w - rad - 6);
        var by = tailY >= y + h * 0.5 ? y + h - 1 : y + 1;
        ctx.beginPath();
        ctx.moveTo(bx - 6, by);
        ctx.lineTo(tailX, tailY);
        ctx.lineTo(bx + 6, by);
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw !== undefined ? lw : 2; ctx.stroke(); }
      }
      ctx.restore();
    }

    function composePanel(ctx, x, y, w, h, r, opts) {
      var o = opts || {};
      ctx.save();
      rrFn(ctx, x, y, w, h, r || 8);
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); }
      if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.lineWidth || 2; ctx.stroke(); }
      if (o.headerH && o.headerFill) {
        ctx.save();
        rrFn(ctx, x, y, w, h, r || 8);
        ctx.clip();
        ctx.fillStyle = o.headerFill;
        ctx.fillRect(x, y, w, o.headerH);
        ctx.restore();
      }
      ctx.restore();
    }

    function composeArrowCurve(ctx, x1, y1, cpx, cpy, x2, y2, headSize, color, lw) {
      var hs = typeof headSize === 'number' && Number.isFinite(headSize) ? Math.max(4, headSize) : 8;
      var col = typeof color === 'string' && isSafeColor(color) ? color : (typeof headSize === 'string' && isSafeColor(headSize) ? headSize : '#F5C451');
      var strokeW = typeof lw === 'number' && Number.isFinite(lw) ? lw : 2.5;
      var ang = Math.atan2(y2 - cpy, x2 - cpx);
      ctx.save();
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = strokeW;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(cpx, cpy, x2, y2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - hs * Math.cos(ang - 0.5), y2 - hs * Math.sin(ang - 0.5));
      ctx.lineTo(x2 - hs * Math.cos(ang + 0.5), y2 - hs * Math.sin(ang + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    function composePath(ctx, d, opts, legacyStroke, legacyLw) {
      var o = opts && typeof opts === 'object'
        ? opts
        : (typeof opts === 'string' ? { fill: opts, stroke: legacyStroke, lineWidth: legacyLw } : {});
      var ops = parseSvgPath(d);
      if (!ops) return false;
      ctx.save();
      if (typeof o.alpha === 'number') ctx.globalAlpha *= clampFn(o.alpha, 0, 1);
      if (typeof o.x === 'number' || typeof o.y === 'number') {
        ctx.translate(o.x || 0, o.y || 0);
      }
      if (typeof o.scale === 'number' && o.scale > 0) {
        ctx.scale(o.scale, o.scale);
      }
      var drawn = drawSvgPath(
        ctx,
        'compose_' + d.length,
        Math.round((o.scale || 1) * 100),
        d,
        isSafeColor(o.fill) ? o.fill : null,
        isSafeColor(o.stroke) ? o.stroke : null,
        typeof o.lineWidth === 'number' ? o.lineWidth : 2,
        1
      );
      ctx.restore();
      return drawn;
    }

    // Shared mini helpers inside 0..100 sprite space
    function drawBadgeDot(ctx, cx, cy, r, fill, stroke, lw) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw || 1.6;
        ctx.stroke();
      }
    }

    function drawCheckStroke(ctx, cx, cy, s, color, lw) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw || 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.42, cy + s * 0.04);
      ctx.lineTo(cx - s * 0.1, cy + s * 0.36);
      ctx.lineTo(cx + s * 0.45, cy - s * 0.34);
      ctx.stroke();
      ctx.restore();
    }

    // =========================================================================
    // 57 RECOGNIZABLE VECTOR SPRITES (0..100 coordinates, uniform scale)
    // Returns anchor map in 0..100 coordinates.
    // =========================================================================
    var SPRITES = {};

    SPRITES['laptop'] = function(ctx, pal, t, pose, low, lw, sb) {
      var scan = (t * 0.55) % 1;
      var isAlert = pose === 'alert';
      // Screen Lid
      composePanel(ctx, 14, 14, 72, 48, 5, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 14, 14, 86, 62, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Inner Display
      rrFn(ctx, 19, 19, 62, 38, 3);
      ctx.fillStyle = isAlert ? mixFn(pal.bg, pal.danger, 0.28) : mixFn(pal.bg, pal.secondary, 0.2);
      ctx.fill();
      // Code/UI lines
      var lineColors = [pal.primary, pal.secondary, pal.text, pal.muted];
      for (var i = 0; i < 4; i++) {
        var yPos = 25 + i * 7;
        var wBar = 24 + ((i * 13) % 24);
        ctx.fillStyle = rgbaFn(lineColors[i], 0.85);
        rrFn(ctx, 24, yPos, wBar, 3.5, 1.8);
        ctx.fill();
      }
      if (!low) {
        var sy = 21 + scan * 32;
        ctx.fillStyle = rgbaFn(isAlert ? pal.danger : pal.primary, 0.22);
        ctx.fillRect(19, sy, 62, 4);
      }
      // Base / Keyboard deck
      ctx.fillStyle = makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 6, 63, 94, 78, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(12, 63); ctx.lineTo(88, 63); ctx.lineTo(95, 76);
      ctx.quadraticCurveTo(95, 80, 90, 80); ctx.lineTo(10, 80);
      ctx.quadraticCurveTo(5, 80, 5, 76); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Trackpad notch & LED
      rrFn(ctx, 41, 70, 18, 5, 2);
      ctx.fillStyle = rgbaFn(pal.outline, 0.35);
      ctx.fill();
      drawBadgeDot(ctx, 77, 73, 2, isAlert ? pal.danger : pal.success);
      return {
        screenCenter: [50, 38], topEdge: [50, 14], keyboard: [50, 70], leftPort: [10, 72], rightPort: [90, 72]
      };
    };

    SPRITES['phone'] = function(ctx, pal, t, pose, low, lw) {
      var pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
      var isAlert = pose === 'alert';
      composePanel(ctx, 24, 6, 52, 88, 8, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 24, 6, 76, 94, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Screen
      rrFn(ctx, 28, 13, 44, 72, 4);
      ctx.fillStyle = mixFn(pal.bg, pal.secondary, 0.14);
      ctx.fill();
      // Notch
      rrFn(ctx, 42, 9, 16, 3, 1.5);
      ctx.fillStyle = pal.outline;
      ctx.fill();
      // App hero card inside phone
      rrFn(ctx, 32, 20, 36, 20, 4);
      ctx.fillStyle = isAlert ? rgbaFn(pal.danger, 0.78) : rgbaFn(pal.primary, 0.85);
      ctx.fill();
      // Notification shimmer rows
      for (var r = 0; r < 3; r++) {
        rrFn(ctx, 32, 46 + r * 11, 36, 7, 2.5);
        ctx.fillStyle = rgbaFn(pal.surfaceHi, 0.7 + 0.25 * Math.sin(t * 3 + r));
        ctx.fill();
      }
      drawBadgeDot(ctx, 64, 18, 3.2 + pulse * 0.8, isAlert ? pal.danger : pal.secondary);
      return {
        screenCenter: [50, 48], topBezel: [50, 9], bottomBar: [50, 90], leftEdge: [24, 50], rightEdge: [76, 50]
      };
    };

    SPRITES['tablet'] = function(ctx, pal, t, _pose, low, lw) {
      var bob = Math.sin(t * 2.4) * 1.5;
      composePanel(ctx, 10, 13, 80, 72, 7, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 10, 13, 90, 85, low),
        stroke: pal.outline, lineWidth: lw
      });
      rrFn(ctx, 16, 19, 68, 60, 3.5);
      ctx.fillStyle = mixFn(pal.bg, pal.secondary, 0.16);
      ctx.fill();
      // 3-bar mini chart inside tablet
      for (var i = 0; i < 3; i++) {
        var bh = 16 + i * 7 + Math.sin(t * 3 + i) * 3;
        ctx.fillStyle = i === 2 ? pal.primary : pal.secondary;
        rrFn(ctx, 22 + i * 11, 72 - bh, 7, bh, 2);
        ctx.fill();
      }
      // Stat ring
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(68, 44, 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 1.45);
      ctx.stroke();
      // Stylus
      composeCapsule(ctx, 78, 56 + bob, 92, 28 + bob, 2.2, pal.primary, pal.outline, 1.4);
      return { screenCenter: [50, 49], topEdge: [50, 13], stylusTip: [78, 56 + bob], bottomEdge: [50, 85] };
    };

    SPRITES['server-rack'] = function(ctx, pal, t, pose, low, lw) {
      var isAlert = pose === 'alert';
      composePanel(ctx, 18, 8, 64, 84, 5, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 18, 8, 82, 92, low),
        stroke: pal.outline, lineWidth: lw
      });
      for (var b = 0; b < 3; b++) {
        var by = 14 + b * 25;
        rrFn(ctx, 23, by, 54, 19, 3);
        ctx.fillStyle = mixFn(pal.bg, pal.surfaceLo, 0.45);
        ctx.fill();
        ctx.strokeStyle = rgbaFn(pal.outline, 0.55);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        // Drive vents
        for (var v = 0; v < 4; v++) {
          ctx.fillStyle = rgbaFn(pal.muted, 0.55);
          ctx.fillRect(27 + v * 6, by + 5, 3, 9);
        }
        // Activity LED
        var blink = 0.45 + 0.55 * Math.sin(t * 4.5 - b * 1.4);
        var ledColor = isAlert && b === 1 ? pal.danger : (b === 0 ? pal.success : pal.secondary);
        drawBadgeDot(ctx, 69, by + 9.5, 2.8, rgbaFn(ledColor, blink));
      }
      return { topBay: [50, 23], midBay: [50, 48], bottomBay: [50, 73], ledColumn: [69, 48], topCap: [50, 8] };
    };

    SPRITES['database'] = function(ctx, pal, t, _pose, low, lw) {
      var sweep = Math.floor((t * 1.8) % 3);
      var grad = makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 18, 12, 82, 88, low);
      // Cylinder body
      ctx.fillStyle = grad;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(18, 22); ctx.lineTo(18, 78);
      ctx.ellipse(50, 78, 32, 11, 0, Math.PI, 0, true);
      ctx.lineTo(82, 22);
      ctx.ellipse(50, 22, 32, 11, 0, 0, Math.PI, true);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Top cap highlight
      ctx.fillStyle = makeToneFill(ctx, pal.secondaryHi, pal.secondary, 18, 11, 82, 33, low);
      ctx.beginPath();
      ctx.ellipse(50, 22, 32, 11, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      // Tier dividers & status dots
      for (var k = 0; k < 2; k++) {
        var ty = 41 + k * 19;
        ctx.beginPath();
        ctx.ellipse(50, ty, 32, 10, 0, 0, Math.PI);
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = lw * 0.85;
        ctx.stroke();
        drawBadgeDot(ctx, 72, ty - 7, 2.6, sweep === k ? pal.primary : pal.secondary);
      }
      drawBadgeDot(ctx, 72, 72, 2.6, sweep === 2 ? pal.primary : pal.success);
      return { topCap: [50, 22], midTier: [50, 50], bottomTier: [50, 76], statusDot: [72, 34] };
    };

    SPRITES['cloud'] = function(ctx, pal, t, _pose, low, lw) {
      var dy = Math.sin(t * 2.2) * 2.2;
      composeCloud(
        ctx, 50, 50 + dy, 84, 52,
        makeToneFill(ctx, pal.surfaceHi, pal.secondaryLo, 12, 24, 88, 76, low),
        pal.outline, lw
      );
      // Inner sync chevron
      ctx.save();
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(43, 55 + dy); ctx.lineTo(50, 46 + dy); ctx.lineTo(57, 55 + dy);
      ctx.moveTo(50, 47 + dy); ctx.lineTo(50, 64 + dy);
      ctx.stroke();
      ctx.restore();
      return { center: [50, 50 + dy], topPeak: [48, 25 + dy], bottomBase: [50, 74 + dy], leftLobe: [16, 52 + dy], rightLobe: [82, 52 + dy] };
    };

    SPRITES['terminal-window'] = function(ctx, pal, t, pose, low, lw) {
      var isWarn = pose === 'warn';
      var blink = Math.sin(t * 5.2) > 0;
      composePanel(ctx, 8, 16, 84, 68, 6, {
        fill: makeToneFill(ctx, mixFn(pal.bg, '#000000', 0.2), pal.surfaceLo, 8, 16, 92, 84, low),
        stroke: pal.outline, lineWidth: lw,
        headerH: 13, headerFill: pal.surface
      });
      drawBadgeDot(ctx, 16, 22.5, 2.1, pal.danger);
      drawBadgeDot(ctx, 23, 22.5, 2.1, pal.warn);
      drawBadgeDot(ctx, 30, 22.5, 2.1, pal.success);
      // Prompt chevron >_
      ctx.strokeStyle = isWarn ? pal.danger : pal.primary;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(18, 39); ctx.lineTo(26, 44); ctx.lineTo(18, 49);
      ctx.stroke();
      // Typed lines
      var typeW = 14 + ((t * 28) % 30);
      ctx.fillStyle = pal.text;
      rrFn(ctx, 31, 42, typeW, 4, 2);
      ctx.fill();
      if (blink) {
        ctx.fillStyle = pal.primary;
        ctx.fillRect(33 + typeW, 40, 4, 8);
      }
      ctx.fillStyle = rgbaFn(isWarn ? pal.danger : pal.secondary, 0.85);
      rrFn(ctx, 18, 56, 44, 4, 2); ctx.fill();
      ctx.fillStyle = rgbaFn(pal.muted, 0.75);
      rrFn(ctx, 18, 65, 32, 4, 2); ctx.fill();
      return { titleBar: [50, 22], prompt: [22, 44], cursor: [35 + typeW, 44], outputArea: [45, 62], topRight: [88, 22] };
    };

    SPRITES['code-file'] = function(ctx, pal, t, _pose, low, lw) {
      var scan = (t * 0.45) % 1;
      ctx.fillStyle = makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 18, 8, 82, 92, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(20, 8); ctx.lineTo(64, 8); ctx.lineTo(82, 26);
      ctx.lineTo(82, 92); ctx.lineTo(20, 92); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Folded corner
      ctx.fillStyle = pal.primary;
      ctx.beginPath();
      ctx.moveTo(64, 8); ctx.lineTo(64, 26); ctx.lineTo(82, 26); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // < / > emblem
      ctx.strokeStyle = pal.secondary;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(39, 36); ctx.lineTo(31, 43); ctx.lineTo(39, 50);
      ctx.moveTo(61, 36); ctx.lineTo(69, 43); ctx.lineTo(61, 50);
      ctx.moveTo(53, 34); ctx.lineTo(47, 52);
      ctx.stroke();
      // Code lines
      for (var i = 0; i < 3; i++) {
        ctx.fillStyle = rgbaFn(i === 1 ? pal.primary : pal.muted, 0.75);
        rrFn(ctx, 29, 60 + i * 8, 42 - i * 6, 4, 2);
        ctx.fill();
      }
      if (!low) {
        ctx.fillStyle = rgbaFn(pal.primary, 0.2);
        ctx.fillRect(21, 18 + scan * 66, 60, 4);
      }
      return { badge: [50, 43], foldCorner: [72, 18], center: [50, 52], bottomEdge: [50, 92] };
    };

    SPRITES['folder-repository'] = function(ctx, pal, t, _pose, low, lw) {
      var peek = Math.sin(t * 2.5) * 1.8;
      // Back tab
      ctx.fillStyle = pal.surfaceLo;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      rrFn(ctx, 10, 18, 36, 18, 4); ctx.fill(); ctx.stroke();
      // Peeking code sheet inside
      rrFn(ctx, 20, 22 + peek, 60, 26, 3);
      ctx.fillStyle = pal.secondary;
      ctx.fill(); ctx.stroke();
      // Front plate
      composePanel(ctx, 10, 30, 80, 54, 6, {
        fill: makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 10, 30, 90, 84, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Repo fork dots
      drawBadgeDot(ctx, 36, 52, 3.8, pal.text);
      drawBadgeDot(ctx, 64, 48, 3.8, pal.text);
      drawBadgeDot(ctx, 64, 66, 3.8, pal.text);
      ctx.strokeStyle = pal.text;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(40, 52); ctx.lineTo(60, 48);
      ctx.moveTo(40, 54); ctx.quadraticCurveTo(50, 66, 60, 66);
      ctx.stroke();
      return { tab: [28, 22], frontPlate: [50, 58], center: [50, 54], topRight: [82, 30] };
    };

    SPRITES['git-branch'] = function(ctx, pal, t, _pose, low, lw) {
      var prog = (t * 0.6) % 1;
      // Glow base card subtle disk
      if (!low) drawShadowEllipse(ctx, 50, 88, 28, 4, 0.22);
      ctx.strokeStyle = pal.secondary;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(32, 82); ctx.lineTo(32, 18);
      ctx.moveTo(32, 66); ctx.bezierCurveTo(32, 50, 68, 52, 68, 32);
      ctx.stroke();
      // Traveling commit dot
      var py = lerpFn(66, 32, prog);
      var px = lerpFn(32, 68, prog);
      drawBadgeDot(ctx, px, py, 3.5, pal.primary);
      // Commit nodes
      drawBadgeDot(ctx, 32, 80, 8, pal.primary, pal.outline, lw);
      drawBadgeDot(ctx, 32, 20, 8, pal.secondary, pal.outline, lw);
      drawBadgeDot(ctx, 68, 32, 8, pal.primaryHi, pal.outline, lw);
      drawBadgeDot(ctx, 32, 50, 6.5, pal.surfaceHi, pal.outline, lw);
      return { rootNode: [32, 80], branchNode: [68, 32], mergeNode: [32, 50], headNode: [32, 20] };
    };

    SPRITES['chip'] = function(ctx, pal, t, _pose, low, lw) {
      var pulse = 0.5 + 0.5 * Math.sin(t * 3.8);
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (var p = 0; p < 4; p++) {
        var o = 32 + p * 12;
        ctx.beginPath();
        ctx.moveTo(o, 10); ctx.lineTo(o, 22);
        ctx.moveTo(o, 78); ctx.lineTo(o, 90);
        ctx.moveTo(10, o); ctx.lineTo(22, o);
        ctx.moveTo(78, o); ctx.lineTo(90, o);
        ctx.stroke();
      }
      composePanel(ctx, 22, 22, 56, 56, 7, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 22, 22, 78, 78, low),
        stroke: pal.outline, lineWidth: lw
      });
      rrFn(ctx, 33, 33, 34, 34, 4);
      ctx.fillStyle = mixFn(pal.secondary, pal.primary, pulse * 0.45);
      ctx.fill();
      ctx.strokeStyle = pal.highlight;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      drawBadgeDot(ctx, 50, 50, 5.5 + pulse * 1.5, pal.primaryHi);
      return { core: [50, 50], topPins: [50, 10], bottomPins: [50, 90], leftPins: [10, 50], rightPins: [90, 50] };
    };

    SPRITES['robot-ai-core'] = function(ctx, pal, t, pose, low, lw) {
      var bob = Math.sin(t * 2.5) * 1.8;
      var scanX = Math.sin(t * 3.1) * 5;
      var isAlert = pose === 'alert';
      // Antenna
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(50, 26 + bob); ctx.lineTo(50, 14 + bob);
      ctx.stroke();
      drawBadgeDot(ctx, 50, 11 + bob, 4.5, isAlert ? pal.danger : pal.primary, pal.outline, lw * 0.8);
      // Side ears
      rrFn(ctx, 10, 44 + bob, 9, 22, 4); ctx.fillStyle = pal.secondary; ctx.fill(); ctx.stroke();
      rrFn(ctx, 81, 44 + bob, 9, 22, 4); ctx.fill(); ctx.stroke();
      // Head
      composePanel(ctx, 18, 26 + bob, 64, 56, 14, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 18, 26, 82, 82, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Visor
      rrFn(ctx, 25, 39 + bob, 50, 22, 9);
      ctx.fillStyle = mixFn(pal.bg, '#000000', 0.35);
      ctx.fill();
      // Glowing eyes
      var eyeColor = isAlert ? pal.danger : pal.primary;
      drawBadgeDot(ctx, 39 + scanX * 0.4, 50 + bob, 4.5, eyeColor);
      drawBadgeDot(ctx, 61 + scanX * 0.4, 50 + bob, 4.5, eyeColor);
      // Mouth grid
      for (var m = 0; m < 3; m++) {
        ctx.fillStyle = rgbaFn(pal.secondary, 0.75);
        ctx.fillRect(39 + m * 9, 68 + bob, 5, 4);
      }
      return { antennaTip: [50, 11 + bob], visor: [50, 50 + bob], leftEye: [39, 50 + bob], rightEye: [61, 50 + bob], chin: [50, 82 + bob] };
    };

    SPRITES['gear'] = function(ctx, pal, t, _pose, low, lw) {
      var ang = t * 1.15;
      composeGear(
        ctx, 50, 50, 40, 8, ang,
        makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 14, 14, 86, 86, low),
        pal.outline,
        pal.bg
      );
      ctx.strokeStyle = pal.secondary;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(50, 50, 22, 0, Math.PI * 2);
      ctx.stroke();
      return { center: [50, 50], topTooth: [50, 10], rightTooth: [90, 50], rim: [50, 28] };
    };

    SPRITES['shield'] = function(ctx, pal, t, pose, low, lw) {
      var sheen = (t * 0.5) % 1;
      var isAlert = pose === 'alert';
      var baseCol = isAlert ? pal.danger : pal.secondary;
      var hiCol = isAlert ? mixFn(pal.danger, '#FFFFFF', 0.25) : pal.secondaryHi;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(50, 8);
      ctx.lineTo(84, 21);
      ctx.quadraticCurveTo(84, 62, 50, 92);
      ctx.quadraticCurveTo(16, 62, 16, 21);
      ctx.closePath();
      ctx.fillStyle = makeToneFill(ctx, hiCol, pal.surfaceLo, 16, 8, 84, 92, low);
      ctx.fill();
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.stroke();
      // Right-half faceted shade
      if (!low) {
        ctx.beginPath();
        ctx.moveTo(50, 11); ctx.lineTo(81, 22.5);
        ctx.quadraticCurveTo(81, 60, 50, 89);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0,0,0,0.16)';
        ctx.fill();
        // Diagonal specular highlight bar
        ctx.save();
        ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        var sx = -20 + sheen * 120;
        ctx.beginPath();
        ctx.moveTo(sx, 10); ctx.lineTo(sx + 14, 10);
        ctx.lineTo(sx - 10, 92); ctx.lineTo(sx - 24, 92);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      // Inner emblem dot
      drawBadgeDot(ctx, 50, 47, 10, isAlert ? pal.warn : baseCol, pal.text, 1.5);
      ctx.restore();
      return { topPeak: [50, 8], center: [50, 48], bottomTip: [50, 92], leftWing: [16, 30], rightWing: [84, 30] };
    };

    SPRITES['shield-check'] = function(ctx, pal, t, _pose, low, lw) {
      var pulse = 0.5 + 0.5 * Math.sin(t * 3.0);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(50, 8);
      ctx.lineTo(84, 21);
      ctx.quadraticCurveTo(84, 62, 50, 92);
      ctx.quadraticCurveTo(16, 62, 16, 21);
      ctx.closePath();
      ctx.fillStyle = makeToneFill(ctx, pal.success, mixFn(pal.success, '#000000', 0.35), 16, 8, 84, 92, low);
      ctx.fill();
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.stroke();
      if (!low) {
        ctx.strokeStyle = rgbaFn(pal.text, 0.2 + pulse * 0.25);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(50, 47, 19 + pulse * 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      drawCheckStroke(ctx, 50, 47, 26, pal.text, 4.8);
      ctx.restore();
      return { topPeak: [50, 8], checkCenter: [50, 47], bottomTip: [50, 92], badge: [50, 47] };
    };

    SPRITES['lock'] = function(ctx, pal, t, pose, low, lw) {
      var openAmt = typeof pose === 'number' ? clampFn(pose, 0, 1) : (pose === 'open' ? 1 : 0);
      var pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
      var lift = openAmt * 12;
      // Shackle
      ctx.save();
      ctx.strokeStyle = pal.muted;
      ctx.lineWidth = 8.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(50, 34 - lift, 18, Math.PI, 0);
      ctx.lineTo(68, 46 - lift);
      ctx.moveTo(32, 34 - lift);
      ctx.lineTo(32, 48);
      ctx.stroke();
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      // Body
      composePanel(ctx, 20, 44, 60, 46, 8, {
        fill: makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 20, 44, 80, 90, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Keyhole
      drawBadgeDot(ctx, 50, 62, 6.2, mixFn(pal.bg, '#000000', 0.3));
      ctx.fillStyle = mixFn(pal.bg, '#000000', 0.3);
      ctx.beginPath();
      ctx.moveTo(47, 65); ctx.lineTo(53, 65); ctx.lineTo(55, 78); ctx.lineTo(45, 78);
      ctx.closePath(); ctx.fill();
      if (!low) {
        drawBadgeDot(ctx, 50, 62, 2.5 + pulse, rgbaFn(pal.primaryHi, 0.45));
      }
      return { shackleTop: [50, 16 - lift], keyhole: [50, 63], bodyCenter: [50, 67], bottomEdge: [50, 90] };
    };

    SPRITES['unlock'] = function(ctx, pal, t, _pose, low, lw) {
      var bob = Math.sin(t * 3.0) * 1.6;
      var res = SPRITES['lock'](ctx, pal, t, 0.85 + bob * 0.04, low, lw);
      return { shackleTop: res.shackleTop, keyhole: res.keyhole, bodyCenter: res.bodyCenter, gap: [68, 41] };
    };

    SPRITES['key'] = function(ctx, pal, t, _pose, low, lw) {
      var tilt = Math.sin(t * 2.2) * 0.05;
      ctx.save();
      ctx.translate(50, 50);
      ctx.rotate(tilt);
      ctx.translate(-50, -50);
      var kFill = makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 12, 30, 88, 70, low);
      // Shaft + bit
      ctx.fillStyle = kFill;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(38, 45); ctx.lineTo(88, 45); ctx.lineTo(88, 54);
      ctx.lineTo(80, 54); ctx.lineTo(80, 64); ctx.lineTo(73, 64);
      ctx.lineTo(73, 54); ctx.lineTo(66, 54); ctx.lineTo(66, 62);
      ctx.lineTo(59, 62); ctx.lineTo(59, 54); ctx.lineTo(38, 54);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Bow
      ctx.beginPath();
      ctx.arc(26, 50, 16, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      drawBadgeDot(ctx, 26, 50, 6, pal.bg, pal.outline, lw * 0.8);
      ctx.restore();
      return { bow: [26, 50], shaftMid: [58, 50], teeth: [74, 62], tip: [88, 50] };
    };

    SPRITES['bug'] = function(ctx, pal, t, pose, low, lw) {
      var wig = Math.sin(t * 8.0) * 3.5;
      var isAlert = pose === 'alert';
      // Legs (3 pairs)
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw * 1.1;
      ctx.lineCap = 'round';
      for (var l = 0; l < 3; l++) {
        var ly = 44 + l * 14;
        var wOff = (l % 2 === 0 ? 1 : -1) * wig;
        ctx.beginPath();
        ctx.moveTo(30, ly); ctx.lineTo(14, ly - 4 + wOff);
        ctx.moveTo(70, ly); ctx.lineTo(86, ly - 4 - wOff);
        ctx.stroke();
      }
      // Antennae
      ctx.beginPath();
      ctx.moveTo(43, 22); ctx.quadraticCurveTo(35, 10, 29, 13 + wig * 0.4);
      ctx.moveTo(57, 22); ctx.quadraticCurveTo(65, 10, 71, 13 - wig * 0.4);
      ctx.stroke();
      // Head
      drawBadgeDot(ctx, 50, 28, 13, pal.surfaceLo, pal.outline, lw);
      // Carapace
      ctx.fillStyle = makeToneFill(ctx, isAlert ? pal.danger : mixFn(pal.danger, pal.primary, 0.35), pal.surfaceLo, 26, 34, 74, 88, low);
      ctx.beginPath();
      ctx.ellipse(50, 60, 23, 27, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.stroke();
      // Center seam & spots
      ctx.beginPath();
      ctx.moveTo(50, 35); ctx.lineTo(50, 86);
      ctx.stroke();
      drawBadgeDot(ctx, 40, 54, 3.8, pal.bg);
      drawBadgeDot(ctx, 60, 64, 3.8, pal.bg);
      return { head: [50, 26], carapace: [50, 60], leftLeg: [14, 54], rightLeg: [86, 54], tail: [50, 87] };
    };

    SPRITES['magnifier'] = function(ctx, pal, t, _pose, low, lw) {
      var dx = Math.cos(t * 2.1) * 2.2;
      var dy = Math.sin(t * 2.1) * 2.2;
      ctx.save();
      ctx.translate(dx, dy);
      // Handle
      composeCapsule(ctx, 58, 58, 84, 84, 6.5, pal.primaryLo, pal.outline, lw);
      // Lens ring
      drawBadgeDot(ctx, 41, 41, 27, makeToneFill(ctx, pal.secondaryHi, pal.secondary, 16, 16, 66, 66, low), pal.outline, lw * 1.2);
      // Glass inner
      drawBadgeDot(ctx, 41, 41, 19, rgbaFn(pal.bg, 0.55));
      if (!low) {
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(41, 41, 13, Math.PI * 1.1, Math.PI * 1.55);
        ctx.stroke();
      }
      ctx.restore();
      return { lensCenter: [41 + dx, 41 + dy], lensTop: [41 + dx, 14 + dy], handleTip: [86 + dx, 86 + dy], rim: [64 + dx, 41 + dy] };
    };

    SPRITES['warning-triangle'] = function(ctx, pal, t, _pose, low, lw) {
      var pulse = 0.5 + 0.5 * Math.sin(t * 4.0);
      if (!low) {
        ctx.strokeStyle = rgbaFn(pal.warn, 0.25 + pulse * 0.25);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(50, 6); ctx.lineTo(94, 88); ctx.lineTo(6, 88); ctx.closePath();
        ctx.stroke();
      }
      ctx.fillStyle = makeToneFill(ctx, pal.warn, pal.danger, 50, 12, 50, 86, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(50, 12); ctx.lineTo(90, 85); ctx.lineTo(10, 85); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Exclamation
      composeCapsule(ctx, 50, 36, 50, 58, 3.2, pal.bg);
      drawBadgeDot(ctx, 50, 71, 4.2, pal.bg);
      return { apex: [50, 12], center: [50, 54], bottomEdge: [50, 85], leftCorner: [10, 85], rightCorner: [90, 85] };
    };

    SPRITES['check-badge'] = function(ctx, pal, t, _pose, low, lw) {
      var sc = 1 + Math.sin(t * 3.0) * 0.03;
      ctx.save();
      ctx.translate(50, 50); ctx.scale(sc, sc); ctx.translate(-50, -50);
      polyFn(ctx, 50, 50, 40, 12, t * 0.15);
      ctx.fillStyle = makeToneFill(ctx, pal.success, mixFn(pal.success, '#000000', 0.3), 12, 12, 88, 88, low);
      ctx.fill();
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.stroke();
      drawCheckStroke(ctx, 50, 50, 32, pal.text, 5.2);
      ctx.restore();
      return { center: [50, 50], topEdge: [50, 10], bottomEdge: [50, 90], rightEdge: [90, 50] };
    };

    SPRITES['cross-badge'] = function(ctx, pal, t, _pose, low, lw) {
      var pulse = 1 + Math.sin(t * 4.0) * 0.035;
      ctx.save();
      ctx.translate(50, 50); ctx.scale(pulse, pulse); ctx.translate(-50, -50);
      polyFn(ctx, 50, 50, 40, 8, Math.PI / 8);
      ctx.fillStyle = makeToneFill(ctx, pal.danger, mixFn(pal.danger, '#000000', 0.32), 12, 12, 88, 88, low);
      ctx.fill();
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.strokeStyle = pal.text;
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(35, 35); ctx.lineTo(65, 65);
      ctx.moveTo(65, 35); ctx.lineTo(35, 65);
      ctx.stroke();
      ctx.restore();
      return { center: [50, 50], topEdge: [50, 10], bottomEdge: [50, 90], rightEdge: [90, 50] };
    };

    SPRITES['document-report'] = function(ctx, pal, t, pose, low, lw) {
      var scan = (t * 0.5) % 1;
      composePanel(ctx, 18, 8, 64, 84, 5, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 18, 8, 82, 92, low),
        stroke: pal.outline, lineWidth: lw,
        headerH: 16, headerFill: pal.secondary
      });
      // Lines
      for (var i = 0; i < 4; i++) {
        ctx.fillStyle = rgbaFn(pal.text, 0.75);
        rrFn(ctx, 25, 32 + i * 9, i === 3 ? 28 : 48, 4.2, 2);
        ctx.fill();
      }
      if (!low) {
        ctx.fillStyle = rgbaFn(pal.primary, 0.22);
        ctx.fillRect(19, 26 + scan * 42, 62, 3.5);
      }
      var isWarn = pose === 'warn';
      var isCheck = pose === 'check';
      var sealCol = isWarn ? pal.danger : (isCheck ? pal.success : pal.primary);
      drawBadgeDot(ctx, 64, 73, 12, sealCol, pal.outline, lw * 0.9);
      if (isWarn) {
        composeCapsule(ctx, 64, 67, 64, 73, 1.5, pal.text);
        drawBadgeDot(ctx, 64, 78, 1.6, pal.text);
      } else {
        drawCheckStroke(ctx, 64, 73, 12, pal.text, 2.8);
      }
      return { header: [50, 16], seal: [64, 73], bodyCenter: [50, 50], bottomEdge: [50, 92] };
    };

    SPRITES['firewall'] = function(ctx, pal, t, _pose, low, lw) {
      var sweep = (t * 0.65) % 1;
      var brickCols = [pal.danger, mixFn(pal.danger, pal.warn, 0.4)];
      for (var row = 0; row < 4; row++) {
        var y = 18 + row * 16;
        var offset = (row % 2) * 10;
        for (var col = 0; col < 3; col++) {
          var x = 10 + col * 27 - offset * 0.4;
          var w = 24;
          rrFn(ctx, clampFn(x, 8, 68), y, w, 13, 2.5);
          ctx.fillStyle = brickCols[(row + col) % 2];
          ctx.fill();
          ctx.strokeStyle = pal.outline;
          ctx.lineWidth = lw * 0.8;
          ctx.stroke();
        }
      }
      if (!low) {
        ctx.fillStyle = rgbaFn(pal.primary, 0.24);
        ctx.fillRect(10, 18 + sweep * 56, 80, 5);
      }
      // Mini overlay shield crest
      drawBadgeDot(ctx, 50, 50, 15, pal.bg, pal.primary, 2.4);
      drawCheckStroke(ctx, 50, 50, 15, pal.primary, 3.2);
      return { topEdge: [50, 18], center: [50, 50], leftSide: [10, 50], rightSide: [90, 50] };
    };

    SPRITES['network-nodes'] = function(ctx, pal, t, _pose, low, lw) {
      var pts = [[50, 50], [50, 14], [15, 36], [85, 36], [24, 82], [76, 82]];
      var edges = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [2, 1], [3, 1]];
      ctx.strokeStyle = rgbaFn(pal.secondary, 0.85);
      ctx.lineWidth = 2.6;
      for (var e = 0; e < edges.length; e++) {
        var a = pts[edges[e][0]], b = pts[edges[e][1]];
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      // Traveling data packet
      var seg = Math.floor((t * 1.4) % edges.length);
      var f = (t * 1.4) % 1;
      var pa = pts[edges[seg][0]], pb = pts[edges[seg][1]];
      drawBadgeDot(ctx, lerpFn(pa[0], pb[0], f), lerpFn(pa[1], pb[1], f), 3.4, pal.primary);
      for (var p = 0; p < pts.length; p++) {
        drawBadgeDot(ctx, pts[p][0], pts[p][1], p === 0 ? 11 : 7.5, p === 0 ? pal.primary : pal.surfaceHi, pal.outline, lw);
      }
      if (!low) drawBadgeDot(ctx, 50, 50, 4.5, pal.text);
      return { hub: [50, 50], topNode: [50, 14], leftNode: [15, 36], rightNode: [85, 36], bottomNode: [50, 82] };
    };

    SPRITES['wifi'] = function(ctx, pal, t, _pose, _low, lw) {
      var step = Math.floor((t * 2.4) % 4);
      var radii = [16, 29, 42];
      for (var i = 0; i < 3; i++) {
        ctx.strokeStyle = i <= step ? pal.primary : rgbaFn(pal.muted, 0.35);
        ctx.lineWidth = 6.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(50, 74, radii[i], -Math.PI * 0.78, -Math.PI * 0.22);
        ctx.stroke();
      }
      drawBadgeDot(ctx, 50, 76, 8, pal.secondary, pal.outline, lw);
      return { emitter: [50, 76], innerArc: [50, 58], midArc: [50, 45], outerArc: [50, 32] };
    };

    SPRITES['camera'] = function(ctx, pal, t, _pose, low, lw) {
      var recBlink = Math.sin(t * 4.5) > 0;
      // Top hotshoe
      rrFn(ctx, 36, 14, 28, 12, 3);
      ctx.fillStyle = pal.surface;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.fill(); ctx.stroke();
      // Body
      composePanel(ctx, 10, 24, 80, 56, 9, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 10, 24, 90, 80, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Multi-ring lens
      drawBadgeDot(ctx, 50, 52, 20, pal.bg, pal.outline, lw);
      drawBadgeDot(ctx, 50, 52, 13, pal.secondary, pal.primary, 2);
      drawBadgeDot(ctx, 46, 48, 4.5, rgbaFn('#FFFFFF', 0.45));
      // REC dot
      drawBadgeDot(ctx, 79, 34, 3.6, recBlink ? pal.danger : rgbaFn(pal.danger, 0.3));
      return { lensCenter: [50, 52], recDot: [79, 34], topHotshoe: [50, 14], bottomBase: [50, 80] };
    };

    SPRITES['coin-token'] = function(ctx, pal, t, _pose, low, lw) {
      var shimmer = 0.82 + 0.18 * Math.cos(t * 2.6);
      ctx.save();
      ctx.translate(50, 50); ctx.scale(shimmer, 1); ctx.translate(-50, -50);
      drawBadgeDot(ctx, 50, 50, 40, makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 14, 14, 86, 86, low), pal.outline, lw);
      drawBadgeDot(ctx, 50, 50, 30, 'rgba(0,0,0,0.08)', pal.primaryHi, 2.2);
      // Star / Diamond center
      polyFn(ctx, 50, 50, 14, 4, Math.PI / 4);
      ctx.fillStyle = pal.text;
      ctx.fill();
      ctx.restore();
      return { center: [50, 50], topRim: [50, 10], bottomRim: [50, 90], leftRim: [10, 50], rightRim: [90, 50] };
    };

    SPRITES['wallet'] = function(ctx, pal, t, _pose, low, lw) {
      var cardPeek = Math.sin(t * 2.4) * 2.5;
      // Card peeking above
      rrFn(ctx, 22, 14 + cardPeek, 54, 28, 4);
      ctx.fillStyle = pal.secondary;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.fill(); ctx.stroke();
      // Wallet main body
      composePanel(ctx, 10, 28, 76, 56, 8, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 10, 28, 86, 84, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Clasp flap
      rrFn(ctx, 58, 45, 32, 22, 6);
      ctx.fillStyle = pal.primary;
      ctx.fill(); ctx.stroke();
      drawBadgeDot(ctx, 69, 56, 3.8, pal.bg);
      return { clasp: [69, 56], cardTop: [49, 14 + cardPeek], center: [48, 56], bottomEdge: [48, 84] };
    };

    SPRITES['gauge-meter'] = function(ctx, pal, t, pose, low, lw) {
      var baseVal = 0.68;
      var overflow = false;
      if (typeof pose === 'number') {
        baseVal = clampFn(pose, 0, 1.15);
        overflow = pose > 0.92;
      } else if (pose && typeof pose === 'object') {
        if (typeof pose.value === 'number') baseVal = clampFn(pose.value, 0, 1.15);
        overflow = Boolean(pose.overflow) || baseVal > 0.92;
      } else if (pose === 'overflow') {
        baseVal = 1.02;
        overflow = true;
      }
      var needleVal = clampFn(baseVal + Math.sin(t * (overflow ? 9.5 : 2.8)) * 0.04, 0.03, 1.04);
      var cx = 50, cy = 66, r = 36;
      // Background dial arc
      ctx.save();
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.strokeStyle = pal.surfaceLo;
      ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, 0); ctx.stroke();
      // Safe / warn / overflow arc segments
      ctx.strokeStyle = pal.success;
      ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, Math.PI * 1.45); ctx.stroke();
      ctx.strokeStyle = pal.warn;
      ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI * 1.45, Math.PI * 1.78); ctx.stroke();
      ctx.strokeStyle = overflow ? pal.danger : mixFn(pal.danger, pal.warn, 0.3);
      ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI * 1.78, Math.PI * 2); ctx.stroke();
      // Needle
      var ang = Math.PI + needleVal * Math.PI;
      var nx = cx + Math.cos(ang) * (r - 6);
      var ny = cy + Math.sin(ang) * (r - 6);
      ctx.strokeStyle = overflow ? pal.danger : pal.text;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(nx, ny); ctx.stroke();
      drawBadgeDot(ctx, cx, cy, 7, pal.primary, pal.outline, lw);
      if (!low && overflow) {
        drawBadgeDot(ctx, 82, 34, 4.5, rgbaFn(pal.danger, 0.5 + 0.5 * Math.sin(t * 8)));
      }
      ctx.restore();
      return { pivot: [cx, cy], needleTip: [nx, ny], lowZone: [20, 46], highZone: [80, 46], readout: [cx, 82] };
    };

    SPRITES['price-tag'] = function(ctx, pal, t, _pose, low, lw) {
      var sway = Math.sin(t * 2.2) * 0.06;
      ctx.save();
      ctx.translate(24, 24); ctx.rotate(sway); ctx.translate(-24, -24);
      ctx.fillStyle = makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 14, 14, 88, 88, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(16, 16); ctx.lineTo(44, 16); ctx.lineTo(86, 58);
      ctx.lineTo(58, 86); ctx.lineTo(16, 44); ctx.closePath();
      ctx.fill(); ctx.stroke();
      drawBadgeDot(ctx, 28, 28, 5.5, pal.bg, pal.outline, lw * 0.8);
      // Tag lines
      composeCapsule(ctx, 42, 42, 64, 64, 3, pal.text);
      ctx.restore();
      return { eyelet: [28, 28], center: [52, 52], tip: [72, 72], badge: [45, 45] };
    };

    SPRITES['bar-chart'] = function(ctx, pal, t, _pose, low, lw) {
      var vals = [0.34, 0.56, 0.72, 0.92];
      var cols = [pal.secondary, pal.secondaryHi, pal.primary, pal.primaryHi];
      var tops = [];
      for (var i = 0; i < 4; i++) {
        var h = (vals[i] + Math.sin(t * 2.8 + i * 0.7) * 0.04) * 62;
        var bx = 15 + i * 19;
        var by = 82 - h;
        rrFn(ctx, bx, by, 13, h, 3);
        ctx.fillStyle = makeToneFill(ctx, cols[i], pal.surfaceLo, bx, by, bx, 82, low);
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = lw * 0.8;
        ctx.stroke();
        tops.push([bx + 6.5, by]);
      }
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(10, 82); ctx.lineTo(90, 82); ctx.stroke();
      composeArrowCurve(ctx, 18, 48, 45, 32, 78, 16, 7, pal.success, 2.8);
      return { bar1Top: tops[0], bar2Top: tops[1], bar3Top: tops[2], bar4Top: tops[3], baseline: [50, 82] };
    };

    SPRITES['cart'] = function(ctx, pal, t, _pose, low, lw) {
      var spin = t * 5.0;
      var bob = Math.sin(t * 5.0) * 1.2;
      // Handle + basket
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw * 1.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(10, 22 + bob); ctx.lineTo(22, 22 + bob);
      ctx.lineTo(31, 62 + bob); ctx.lineTo(79, 62 + bob);
      ctx.stroke();
      ctx.fillStyle = makeToneFill(ctx, pal.secondaryHi, pal.secondaryLo, 24, 30, 86, 58, low);
      ctx.beginPath();
      ctx.moveTo(24, 30 + bob); ctx.lineTo(86, 30 + bob);
      ctx.lineTo(79, 58 + bob); ctx.lineTo(30, 58 + bob); ctx.closePath();
      ctx.fill(); ctx.stroke();
      composeWheel(ctx, 36, 76, 8, spin, pal.primary, '#1E293B', pal.text);
      composeWheel(ctx, 73, 76, 8, spin, pal.primary, '#1E293B', pal.text);
      return { basketCenter: [55, 44 + bob], handle: [14, 22 + bob], frontWheel: [73, 76], rearWheel: [36, 76] };
    };

    SPRITES['building'] = function(ctx, pal, t, _pose, low, lw) {
      composePanel(ctx, 20, 12, 60, 78, 4, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 20, 12, 80, 90, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Roof crown
      rrFn(ctx, 34, 6, 32, 8, 2);
      ctx.fillStyle = pal.primary;
      ctx.fill(); ctx.stroke();
      // Lit windows
      for (var r = 0; r < 4; r++) {
        for (var c = 0; c < 3; c++) {
          var lit = Math.sin(t * 2.2 + r * 1.7 + c * 2.3) > -0.2;
          rrFn(ctx, 28 + c * 16, 20 + r * 13, 10, 8, 1.5);
          ctx.fillStyle = lit ? pal.primary : rgbaFn(pal.muted, 0.35);
          ctx.fill();
        }
      }
      rrFn(ctx, 42, 74, 16, 16, 2);
      ctx.fillStyle = pal.secondary;
      ctx.fill();
      return { roof: [50, 8], facadeCenter: [50, 48], entrance: [50, 82], leftWing: [20, 50], rightWing: [80, 50] };
    };

    SPRITES['briefcase'] = function(ctx, pal, t, _pose, low, lw) {
      var bob = Math.sin(t * 2.4) * 1.5;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw * 1.3;
      ctx.beginPath();
      ctx.arc(50, 26 + bob, 13, Math.PI, 0);
      ctx.stroke();
      composePanel(ctx, 12, 26 + bob, 76, 56, 7, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 12, 26, 88, 82, low),
        stroke: pal.outline, lineWidth: lw,
        headerH: 22, headerFill: pal.primaryLo
      });
      rrFn(ctx, 27, 44 + bob, 9, 8, 2); ctx.fillStyle = pal.primary; ctx.fill();
      rrFn(ctx, 64, 44 + bob, 9, 8, 2); ctx.fill();
      return { handle: [50, 14 + bob], claspLeft: [31, 48 + bob], claspRight: [68, 48 + bob], center: [50, 56 + bob] };
    };

    SPRITES['motorcycle'] = function(ctx, pal, t, _pose, low, lw) {
      var spin = t * 7.0;
      var bob = Math.sin(t * 6.0) * 1.2;
      if (!low) drawShadowEllipse(ctx, 50, 77, 36, 4.5, 0.28);
      // Wheels (round circles inside 1.48 aspect canvas space)
      composeWheel(ctx, 21, 62, 13.5, spin, pal.muted, '#111827', pal.primary, pal.outline);
      composeWheel(ctx, 79, 62, 13.5, spin, pal.muted, '#111827', pal.primary, pal.outline);
      // Exhaust pipe
      composeCapsule(ctx, 13, 62 + bob, 40, 62 + bob, 3, pal.muted, pal.outline, 1.4);
      // Frame & Engine block
      ctx.fillStyle = pal.surfaceLo;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      rrFn(ctx, 36, 47 + bob, 22, 15, 4);
      ctx.fill(); ctx.stroke();
      // Front fork
      composeCapsule(ctx, 62, 33 + bob, 79, 62, 2.4, pal.muted, pal.outline, 1.2);
      // Rear swingarm
      composeCapsule(ctx, 21, 62, 42, 54 + bob, 2.4, pal.surfaceLo, pal.outline, 1.2);
      // Seat + Fuel Tank sculpted silhouette
      ctx.fillStyle = makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 36, 32, 72, 52, low);
      ctx.beginPath();
      ctx.moveTo(22, 42 + bob);
      ctx.quadraticCurveTo(38, 45 + bob, 46, 37 + bob);
      ctx.quadraticCurveTo(60, 29 + bob, 71, 39 + bob);
      ctx.lineTo(62, 50 + bob);
      ctx.lineTo(36, 50 + bob);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Seat cushion
      composeCapsule(ctx, 25, 41 + bob, 42, 43 + bob, 3, '#1E293B', pal.outline, 1.2);
      // Handlebar & Headlight
      composeCapsule(ctx, 60, 31 + bob, 68, 28 + bob, 2, pal.outline);
      drawBadgeDot(ctx, 75, 37 + bob, 5, pal.primaryHi, pal.outline, 1.4);
      if (!low) {
        var beam = 0.14 + 0.1 * Math.sin(t * 4.5);
        ctx.fillStyle = rgbaFn(pal.primaryHi, beam);
        ctx.beginPath();
        ctx.moveTo(79, 36 + bob); ctx.lineTo(96, 28 + bob); ctx.lineTo(96, 48 + bob);
        ctx.closePath(); ctx.fill();
      }
      return {
        frontWheel: [79, 62], rearWheel: [21, 62], tank: [56, 38 + bob],
        headlight: [78, 37 + bob], seat: [33, 41 + bob], exhaust: [13, 62 + bob]
      };
    };

    SPRITES['car'] = function(ctx, pal, t, _pose, low, lw) {
      var spin = t * 6.5;
      var bob = Math.sin(t * 5.0) * 1.0;
      if (!low) drawShadowEllipse(ctx, 50, 74, 39, 4.5, 0.28);
      // Cabin roof
      ctx.fillStyle = makeToneFill(ctx, pal.secondaryHi, pal.secondaryLo, 24, 28, 74, 52, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(22, 48 + bob); ctx.quadraticCurveTo(34, 28 + bob, 52, 28 + bob);
      ctx.quadraticCurveTo(68, 28 + bob, 76, 46 + bob);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // Body shell
      ctx.fillStyle = makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 10, 44, 90, 64, low);
      ctx.beginPath();
      ctx.moveTo(8, 52 + bob); ctx.quadraticCurveTo(10, 44 + bob, 22, 44 + bob);
      ctx.lineTo(76, 44 + bob); ctx.quadraticCurveTo(90, 44 + bob, 92, 54 + bob);
      ctx.lineTo(90, 63 + bob); ctx.lineTo(10, 63 + bob);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // Headlight & taillight
      drawBadgeDot(ctx, 88, 52 + bob, 3, pal.primaryHi);
      drawBadgeDot(ctx, 12, 52 + bob, 2.8, pal.danger);
      composeWheel(ctx, 27, 63, 11, spin, pal.muted, '#111827', pal.primary, pal.outline);
      composeWheel(ctx, 73, 63, 11, spin, pal.muted, '#111827', pal.primary, pal.outline);
      return {
        frontWheel: [73, 63], rearWheel: [27, 63], roof: [50, 29 + bob],
        headlight: [88, 52 + bob], taillight: [12, 52 + bob], hood: [80, 44 + bob]
      };
    };

    SPRITES['truck'] = function(ctx, pal, t, _pose, low, lw) {
      var spin = t * 5.8;
      var bob = Math.sin(t * 4.5) * 1.0;
      if (!low) drawShadowEllipse(ctx, 50, 74, 40, 4.5, 0.28);
      // Cargo box
      composePanel(ctx, 8, 27 + bob, 54, 36, 5, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 8, 27, 62, 63, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Cab
      ctx.fillStyle = makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 62, 34, 92, 63, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(62, 35 + bob); ctx.lineTo(79, 35 + bob);
      ctx.lineTo(90, 48 + bob); ctx.lineTo(90, 63 + bob);
      ctx.lineTo(62, 63 + bob); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Windshield
      rrFn(ctx, 66, 39 + bob, 14, 11, 2);
      ctx.fillStyle = pal.secondary; ctx.fill();
      composeWheel(ctx, 25, 64, 10.5, spin, pal.muted, '#111827', pal.primary, pal.outline);
      composeWheel(ctx, 76, 64, 10.5, spin, pal.muted, '#111827', pal.primary, pal.outline);
      return { cargoCenter: [35, 45 + bob], cab: [76, 48 + bob], frontWheel: [76, 64], rearWheel: [25, 64], tailgate: [8, 45 + bob] };
    };

    SPRITES['fuel-pump'] = function(ctx, pal, t, pose, low, lw) {
      var isLow = pose === 'low';
      var isPour = pose === 'pour';
      var pulse = 0.5 + 0.5 * Math.sin(t * 4.0);
      if (!low) drawShadowEllipse(ctx, 44, 88, 28, 4, 0.25);
      // Curved hose
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(64, 42);
      ctx.bezierCurveTo(84, 42, 86, 76, 72, 76);
      ctx.quadraticCurveTo(64, 76, 68, 52);
      ctx.stroke();
      // Nozzle tip
      composeCapsule(ctx, 68, 44, 73, 34, 3, pal.primary, pal.outline, 1.4);
      // Dispenser cabinet
      composePanel(ctx, 20, 12, 46, 72, 6, {
        fill: makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 20, 12, 66, 84, low),
        stroke: pal.outline, lineWidth: lw
      });
      // Base pedestal
      rrFn(ctx, 14, 82, 58, 9, 3);
      ctx.fillStyle = pal.surfaceLo; ctx.fill(); ctx.stroke();
      // Meter screen
      rrFn(ctx, 26, 20, 34, 22, 3);
      ctx.fillStyle = mixFn(pal.bg, '#000000', 0.25); ctx.fill();
      ctx.fillStyle = isLow ? pal.danger : pal.success;
      var fillFrac = isLow ? 0.25 : 0.72 + pulse * 0.14;
      rrFn(ctx, 29, 33, 28 * fillFrac, 5, 2); ctx.fill();
      if (isPour || isLow) {
        var dropY = 30 + ((t * 24) % 16);
        drawBadgeDot(ctx, 76, dropY, 2.8, isLow ? pal.danger : pal.primaryHi);
      }
      return { display: [43, 31], nozzle: [73, 34], hoseLoop: [81, 64], bodyCenter: [43, 56], base: [43, 88] };
    };

    SPRITES['fuel-can'] = function(ctx, pal, t, pose, low, lw) {
      var isLow = pose === 'low';
      var isPour = pose === 'pour';
      var tilt = isPour ? -0.35 : Math.sin(t * 2.4) * 0.03;
      ctx.save();
      ctx.translate(50, 50); ctx.rotate(tilt); ctx.translate(-50, -50);
      // Spout
      composeCapsule(ctx, 64, 22, 79, 12, 3.2, pal.warn, pal.outline, 1.5);
      // Jerrycan silhouette
      ctx.fillStyle = makeToneFill(ctx, isLow ? pal.danger : pal.primaryHi, pal.primaryLo, 18, 22, 80, 88, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(24, 22); ctx.lineTo(66, 22); ctx.lineTo(76, 36);
      ctx.lineTo(76, 86); ctx.lineTo(20, 86); ctx.lineTo(20, 28);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // Handle cutout
      rrFn(ctx, 28, 27, 22, 9, 3);
      ctx.fillStyle = pal.bg; ctx.fill(); ctx.stroke();
      // Rib X emboss
      ctx.strokeStyle = rgbaFn(pal.outline, 0.55);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(31, 46); ctx.lineTo(65, 76);
      ctx.moveTo(65, 46); ctx.lineTo(31, 76);
      ctx.stroke();
      ctx.restore();
      return { spout: [78, 13], handle: [39, 31], center: [48, 58], base: [48, 86] };
    };

    SPRITES['rocket'] = function(ctx, pal, t, _pose, low, lw) {
      var vib = Math.sin(t * 14) * 0.8;
      var flame = 12 + Math.sin(t * 18) * 5;
      // Exhaust flame
      ctx.fillStyle = pal.warn;
      ctx.beginPath();
      ctx.moveTo(42, 72); ctx.lineTo(50 + vib, 76 + flame); ctx.lineTo(58, 72);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = pal.primaryHi;
      ctx.beginPath();
      ctx.moveTo(45, 72); ctx.lineTo(50 + vib, 74 + flame * 0.55); ctx.lineTo(55, 72);
      ctx.closePath(); ctx.fill();
      // Side fins
      ctx.fillStyle = pal.danger;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(36, 56); ctx.lineTo(18, 76); ctx.lineTo(38, 72); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(64, 56); ctx.lineTo(82, 76); ctx.lineTo(62, 72); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Body
      ctx.fillStyle = makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 34, 10, 66, 74, low);
      ctx.beginPath();
      ctx.moveTo(50, 8);
      ctx.quadraticCurveTo(68, 32, 64, 72);
      ctx.lineTo(36, 72);
      ctx.quadraticCurveTo(32, 32, 50, 8);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // Porthole
      drawBadgeDot(ctx, 50, 41, 9, pal.secondary, pal.outline, lw);
      return { noseCone: [50, 8], porthole: [50, 41], leftFin: [18, 76], rightFin: [82, 76], exhaust: [50, 84] };
    };

    SPRITES['lightbulb'] = function(ctx, pal, t, _pose, low, lw) {
      var glow = 0.5 + 0.5 * Math.sin(t * 3.5);
      // Rays
      ctx.strokeStyle = rgbaFn(pal.primary, 0.65 + glow * 0.35);
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (var r = 0; r < 5; r++) {
        var a = -Math.PI * 0.85 + r * (Math.PI * 0.7 / 4);
        ctx.beginPath();
        ctx.moveTo(50 + Math.cos(a) * 29, 40 + Math.sin(a) * 29);
        ctx.lineTo(50 + Math.cos(a) * 37, 40 + Math.sin(a) * 37);
        ctx.stroke();
      }
      // Glass dome
      ctx.fillStyle = makeToneFill(ctx, pal.primaryHi, pal.warn, 26, 16, 74, 68, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(50, 40, 23, Math.PI * 0.75, Math.PI * 0.25, false);
      ctx.lineTo(59, 68); ctx.lineTo(41, 68); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Base screw
      rrFn(ctx, 40, 69, 20, 16, 4);
      ctx.fillStyle = pal.muted; ctx.fill(); ctx.stroke();
      return { filament: [50, 42], topDome: [50, 17], base: [50, 85], leftRay: [14, 40], rightRay: [86, 40] };
    };

    SPRITES['calendar'] = function(ctx, pal, t, _pose, low, lw) {
      var pulse = 0.5 + 0.5 * Math.sin(t * 3.0);
      composePanel(ctx, 14, 18, 72, 70, 6, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 14, 18, 86, 88, low),
        stroke: pal.outline, lineWidth: lw,
        headerH: 18, headerFill: pal.primary
      });
      // Rings
      composeCapsule(ctx, 32, 12, 32, 22, 3, pal.outline);
      composeCapsule(ctx, 68, 12, 68, 22, 3, pal.outline);
      // Grid cells
      for (var row = 0; row < 3; row++) {
        for (var col = 0; col < 4; col++) {
          var isHi = row === 1 && col === 2;
          rrFn(ctx, 23 + col * 14, 43 + row * 13, 10, 9, 2);
          ctx.fillStyle = isHi ? pal.secondary : rgbaFn(pal.muted, 0.45);
          ctx.fill();
          if (isHi && !low) {
            ctx.strokeStyle = rgbaFn(pal.primary, 0.6 + pulse * 0.4);
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
      }
      return { topRings: [50, 14], header: [50, 27], highlightDay: [56, 60], bottomEdge: [50, 88] };
    };

    SPRITES['clock'] = function(ctx, pal, t, _pose, low, lw) {
      drawBadgeDot(ctx, 50, 50, 40, makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 14, 14, 86, 86, low), pal.outline, lw * 1.2);
      drawBadgeDot(ctx, 50, 50, 32, pal.bg);
      var secAng = -Math.PI / 2 + t * 1.4;
      var minAng = -Math.PI / 2 + t * 0.25;
      ctx.strokeStyle = pal.text;
      ctx.lineWidth = 3.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(50, 50); ctx.lineTo(50 + Math.cos(minAng) * 18, 50 + Math.sin(minAng) * 18);
      ctx.stroke();
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(50, 50); ctx.lineTo(50 + Math.cos(secAng) * 25, 50 + Math.sin(secAng) * 25);
      ctx.stroke();
      drawBadgeDot(ctx, 50, 50, 4, pal.primary);
      return { center: [50, 50], topRim: [50, 10], rightRim: [90, 50], bottomRim: [50, 90], minuteHand: [50 + Math.cos(secAng) * 25, 50 + Math.sin(secAng) * 25] };
    };

    SPRITES['mail'] = function(ctx, pal, t, _pose, low, lw) {
      var dy = Math.sin(t * 2.4) * 1.8;
      composePanel(ctx, 10, 24 + dy, 80, 54, 6, {
        fill: makeToneFill(ctx, pal.surfaceHi, pal.surfaceLo, 10, 24, 90, 78, low),
        stroke: pal.outline, lineWidth: lw
      });
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(12, 26 + dy); ctx.lineTo(50, 54 + dy); ctx.lineTo(88, 26 + dy);
      ctx.stroke();
      drawBadgeDot(ctx, 82, 26 + dy, 7, pal.danger, pal.outline, 1.5);
      return { flapTip: [50, 54 + dy], center: [50, 51 + dy], badge: [82, 26 + dy], bottomEdge: [50, 78 + dy] };
    };

    SPRITES['globe'] = function(ctx, pal, t, _pose, low, lw) {
      var phase = Math.cos(t * 1.4);
      drawBadgeDot(ctx, 50, 50, 38, makeToneFill(ctx, pal.secondaryHi, pal.secondaryLo, 14, 14, 86, 86, low), pal.outline, lw);
      ctx.strokeStyle = rgbaFn(pal.text, 0.72);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(50, 50, Math.max(4, Math.abs(phase) * 24), 38, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(14, 40); ctx.lineTo(86, 40);
      ctx.moveTo(14, 60); ctx.lineTo(86, 60);
      ctx.stroke();
      return { center: [50, 50], northPole: [50, 12], southPole: [50, 88], eastRim: [88, 50], westRim: [12, 50] };
    };

    SPRITES['book'] = function(ctx, pal, t, _pose, low, lw) {
      var sway = Math.sin(t * 2.5) * 2;
      // Cover backing
      composePanel(ctx, 10, 20, 80, 62, 5, {
        fill: pal.primaryLo, stroke: pal.outline, lineWidth: lw
      });
      // Left & right pages
      rrFn(ctx, 14, 24, 34, 53, 3);
      ctx.fillStyle = makeToneFill(ctx, pal.text, pal.surfaceHi, 14, 24, 48, 77, low);
      ctx.fill();
      rrFn(ctx, 52, 24, 34, 53, 3);
      ctx.fill();
      // Spine & page lines
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(50, 22); ctx.lineTo(50, 78); ctx.stroke();
      ctx.fillStyle = rgbaFn(pal.muted, 0.7);
      for (var l = 0; l < 3; l++) {
        ctx.fillRect(19, 34 + l * 10, 22, 3);
        ctx.fillRect(57, 34 + l * 10, 22, 3);
      }
      // Bookmark ribbon
      ctx.fillStyle = pal.danger;
      ctx.beginPath();
      ctx.moveTo(64, 24); ctx.lineTo(72, 24); ctx.lineTo(72, 68);
      ctx.lineTo(68 + sway, 62); ctx.lineTo(64, 68); ctx.closePath();
      ctx.fill();
      return { spine: [50, 50], leftPage: [31, 50], rightPage: [69, 50], bookmark: [68 + sway, 64] };
    };

    SPRITES['character'] = function(ctx, pal, t, pose, low, lw) {
      var pName = typeof pose === 'string' ? pose.toLowerCase() : 'idle';
      var breath = Math.sin(t * 2.8) * 1.4;
      if (!low) drawShadowEllipse(ctx, 50, 92, 20, 4, 0.25);
      // Legs
      composeCapsule(ctx, 43, 66, 41, 88, 4.5, pal.pants, pal.outline, lw);
      composeCapsule(ctx, 57, 66, 59, 88, 4.5, pal.pants, pal.outline, lw);
      // Torso
      ctx.fillStyle = makeToneFill(ctx, pal.shirt, mixFn(pal.shirt, '#000000', 0.28), 35, 39, 65, 68, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      rrFn(ctx, 36, 39 + breath, 28, 30, 8);
      ctx.fill(); ctx.stroke();
      // Arms driven by pose
      var rHandX = 76, rHandY = 56 + breath;
      var lHandX = 24, lHandY = 56 + breath;
      if (pName === 'point') {
        rHandX = 85; rHandY = 39 + breath;
      } else if (pName === 'celebrate') {
        rHandX = 78; rHandY = 22 + breath;
        lHandX = 22; lHandY = 22 + breath;
      } else if (pName === 'worry') {
        rHandX = 63; rHandY = 33 + breath;
        lHandX = 37; lHandY = 33 + breath;
      } else {
        rHandY += Math.sin(t * 3.0) * 2.5;
      }
      composeCapsule(ctx, 38, 45 + breath, lHandX, lHandY, 3.8, pal.skin, pal.outline, lw * 0.9);
      composeCapsule(ctx, 62, 45 + breath, rHandX, rHandY, 3.8, pal.skin, pal.outline, lw * 0.9);
      // Head & Hair
      drawBadgeDot(ctx, 50, 24 + breath, 12.5, pal.skin, pal.outline, lw);
      ctx.fillStyle = pal.hair;
      ctx.beginPath();
      ctx.arc(50, 21 + breath, 12.6, Math.PI * 0.92, Math.PI * 2.08);
      ctx.closePath();
      ctx.fill();
      return {
        head: [50, 24 + breath], handPoint: [rHandX, rHandY],
        torso: [50, 52 + breath], leftHand: [lHandX, lHandY], rightHand: [rHandX, rHandY], feet: [50, 88]
      };
    };

    SPRITES['people-group'] = function(ctx, pal, t, _pose, _low, lw) {
      var offsets = [[26, 56, 0.78, 0], [74, 56, 0.78, 1.4], [50, 48, 0.94, 0.7]];
      var cols = [pal.secondary, pal.primaryLo, pal.primary];
      for (var i = 0; i < offsets.length; i++) {
        var ox = offsets[i][0], oy = offsets[i][1], sc = offsets[i][2], ph = offsets[i][3];
        var b = Math.sin(t * 2.6 + ph) * 1.2;
        ctx.fillStyle = cols[i];
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = lw;
        rrFn(ctx, ox - 14 * sc, oy + b, 28 * sc, 28 * sc, 8 * sc);
        ctx.fill(); ctx.stroke();
        drawBadgeDot(ctx, ox, oy - 12 * sc + b, 10 * sc, pal.skin, pal.outline, lw);
      }
      return { leaderHead: [50, 36], leftPerson: [26, 46], rightPerson: [74, 46], center: [50, 54] };
    };

    SPRITES['cow'] = function(ctx, pal, t, _pose, low, lw) {
      var nod = Math.sin(t * 2.2) * 1.4;
      var swish = Math.sin(t * 4.5) * 4;
      if (!low) drawShadowEllipse(ctx, 50, 84, 30, 4, 0.22);
      // Tail
      ctx.strokeStyle = pal.outline; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(21, 50); ctx.quadraticCurveTo(11, 58, 13 + swish * 0.5, 68); ctx.stroke();
      // Legs
      composeCapsule(ctx, 30, 66, 30, 81, 3.2, pal.text, pal.outline, lw * 0.8);
      composeCapsule(ctx, 42, 66, 42, 81, 3.2, pal.text, pal.outline, lw * 0.8);
      composeCapsule(ctx, 58, 66, 58, 81, 3.2, pal.text, pal.outline, lw * 0.8);
      composeCapsule(ctx, 68, 66, 68, 81, 3.2, pal.text, pal.outline, lw * 0.8);
      // Body
      rrFn(ctx, 21, 38, 52, 32, 12);
      ctx.fillStyle = makeToneFill(ctx, pal.text, pal.surfaceHi, 21, 38, 73, 70, low);
      ctx.strokeStyle = pal.outline; ctx.lineWidth = lw;
      ctx.fill(); ctx.stroke();
      // Spots
      drawBadgeDot(ctx, 36, 50, 6.5, pal.surfaceLo);
      drawBadgeDot(ctx, 52, 57, 5, pal.surfaceLo);
      // Head & horns
      drawBadgeDot(ctx, 76, 42 + nod, 12, pal.text, pal.outline, lw);
      composeCapsule(ctx, 69, 30 + nod, 67, 23 + nod, 2, pal.primary);
      composeCapsule(ctx, 82, 30 + nod, 84, 23 + nod, 2, pal.primary);
      drawBadgeDot(ctx, 79, 46 + nod, 6, pal.skin);
      // Bell
      drawBadgeDot(ctx, 68, 56 + nod * 0.5, 3.5, pal.primary, pal.outline, 1.2);
      return { head: [76, 42 + nod], ear: [65, 35 + nod], bell: [68, 56], back: [47, 38], tail: [13, 68], hooves: [50, 82] };
    };

    SPRITES['bird'] = function(ctx, pal, t, _pose, low, lw) {
      var flap = Math.sin(t * 7.0) * 10;
      // Body
      ctx.fillStyle = makeToneFill(ctx, pal.secondaryHi, pal.secondaryLo, 24, 38, 76, 64, low);
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.ellipse(48, 54, 24, 15, -0.15, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      // Tail
      ctx.fillStyle = pal.primaryLo;
      ctx.beginPath();
      ctx.moveTo(26, 56); ctx.lineTo(10, 48); ctx.lineTo(14, 62); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Flapping wing
      ctx.fillStyle = pal.primary;
      ctx.beginPath();
      ctx.moveTo(39, 50); ctx.quadraticCurveTo(47, 26 + flap, 60, 45); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Beak & eye
      ctx.fillStyle = pal.warn;
      ctx.beginPath(); ctx.moveTo(70, 47); ctx.lineTo(84, 51); ctx.lineTo(70, 56); ctx.closePath(); ctx.fill();
      drawBadgeDot(ctx, 64, 48, 2.5, pal.bg);
      return { beak: [84, 51], eye: [64, 48], wingTip: [49, 32 + flap], tail: [10, 54], chest: [56, 62] };
    };

    SPRITES['cat'] = function(ctx, pal, t, _pose, low, lw) {
      var tailSway = Math.sin(t * 3.0) * 6;
      // Tail
      ctx.strokeStyle = pal.primaryLo;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(64, 78); ctx.quadraticCurveTo(86, 70, 80 + tailSway, 50);
      ctx.stroke();
      // Seated body
      rrFn(ctx, 32, 46, 34, 40, 14);
      ctx.fillStyle = makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 32, 46, 66, 86, low);
      ctx.strokeStyle = pal.outline; ctx.lineWidth = lw;
      ctx.fill(); ctx.stroke();
      // Ears
      ctx.beginPath();
      ctx.moveTo(33, 30); ctx.lineTo(31, 14); ctx.lineTo(44, 24); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(67, 30); ctx.lineTo(69, 14); ctx.lineTo(56, 24); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Head
      drawBadgeDot(ctx, 50, 35, 16, pal.primary, pal.outline, lw);
      drawBadgeDot(ctx, 44, 34, 2.5, pal.bg);
      drawBadgeDot(ctx, 56, 34, 2.5, pal.bg);
      drawBadgeDot(ctx, 50, 39, 2.3, pal.danger);
      return { head: [50, 35], nose: [50, 39], leftEar: [32, 16], rightEar: [68, 16], tailTip: [80 + tailSway, 50] };
    };

    SPRITES['dog'] = function(ctx, pal, t, _pose, low, lw) {
      var wag = Math.sin(t * 8.0) * 6;
      if (!low) drawShadowEllipse(ctx, 48, 84, 28, 4, 0.22);
      // Tail
      composeCapsule(ctx, 24, 54, 15, 42 + wag * 0.4, 3, pal.primaryLo, pal.outline, lw * 0.8);
      // Legs
      composeCapsule(ctx, 32, 66, 32, 81, 3.2, pal.primary, pal.outline, lw * 0.8);
      composeCapsule(ctx, 58, 66, 58, 81, 3.2, pal.primary, pal.outline, lw * 0.8);
      // Body
      rrFn(ctx, 24, 44, 42, 26, 10);
      ctx.fillStyle = makeToneFill(ctx, pal.primaryHi, pal.primaryLo, 24, 44, 66, 70, low);
      ctx.strokeStyle = pal.outline; ctx.lineWidth = lw;
      ctx.fill(); ctx.stroke();
      // Head & Ear
      drawBadgeDot(ctx, 68, 38, 14, pal.primary, pal.outline, lw);
      rrFn(ctx, 55, 34, 9, 16, 4); ctx.fillStyle = pal.surfaceLo; ctx.fill(); ctx.stroke();
      drawBadgeDot(ctx, 81, 39, 3.5, pal.bg);
      drawBadgeDot(ctx, 66, 51, 3.2, pal.secondary);
      return { nose: [81, 39], collar: [64, 50], ear: [59, 42], back: [44, 44], tailTip: [15, 42 + wag * 0.4] };
    };

    SPRITES['fish'] = function(ctx, pal, t, _pose, low, lw) {
      var swim = Math.sin(t * 5.0) * 4;
      // Tail fin
      ctx.fillStyle = pal.primary;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(28, 50); ctx.lineTo(10, 34 + swim); ctx.lineTo(10, 66 + swim); ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Body
      ctx.fillStyle = makeToneFill(ctx, pal.secondaryHi, pal.secondaryLo, 24, 30, 84, 70, low);
      ctx.beginPath();
      ctx.ellipse(54, 50, 29, 19, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      // Eye + bubble
      drawBadgeDot(ctx, 70, 46, 3.2, pal.text, pal.bg, 1.5);
      var bubY = 38 - ((t * 18) % 24);
      drawBadgeDot(ctx, 87, bubY, 2.5, rgbaFn(pal.secondaryHi, 0.7));
      return { mouth: [83, 52], eye: [70, 46], dorsalFin: [54, 31], tailFin: [12, 50 + swim] };
    };

    SPRITES['tree'] = function(ctx, pal, t, _pose, low, lw) {
      var sway = Math.sin(t * 1.9) * 2.2;
      if (!low) drawShadowEllipse(ctx, 50, 90, 22, 4, 0.25);
      // Trunk
      composeCapsule(ctx, 50, 56, 50, 86, 5.5, '#78350F', pal.outline, lw);
      // Layered foliage
      drawBadgeDot(ctx, 35 + sway * 0.6, 50, 18, mixFn(pal.success, '#000000', 0.2), pal.outline, lw);
      drawBadgeDot(ctx, 65 + sway * 0.6, 50, 18, mixFn(pal.success, '#000000', 0.2), pal.outline, lw);
      drawBadgeDot(ctx, 50 + sway, 33, 22, makeToneFill(ctx, pal.success, mixFn(pal.success, '#000000', 0.25), 28, 12, 72, 55, low), pal.outline, lw);
      return { canopyTop: [50 + sway, 11], canopyCenter: [50 + sway, 38], trunk: [50, 72], base: [50, 88] };
    };

    SPRITES['sun'] = function(ctx, pal, t, _pose, low, lw) {
      var rot = t * 0.55;
      var pulse = 1 + Math.sin(t * 2.8) * 0.04;
      ctx.save();
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      for (var i = 0; i < 8; i++) {
        var a = rot + (i * Math.PI * 2) / 8;
        ctx.beginPath();
        ctx.moveTo(50 + Math.cos(a) * 29, 50 + Math.sin(a) * 29);
        ctx.lineTo(50 + Math.cos(a) * 41, 50 + Math.sin(a) * 41);
        ctx.stroke();
      }
      drawBadgeDot(ctx, 50, 50, 21 * pulse, makeToneFill(ctx, pal.primaryHi, pal.warn, 28, 28, 72, 72, low), pal.outline, lw);
      ctx.restore();
      return { center: [50, 50], topRay: [50, 9], rightRay: [91, 50], bottomRay: [50, 91], leftRay: [9, 50] };
    };

    function drawCustomSpecSprite(ctx, spec, pal, t, low, lw, sb) {
      var pulse = 1 + Math.sin(t * 2.2) * 0.015;
      ctx.save();
      ctx.translate(50, 50); ctx.scale(pulse, pulse); ctx.translate(-50, -50);
      var layers = Array.isArray(spec.layers) ? spec.layers : [];
      for (var i = 0; i < layers.length; i++) {
        var ly = layers[i];
        if (!ly || typeof ly.path !== 'string') continue;
        var fillStyle = null;
        if (typeof ly.fill === 'string' && isSafeColor(ly.fill)) {
          fillStyle = ly.fill;
        } else if (ly.fill && typeof ly.fill === 'object' && ly.fill.type === 'linear' && Array.isArray(ly.fill.stops) && ly.fill.stops.length >= 2) {
          var s0 = isSafeColor(ly.fill.stops[0]) ? ly.fill.stops[0] : pal.primary;
          var s1 = isSafeColor(ly.fill.stops[1]) ? ly.fill.stops[1] : pal.secondary;
          fillStyle = makeToneFill(ctx, s0, s1, Number(ly.fill.x1) || 0, Number(ly.fill.y1) || 0, Number(ly.fill.x2) || 100, Number(ly.fill.y2) || 100, low);
        }
        var strokeStyle = isSafeColor(ly.stroke) ? ly.stroke : null;
        var layerLw = typeof ly.strokeWidth === 'number' ? ly.strokeWidth : lw;
        var layerAlpha = typeof ly.opacity === 'number' ? ly.opacity : 1;
        drawSvgPath(ctx, 'custom_' + spec.id + '_' + i, sb, ly.path, fillStyle, strokeStyle, layerLw, layerAlpha);
      }
      ctx.restore();
      return spec.anchors || { center: [50, 50] };
    }

    function has(rawId) {
      var norm = normalizeId(rawId);
      return Boolean(norm && (CATALOG_BY_ID[norm] || customSpecs[norm]));
    }

    function registerCustomSpecs(specsMap) {
      customSpecs = {};
      if (!specsMap || typeof specsMap !== 'object') return 0;
      var count = 0;
      var keys = Object.keys(specsMap);
      for (var i = 0; i < keys.length; i++) {
        var id = keys[i];
        var spec = specsMap[id];
        if (!spec || typeof spec !== 'object' || !Array.isArray(spec.layers) || spec.layers.length === 0 || spec.layers.length > 16) continue;
        var validLayers = true;
        for (var j = 0; j < spec.layers.length; j++) {
          if (!spec.layers[j] || !parseSvgPath(spec.layers[j].path)) {
            validLayers = false;
            break;
          }
        }
        if (!validLayers) continue;
        customSpecs[id] = {
          id: id,
          aspect: typeof spec.aspect === 'number' && spec.aspect > 0.25 && spec.aspect < 3.5 ? spec.aspect : 1,
          layers: spec.layers,
          anchors: spec.anchors && typeof spec.anchors === 'object' ? spec.anchors : { center: { x: 50, y: 50 } }
        };
        count += 1;
      }
      return count;
    }

    function draw(ctx, rawId, opts) {
      var o = opts && typeof opts === 'object' ? opts : {};
      var cx = typeof o.x === 'number' && Number.isFinite(o.x) ? o.x : 0;
      var cy = typeof o.y === 'number' && Number.isFinite(o.y) ? o.y : 0;
      var size = clampFn(typeof o.size === 'number' && Number.isFinite(o.size) ? o.size : 100, 12, 2000);
      var t = typeof o.t === 'number' && Number.isFinite(o.t) ? o.t : 0;
      var flip = Boolean(o.flip);
      var low = o.lowDetail !== undefined ? Boolean(o.lowDetail) : defaultLowEnd;
      var showShadow = o.shadow !== undefined ? Boolean(o.shadow) : !low;
      var alpha = typeof o.alpha === 'number' && Number.isFinite(o.alpha) ? clampFn(o.alpha, 0, 1) : 1;
      var normId = normalizeId(rawId);

      var catEntry = CATALOG_BY_ID[normId];
      var customEntry = customSpecs[normId];
      var aspect = catEntry ? catEntry.aspect : (customEntry ? customEntry.aspect : 1);
      var boxW = aspect >= 1 ? size : size * aspect;
      var boxH = aspect >= 1 ? size / aspect : size;
      var bounds = {
        x: cx - boxW * 0.5,
        y: cy - boxH * 0.5,
        w: boxW,
        h: boxH,
        cx: cx,
        cy: cy
      };

      var pal = resolveTheme(o.colors);
      var u = size / 100;
      var sb = Math.max(16, Math.round(size / 16) * 16);
      var localLw = clampFn(1.85, 1.2, 2.8);

      ctx.save();
      ctx.globalAlpha *= alpha;
      if (showShadow && !low && catEntry && !/cloud|sun|bird|fish|rocket/.test(normId)) {
        drawShadowEllipse(ctx, cx, bounds.y + bounds.h * 0.94, boxW * 0.34, Math.max(2.5, size * 0.032), 0.22);
      }
      ctx.translate(cx, cy);
      if (flip) ctx.scale(-1, 1);
      ctx.scale(u, u);
      ctx.translate(-50, -50);

      var rawAnchors = { center: [50, 50] };
      if (catEntry && SPRITES[normId]) {
        rawAnchors = SPRITES[normId](ctx, pal, t, o.pose, low, localLw, sb) || rawAnchors;
      } else if (customEntry) {
        rawAnchors = drawCustomSpecSprite(ctx, customEntry, pal, t, low, localLw, sb) || rawAnchors;
      } else {
        // Safe crisp emblem fallback if called dynamically with unknown ID
        drawBadgeDot(ctx, 50, 50, 34, pal.surfaceHi, pal.primary, localLw * 1.4);
        polyFn(ctx, 50, 50, 16, 6, t * 0.5);
        ctx.fillStyle = pal.primary; ctx.fill();
      }
      ctx.restore();

      var worldAnchors = {};
      var aKeys = Object.keys(rawAnchors);
      for (var k = 0; k < aKeys.length; k++) {
        var ak = aKeys[k];
        var pt = rawAnchors[ak];
        var nx = Array.isArray(pt) ? pt[0] : (pt && typeof pt.x === 'number' ? pt.x : 50);
        var ny = Array.isArray(pt) ? pt[1] : (pt && typeof pt.y === 'number' ? pt.y : 50);
        var mx = flip ? (100 - nx) : nx;
        worldAnchors[ak] = {
          x: cx + (mx - 50) * u,
          y: cy + (ny - 50) * u
        };
      }

      return { bounds: bounds, anchors: worldAnchors };
    }

    var composeObj = {
      capsule: composeCapsule,
      wheel: composeWheel,
      gear: composeGear,
      cloud: composeCloud,
      bubble: composeBubble,
      panel: composePanel,
      arrowCurve: composeArrowCurve,
      path: composePath
    };
    composeObj['arrow-curve'] = composeArrowCurve;

    return {
      draw: draw,
      has: has,
      catalog: CATALOG_LIST,
      compose: composeObj,
      setDefaultPalette: function(pal) {
        if (Array.isArray(pal) && pal.length >= 2) {
          defaultPalette = pal.slice(0, 6);
        }
      },
      setLowEnd: function(v) {
        defaultLowEnd = Boolean(v);
      },
      registerCustomSpecs: registerCustomSpecs
    };
  }
`;
