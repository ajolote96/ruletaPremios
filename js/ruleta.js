/**
 * ruleta.js · Página 1 (TABLET): la ruleta.
 *
 * Flujo:
 *  1. Polling a api/estado.php cada POLL_MS → premios, ronda activa, historial.
 *  2. GIRAR (botón / ENTER / ESPACIO): se guarda la ronda
 *     "pendiente" con api/girar.php y la ruleta GIRA SIN PARAR (resultado sin decidir).
 *  3. Cuando el operador decide (premio o sin premio), el polling lo detecta y
 *     la ruleta frena 4–6 s en el número de ese premio (o en una casilla sin premio) y
 *     muestra número + premio con confeti.
 *  4. Mientras la ronda está "pendiente" no se puede girar de nuevo.
 */
(() => {
  'use strict';

  const API = 'api/';
  // Versión de este código (?v=N del <script>); si el servidor publica otra, la página se recarga sola
  const MI_VERSION = ((document.currentScript && document.currentScript.src.match(/[?&]v=(\d+)/)) || [])[1] || '';
  const POLL_MS = 1200;
  const TWO_PI = Math.PI * 2;
  const COLORES = ['#c1121f', '#0b7a6e', '#1d4ed8', '#c2410c', '#6d28d9'];
  const COLOR_VACIO = '#3b4261';   // casillas sin premio

  const $ = (id) => document.getElementById(id);
  const el = {
    stage: $('stage'), wrap: $('wheelWrap'), canvas: $('wheel'), confetti: $('confetti'),
    overlay: $('overlay'), resLabel: $('resLabel'), resNum: $('resNum'), resPremio: $('resPremio'),
    resDesc: $('resDesc'), resGanador: $('resGanador'), resMsg: $('resMsg'), btn: $('btnGirar'), msg: $('msg'), conn: $('conn'),
    histList: $('histList'), histVacio: $('histVacio'),
  };
  const ctx = el.canvas.getContext('2d');

  const S = {
    premios: [],        // [{id, numero, nombre, ...}] ordenados por número
    premiosSig: '',     // firma para saber si cambió la lista
    segs: [],           // segmentos dibujados: [{vacio, numero}] (premios + casillas sin premio)
    estado: null,       // última respuesta del servidor
    busy: false,        // true durante el giro y el guardado (bloquea nuevas pulsaciones)
    rotation: 0,        // ángulo actual de la ruleta (radianes)
    size: 300, dpr: 1,
    shownKey: null,     // "<ronda>:<estado>" mostrado en el overlay
    first: true,
    spinRound: null,    // id de la ronda mientras la ruleta gira esperando la asignación
    stopData: null,     // estado recibido que ordena frenar
    velActual: 0,
    reqSeq: 0, appliedSeq: 0, // evita aplicar respuestas viejas
  };

  /* ---------------------------------------------------------------- API */
  async function api(path, options) {
    const res = await fetch(API + path, Object.assign({ cache: 'no-store' }, options));
    let data = null;
    try { data = await res.json(); } catch (_) { /* respuesta sin JSON */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('Error ' + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ------------------------------------------------------------ Dibujo */
  function mod(a, n) { return ((a % n) + n) % n; }

  function resize() {
    const r = el.stage.getBoundingClientRect();
    S.size = Math.max(200, Math.floor(Math.min(r.width, r.height) - 8));
    S.dpr = Math.min(window.devicePixelRatio || 1, 3);
    el.wrap.style.setProperty('--size', S.size + 'px');
    el.canvas.style.width = el.canvas.style.height = S.size + 'px';
    el.canvas.width = el.canvas.height = Math.round(S.size * S.dpr);
    el.confetti.width = Math.round(r.width * S.dpr);
    el.confetti.height = Math.round(r.height * S.dpr);
    drawWheel();
  }

  function drawWheel() {
    const s = S.size, c = s / 2, R = c - s * 0.035, n = S.segs.length;
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, s, s);

    // Aro exterior
    ctx.beginPath(); ctx.arc(c, c, R + s * 0.028, 0, TWO_PI);
    ctx.fillStyle = '#ffd23f'; ctx.fill();

    if (n === 0) {
      ctx.beginPath(); ctx.arc(c, c, R, 0, TWO_PI);
      ctx.fillStyle = '#2a3354'; ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '700 ' + Math.round(s * 0.05) + 'px system-ui, sans-serif';
      ctx.fillText('Sin premios cargados', c, c);
      return;
    }

    const seg = TWO_PI / n;
    // Segmentos (el segmento i queda centrado en rotation + (i+0.5)*seg, medido desde arriba)
    for (let i = 0; i < n; i++) {
      const a0 = S.rotation + i * seg - Math.PI / 2;
      let color = i % COLORES.length;
      if (i === n - 1 && n > 1 && color === 0) color = 2; // el último no repite el color del primero
      ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, R, a0, a0 + seg); ctx.closePath();
      ctx.fillStyle = S.segs[i].vacio ? COLOR_VACIO : COLORES[color]; ctx.fill();
      ctx.lineWidth = Math.max(2, s * 0.005); ctx.strokeStyle = '#fff'; ctx.stroke();
    }

    // Números
    const fs = Math.max(12, Math.min(R * 0.14, (TWO_PI * R * 0.8 / n) * 0.62));
    // Leyenda "NO PREMIO" (a lo largo del radio; más pequeña para que quepa)
    const fsV = Math.max(9, Math.min(fs * 0.6, R * 0.075));
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (let i = 0; i < n; i++) {
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(S.rotation + (i + 0.5) * seg - Math.PI / 2);
      const vacio = S.segs[i].vacio;
      const f = vacio ? fsV : fs;
      ctx.font = '800 ' + f + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
      const txt = vacio ? 'NO PREMIO' : String(S.segs[i].numero);
      ctx.lineWidth = f * 0.2; ctx.strokeStyle = 'rgba(0,0,0,.55)';
      ctx.strokeText(txt, R * 0.93, 0, R * 0.78);
      ctx.fillStyle = '#fff'; ctx.fillText(txt, R * 0.93, 0, R * 0.78);
      ctx.restore();
    }

    // Centro
    ctx.beginPath(); ctx.arc(c, c, R * 0.13, 0, TWO_PI);
    ctx.fillStyle = '#0b1020'; ctx.fill();
    ctx.lineWidth = s * 0.012; ctx.strokeStyle = '#ffd23f'; ctx.stroke();
  }

  const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);

  function animateTo(target, ms) {
    return new Promise((resolve) => {
      const from = S.rotation, t0 = performance.now();
      (function frame(now) {
        const t = Math.min(1, (now - t0) / ms);
        S.rotation = from + (target - from) * easeOutQuart(t);
        drawWheel();
        if (t < 1) requestAnimationFrame(frame); else resolve();
      })(t0);
    });
  }

  /** Ángulo de reposo para que el segmento `idx` quede bajo el puntero (arriba). */
  function angleFor(idx, jitter) {
    const seg = TWO_PI / S.segs.length;
    return mod(-((idx + 0.5) * seg) + (jitter || 0), TWO_PI);
  }

  /**
   * Segmentos de la ruleta: los premios (por número) + N casillas "sin premio"
   * repartidas a intervalos regulares (N viene de config.segmentos_sin_premio).
   */
  function construirSegmentos(premios, vacios) {
    const segs = premios.map((p) => ({ vacio: false, numero: p.numero }));
    if (!segs.length) return segs;
    const total = segs.length;
    for (let k = 0; k < vacios; k++) {
      const pos = Math.floor(((k + 1) * total) / (vacios + 1)) + k; // +k: compensa los ya insertados
      segs.splice(pos, 0, { vacio: true, numero: null });
    }
    return segs;
  }

  /* ------------------------------------------------------------- Giro */
  async function girar() {
    if (S.busy) return;                       // evita el doble giro
    S.busy = true; updateUI();
    try {
      // Comprobación fresca contra el servidor: ¿hay una ronda pendiente?
      const fresh = await fetchEstado();
      if (!fresh.premios.length) { return; }
      if (fresh.estado === 'pendiente') { return; }

      el.overlay.classList.add('hidden');
      // 1) Se registra la ronda "pendiente" en MySQL (el operador decide el resultado desde su teléfono)
      el.msg.textContent = '';
      const ronda = await guardar({});
      if (!ronda) return;

      // 2) La ruleta gira sin parar hasta que el operador decida (premio o sin premio)
      S.spinRound = ronda.ronda_activa; S.stopData = null;
      await girarHastaAsignar();

      // 3) Frena (4–6 s) en el segmento que corresponde a la decisión y muestra el resultado
      const seg = TWO_PI / S.segs.length;
      const estadoFinal = S.stopData;
      S.spinRound = null; S.stopData = null;
      await frenarEn(elegirSegmento(estadoFinal), (Math.random() - 0.5) * seg * 0.7);
      applyState(estadoFinal, ++S.reqSeq, true);
    } catch (e) {
      el.msg.textContent = 'Error: ' + e.message;
    } finally {
      S.spinRound = null; S.stopData = null;
      S.busy = false; updateUI();
    }
  }

  /** Segmento donde debe frenar: el del premio asignado, una casilla sin premio, o cualquiera si se descartó. */
  function elegirSegmento(s) {
    const todos = S.segs.map((_, i) => i);
    let cand = [];
    if (s && s.estado === 'asignado') {
      cand = s.sin_premio
        ? todos.filter((i) => S.segs[i].vacio)
        : todos.filter((i) => !S.segs[i].vacio && S.segs[i].numero === s.numero_ganador);
    }
    if (!cand.length) cand = todos;
    return cand[Math.floor(Math.random() * cand.length)];
  }

  const VEL_MAX = 0.014;  // rad/ms (≈ 2,2 vueltas por segundo)
  const ACEL = 0.000014;   // rad/ms² (alcanza la velocidad máxima en 1 s)

  /** Gira a velocidad constante hasta que el polling detecte que la ronda dejó de estar pendiente. */
  function girarHastaAsignar() {
    return new Promise((resolve) => {
      let vel = 0, last = performance.now();
      requestAnimationFrame(function frame(now) {
        const dt = Math.min(64, now - last); last = now;
        vel = Math.min(VEL_MAX, vel + ACEL * dt);
        S.rotation += vel * dt;
        drawWheel();
        S.velActual = vel;
        // Solo se frena cuando ya va a velocidad máxima (así el frenado dura 4–6 s)
        if (S.stopData && vel >= VEL_MAX) resolve(); else requestAnimationFrame(frame);
      });
    });
  }

  /** Desaceleración suave que termina con el segmento `idx` bajo el puntero. */
  function frenarEn(idx, jitter) {
    const v0 = S.velActual || VEL_MAX;
    const desired = angleFor(idx, jitter);
    let delta = mod(desired - mod(S.rotation, TWO_PI), TWO_PI);
    while (delta < v0 * 1000) delta += TWO_PI;       // distancia mínima ≈ 4 s a la velocidad actual
    const duracion = 4 * delta / v0;                  // la velocidad inicial coincide con la del giro
    return animateTo(S.rotation + delta, duracion);
  }

  /** Guarda el resultado; reintenta mientras haya problemas de red. */
  async function guardar(cuerpo) {
    for (;;) {
      try {
        const seq = ++S.reqSeq;
        const data = await api('girar.php', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cuerpo),
        });
        S.appliedSeq = Math.max(S.appliedSeq, seq);
        S.estado = data;                      // sin repintar el resultado: la ruleta va a girar
        return data;
      } catch (e) {
        if (e.status === 409) { // otro dispositivo ya dejó una ronda pendiente
          applyState(await fetchEstado(), ++S.reqSeq, true);
          return null;
        }
        if (e.status && e.status < 500) { // error de datos: no tiene sentido reintentar
          el.msg.textContent = 'Error al guardar: ' + e.message;
          return null;
        }
        el.msg.textContent = 'Guardando resultado… reintentando';
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }

  /* ------------------------------------------------------- Estado / UI */
  async function fetchEstado() {
    const seq = ++S.reqSeq;
    const data = await api('estado.php');
    applyState(data, seq, true);
    return data;
  }

  /** Aplica un estado del servidor. `force` ignora el bloqueo por giro en curso. */
  function applyState(s, seq, force) {
    if (seq < S.appliedSeq) return;           // respuesta más vieja que una ya aplicada
    // Se publicó una versión nueva de la web: recargar (nunca a mitad de un giro)
    if (s.version_app && MI_VERSION && s.version_app !== MI_VERSION && !S.busy) { location.reload(); return; }
    if (S.busy && !force) return;             // no tocar la pantalla durante el giro
    S.appliedSeq = seq;
    S.estado = s;

    const sig = JSON.stringify([s.segmentos_sin_premio, s.premios.map((p) => [p.id, p.numero])]);
    if (sig !== S.premiosSig) {
      S.premiosSig = sig; S.premios = s.premios;
      S.segs = construirSegmentos(s.premios, s.segmentos_sin_premio || 0);
      drawWheel();
    }
    renderHistorial(s.historial);
    if (!S.busy || force) renderResultado(s);
    updateUI();
    S.first = false;
  }

  function renderHistorial(h) {
    el.histList.replaceChildren();
    el.histVacio.classList.toggle('hidden', h.length > 0);
    h.forEach((r) => {
      const li = document.createElement('li');
      const n = document.createElement('span'); n.className = 'h-num'; n.textContent = r.sin_premio ? '×' : r.numero_ganador;
      const t = document.createElement('span'); t.className = 'h-txt';
      t.textContent = r.premio_nombre;   // en la tablet solo el nombre del premio
      li.append(n, t);
      el.histList.append(li);
    });
  }

  function renderResultado(s) {
    if (!s.ronda_activa) {
      el.overlay.classList.add('hidden');
      S.shownKey = null;
      return;
    }
    const key = s.ronda_activa + ':' + s.estado;
    const asignado = s.estado === 'asignado' && s.premio_asignado;

    const sin = !!s.sin_premio;
    const confirmado = s.estado === 'asignado';
    const sinDecidir = s.estado === 'pendiente';   // (solo al recargar la página a mitad de una ronda)
    el.resNum.textContent = sin ? 'NO PREMIO' : (sinDecidir ? '…' : s.numero_ganador);
    el.resNum.classList.toggle('texto', sin);
    el.resLabel.textContent = sin || sinDecidir ? 'Resultado' : 'Número ganador';
    el.resPremio.classList.toggle('hidden', !asignado);
    // En la tablet NO se muestran la descripción del premio ni el nombre del ganador
    el.resDesc.classList.add('hidden');
    el.resGanador.classList.add('hidden');
    // Ronda sin premio: el mensaje se queda; con premio: se oculta al asignar
    el.resMsg.classList.toggle('hidden', sin ? false : !!asignado);
    if (sin) {
      el.resMsg.textContent = confirmado ? '¡Sigue participando!' : 'Esperando confirmación del operador…';
    } else {
      el.resMsg.textContent = 'Esperando asignación del premio…';
    }
    if (asignado) {
      el.resPremio.textContent = s.premio_asignado.nombre;
    }
    el.overlay.classList.remove('hidden');

    if (key !== S.shownKey) {
      const eraPendiente = S.shownKey === s.ronda_activa + ':pendiente';
      S.shownKey = key;
      if (asignado) {
        el.overlay.classList.remove('pop'); void el.overlay.offsetWidth; el.overlay.classList.add('pop');
        if (!S.first || eraPendiente) lanzarConfeti();
      }
      // Al recargar la página con una ronda activa, la ruleta queda mostrando el número ganador
      if (S.first && S.segs.length) {
        const idx = S.segs.findIndex((g) => s.sin_premio ? g.vacio : (!g.vacio && g.numero === s.numero_ganador));
        if (idx >= 0) { S.rotation = angleFor(idx); drawWheel(); }
      }
    }
  }

  function updateUI() {
    const s = S.estado;
    const pendiente = !!s && s.estado === 'pendiente';
    const sinPremios = !!s && s.premios.length === 0;
    el.btn.disabled = S.busy || pendiente || sinPremios || !s;
    if (S.busy) { /* el mensaje lo pone girar() */ }
    else if (!s) el.msg.textContent = 'Cargando premios…';
    else if (sinPremios) el.msg.textContent = 'No hay premios cargados. Impórtalos desde el panel del operador.';
    else if (pendiente) el.msg.textContent = 'Hay un premio pendiente de asignar.';
    else el.msg.textContent = 'Presiona GIRAR, ENTER o ESPACIO';
  }

  function setConn(ok) {
    el.conn.textContent = ok ? 'Ruleta' : 'Sin conexión';
    el.conn.classList.toggle('off', !ok);
  }

  /* ----------------------------------------------------------- Polling */
  async function poll() {
    try {
      const seq = ++S.reqSeq;
      const data = await api('estado.php');
      setConn(true);
      if (S.spinRound !== null) {
        // Girando sin parar: se frena cuando la ronda deja de estar pendiente (asignada o descartada)
        if (data.ronda_activa !== S.spinRound || data.estado !== 'pendiente') S.stopData = data;
      } else {
        applyState(data, seq, false);
      }
    } catch (_) {
      setConn(false);
    } finally {
      setTimeout(poll, POLL_MS);
    }
  }

  /* ------------------------------------------------------------ Confeti */
  function lanzarConfeti() {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cv = el.confetti, g = cv.getContext('2d');
    const W = cv.width, H = cv.height, k = S.dpr;
    const cols = ['#ffd23f', '#2ee59d', '#ff6b6b', '#4cc9f0', '#f72585', '#ffffff'];
    const parts = Array.from({ length: 160 }, () => ({
      x: Math.random() * W, y: -Math.random() * H * 0.4,
      vx: (Math.random() - 0.5) * 4 * k, vy: (2 + Math.random() * 5) * k,
      w: (8 + Math.random() * 8) * k, h: (5 + Math.random() * 6) * k,
      a: Math.random() * TWO_PI, va: (Math.random() - 0.5) * 0.3,
      c: cols[Math.floor(Math.random() * cols.length)],
    }));
    const t0 = performance.now();
    (function frame(now) {
      const t = now - t0;
      g.clearRect(0, 0, W, H);
      parts.forEach((p) => {
        p.x += p.vx; p.y += p.vy; p.vy += 0.05 * k; p.a += p.va;
        g.save(); g.translate(p.x, p.y); g.rotate(p.a);
        g.globalAlpha = Math.max(0, 1 - t / 4500);
        g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        g.restore();
      });
      if (t < 4500) requestAnimationFrame(frame); else g.clearRect(0, 0, W, H);
    })(t0);
  }

  /* ----------------------------------------------------------- Eventos */
  el.btn.addEventListener('click', girar);
  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') {
      e.preventDefault();
      girar();
    }
  });
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(el.stage);
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  resize();
  poll();
})();
