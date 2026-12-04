/**
 * operador.js · Página 2 (TELÉFONO): panel del organizador.
 *
 *  - Acceso con PIN (se guarda solo en sessionStorage y se envía en la cabecera X-PIN).
 *  - Polling a api/estado.php: número ganador, estado de la ronda y lista de premios.
 *  - ASIGNAR PREMIO / NUEVA RONDA / IMPORTAR CSV con validaciones y mensajes claros.
 */
(() => {
  'use strict';

  const API = 'api/';
  const POLL_MS = 1200;
  const CSV_MAX = 256 * 1024;
  const $ = (id) => document.getElementById(id);

  const el = {
    login: $('login'), loginForm: $('loginForm'), pinInput: $('pinInput'), loginError: $('loginError'),
    panel: $('panel'), numGanador: $('numGanador'), chipEstado: $('chipEstado'), conn: $('conn'),
    btnSalir: $('btnSalir'), btnNueva: $('btnNueva'), btnImportar: $('btnImportar'), fileCsv: $('fileCsv'),
    lista: $('premios'), vacio: $('vacio'), contador: $('contador'), toast: $('toast'),
    seleccion: $('seleccion'), btnAsignar: $('btnAsignar'),
    dlg: $('dlgImport'), dlgResumen: $('dlgResumen'), dlgErrores: $('dlgErrores'),
    chkReiniciar: $('chkReiniciar'), dlgCancelar: $('dlgCancelar'), dlgConfirmar: $('dlgConfirmar'),
  };

  const S = {
    pin: sessionStorage.getItem('ruleta_pin') || '',
    estado: null,
    sig: '',            // firma de la lista renderizada (evita re-render innecesario)
    seleccionId: null,  // id del premio elegido
    busy: false,
    pollTimer: null,
    reqSeq: 0, appliedSeq: 0,
    ultimaRonda: null,  // para vibrar cuando llega una ronda nueva
    csvTexto: '',
  };

  /* ---------------------------------------------------------------- API */
  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(API + path, {
      method, cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-PIN': S.pin },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* sin JSON */ }
    if (!res.ok) {
      if (res.status === 401) { cerrarSesion('PIN incorrecto o sesión vencida.'); }
      const err = new Error((data && data.error) || ('Error ' + res.status));
      err.status = res.status; err.data = data;
      throw err;
    }
    return data;
  }

  /* ------------------------------------------------------------ Mensajes */
  let toastTimer = null;
  function toast(texto, tipo) {
    el.toast.textContent = texto;
    el.toast.className = 'toast show ' + (tipo || 'ok');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.className = 'toast'; }, tipo === 'error' ? 6000 : 4000);
  }

  /* -------------------------------------------------------------- Acceso */
  async function entrar(pin) {
    S.pin = pin;
    try {
      await api('verificar_pin.php', { method: 'POST', body: {} });
    } catch (e) {
      S.pin = '';
      throw e;
    }
    sessionStorage.setItem('ruleta_pin', pin);
    el.login.classList.add('hidden');
    el.panel.classList.remove('hidden');
    iniciarPolling();
  }

  function cerrarSesion(mensaje) {
    sessionStorage.removeItem('ruleta_pin');
    S.pin = ''; S.estado = null; S.sig = ''; S.seleccionId = null;
    clearTimeout(S.pollTimer); S.pollTimer = null;
    el.panel.classList.add('hidden');
    el.login.classList.remove('hidden');
    el.loginError.textContent = mensaje || '';
    el.pinInput.value = '';
    el.pinInput.focus();
  }

  el.loginForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    el.loginError.textContent = '';
    const pin = el.pinInput.value.trim();
    if (!pin) { el.loginError.textContent = 'Escribe el PIN.'; return; }
    try { await entrar(pin); }
    catch (e) { el.loginError.textContent = e.status === 401 ? 'PIN incorrecto.' : e.message; }
  });
  el.btnSalir.addEventListener('click', () => cerrarSesion(''));

  /* ------------------------------------------------------------- Polling */
  function iniciarPolling() {
    clearTimeout(S.pollTimer);
    const tick = async () => {
      if (!S.pin) return;
      try {
        const seq = ++S.reqSeq;
        const data = await api('estado.php');
        setConn(true);
        aplicarEstado(data, seq);
      } catch (_) {
        setConn(false);
      }
      if (S.pin) S.pollTimer = setTimeout(tick, POLL_MS);
    };
    tick();
  }

  function setConn(ok) {
    el.conn.textContent = ok ? 'En línea' : 'Sin conexión';
    el.conn.classList.toggle('off', !ok);
  }

  /* -------------------------------------------------------------- Estado */
  function aplicarEstado(s, seq) {
    if (seq < S.appliedSeq) return;
    S.appliedSeq = seq;
    S.estado = s;

    // Cabecera
    el.numGanador.textContent = s.numero_ganador === null ? '—' : s.numero_ganador;
    const chip = el.chipEstado;
    if (s.estado === 'pendiente') { chip.textContent = 'PENDIENTE'; chip.className = 'chip chip-warn'; }
    else if (s.estado === 'asignado') { chip.textContent = 'ASIGNADO'; chip.className = 'chip chip-ok'; }
    else { chip.textContent = 'SIN RONDA'; chip.className = 'chip chip-neutral'; }

    // Aviso físico cuando llega una ronda nueva pendiente
    if (s.estado === 'pendiente' && s.ronda_activa !== S.ultimaRonda) {
      if (S.ultimaRonda !== null && navigator.vibrate) navigator.vibrate([200, 80, 200]);
    }
    S.ultimaRonda = s.ronda_activa;

    renderPremios(s.premios);
    actualizarBotones();
  }

  function renderPremios(premios) {
    const sig = JSON.stringify(premios);
    if (sig === S.sig) return;            // sin cambios: no tocar el DOM (conserva scroll y foco)
    S.sig = sig;

    // Si el premio elegido ya no está disponible, se deselecciona
    const elegido = premios.find((p) => p.id === S.seleccionId);
    if (!elegido || elegido.entregado) S.seleccionId = null;

    el.lista.replaceChildren(...premios.map(crearTarjeta));
    el.vacio.classList.toggle('hidden', premios.length > 0);
    const libres = premios.filter((p) => !p.entregado).length;
    el.contador.textContent = premios.length ? '(' + libres + ' de ' + premios.length + ' disponibles)' : '';
  }

  function crearTarjeta(p) {
    const li = document.createElement('li');
    li.className = 'premio ' + (p.entregado ? 'is-entregado' : 'is-disponible') +
                   (p.id === S.seleccionId ? ' is-selected' : '');
    li.dataset.id = p.id;

    const label = document.createElement('label');
    label.className = 'premio-card';

    const input = document.createElement('input');
    input.type = 'radio'; input.name = 'premio'; input.value = p.id;
    input.disabled = p.entregado; input.checked = p.id === S.seleccionId;
    input.setAttribute('aria-label', 'Premio ' + p.numero + ': ' + p.nombre + (p.entregado ? ' (entregado)' : ''));
    input.addEventListener('change', () => seleccionar(p.id));

    const num = document.createElement('span'); num.className = 'p-num'; num.textContent = p.numero;
    const info = document.createElement('span'); info.className = 'p-info';
    const nombre = document.createElement('strong'); nombre.className = 'p-nombre'; nombre.textContent = p.nombre;
    const desc = document.createElement('span'); desc.className = 'p-desc'; desc.textContent = p.descripcion;
    info.append(nombre, desc);

    const meta = document.createElement('span'); meta.className = 'p-meta';
    const estado = document.createElement('span');
    estado.className = 'chip ' + (p.entregado ? 'chip-off' : 'chip-ok');
    estado.textContent = p.entregado ? 'Entregado' : 'Disponible';
    const accion = document.createElement('span'); accion.className = 'p-accion';
    accion.textContent = p.entregado ? '—' : (p.id === S.seleccionId ? 'Elegido ✓' : 'Elegir');
    meta.append(estado, accion);

    label.append(input, num, info, meta);
    li.append(label);
    return li;
  }

  function seleccionar(id) {
    S.seleccionId = id;
    el.lista.querySelectorAll('.premio').forEach((li) => {
      const sel = Number(li.dataset.id) === id;
      li.classList.toggle('is-selected', sel);
      const acc = li.querySelector('.p-accion');
      if (acc && !li.classList.contains('is-entregado')) acc.textContent = sel ? 'Elegido ✓' : 'Elegir';
    });
    actualizarBotones();
  }

  function actualizarBotones() {
    const s = S.estado;
    const p = s && s.premios.find((x) => x.id === S.seleccionId);
    el.seleccion.textContent = p ? 'Seleccionado: N.º ' + p.numero + ' · ' + p.nombre : 'Selecciona un premio de la lista';
    const pendiente = !!s && s.estado === 'pendiente';
    el.btnAsignar.classList.toggle('is-inactive', !(pendiente && p));
    el.btnAsignar.disabled = S.busy;
    el.btnNueva.disabled = S.busy;
    el.btnImportar.disabled = S.busy;
  }

  /* ------------------------------------------------------------- Acciones */
  async function ejecutar(fn) {
    if (S.busy) return;
    S.busy = true; actualizarBotones();
    try { await fn(); }
    finally { S.busy = false; actualizarBotones(); }
  }

  el.btnAsignar.addEventListener('click', () => ejecutar(async () => {
    const s = S.estado;
    if (!s || s.estado !== 'pendiente') {
      return toast('No hay una ronda pendiente: la ruleta debe girar primero.', 'error');
    }
    const p = s.premios.find((x) => x.id === S.seleccionId);
    if (!p) return toast('Selecciona un premio de la lista.', 'error');
    if (p.entregado) return toast('El premio ' + p.numero + ' ya fue entregado.', 'error');

    try {
      const seq = ++S.reqSeq;
      const data = await api('asignar.php', { method: 'POST', body: { premio_id: p.id } });
      S.seleccionId = null;
      aplicarEstado(data, seq);
      toast('Premio asignado: N.º ' + p.numero + ' · ' + p.nombre, 'ok');
    } catch (e) {
      toast(e.message, 'error');
      try { aplicarEstado(await api('estado.php'), ++S.reqSeq); } catch (_) { /* sigue el polling */ }
    }
  }));

  el.btnNueva.addEventListener('click', () => ejecutar(async () => {
    if (S.estado && S.estado.estado === 'pendiente' &&
        !confirm('Hay un número sin premio asignado. ¿Descartarlo y preparar una nueva ronda?')) return;
    try {
      const seq = ++S.reqSeq;
      const data = await api('nueva_ronda.php', { method: 'POST', body: {} });
      S.seleccionId = null;
      aplicarEstado(data, seq);
      toast('Ruleta lista para el siguiente participante.', 'ok');
    } catch (e) { toast(e.message, 'error'); }
  }));

  /* ------------------------------------------------------- Importar CSV */
  /**
   * Parser CSV (coma o punto y coma, comillas, comillas dobles escapadas,
   * saltos \n \r\n \r y BOM). El servidor repite la validación.
   */
  function parseCSV(texto) {
    texto = texto.replace(/^﻿/, '');
    const primera = texto.split(/\r\n|\n|\r/).find((l) => l.trim() !== '') || '';
    const delim = primera.split(';').length > primera.split(',').length ? ';' : ',';
    const filas = [];
    let fila = [], campo = '', comillas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (comillas) {
        if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false; }
        else campo += c;
      } else if (c === '"' && campo === '') comillas = true;
      else if (c === delim) { fila.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && texto[i + 1] === '\n') i++;
        fila.push(campo); filas.push(fila); fila = []; campo = '';
      } else campo += c;
    }
    if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
    return filas;
  }

  /** Valida el CSV completo → { validas, rechazadas, errorGlobal } */
  function validarCSV(texto) {
    const quitaTildes = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    const filas = parseCSV(texto).filter((f, i) => i === 0 || f.some((c) => c.trim() !== ''));
    if (!filas.length) return { validas: [], rechazadas: [], errorGlobal: 'El archivo está vacío.' };

    const cab = filas[0].map((c) => quitaTildes(c.trim().toLowerCase()));
    if (cab.join('|') !== 'numero|nombre|descripcion') {
      return { validas: [], rechazadas: [], errorGlobal: 'Encabezado inválido. Debe ser exactamente: numero,nombre,descripcion' };
    }
    const validas = [], rechazadas = [], vistos = new Set();
    filas.slice(1).forEach((f, i) => {
      const n = i + 2; // fila 1 = encabezado
      const [num = '', nombre = '', desc = ''] = f.map((c) => c.trim());
      let motivo = null;
      if (f.length < 2) motivo = 'Faltan columnas (se esperan 3).';
      else if (f.length > 3) motivo = 'Sobran columnas: si el texto lleva comas, enciérralo entre comillas.';
      else if (!/^\d{1,2}$/.test(num) || Number(num) > 20) motivo = 'Número inválido o fuera de 0–20.';
      else if (vistos.has(Number(num))) motivo = 'Número duplicado.';
      else if (!nombre) motivo = 'El nombre está vacío.';
      else if (nombre.length > 100) motivo = 'El nombre supera 100 caracteres.';
      else if (desc.length > 255) motivo = 'La descripción supera 255 caracteres.';
      if (motivo) { rechazadas.push({ fila: n, motivo }); return; }
      vistos.add(Number(num));
      validas.push({ numero: Number(num), nombre, descripcion: desc });
    });
    return { validas, rechazadas, errorGlobal: null };
  }

  /** Lee el archivo como UTF-8; si no es válido (Excel ANSI) usa Windows-1252. */
  async function leerArchivo(file) {
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (_) { return new TextDecoder('windows-1252').decode(buf); }
  }

  function abrirDialogo() {
    if (typeof el.dlg.showModal === 'function') el.dlg.showModal(); else el.dlg.setAttribute('open', '');
  }
  function cerrarDialogo() {
    if (typeof el.dlg.close === 'function') el.dlg.close(); else el.dlg.removeAttribute('open');
  }

  el.btnImportar.addEventListener('click', () => el.fileCsv.click());

  el.fileCsv.addEventListener('change', async () => {
    const file = el.fileCsv.files[0];
    el.fileCsv.value = '';                 // permite elegir el mismo archivo otra vez
    if (!file) return;
    if (file.size > CSV_MAX) return toast('El archivo supera 256 KB.', 'error');
    if (!/\.csv$/i.test(file.name)) return toast('Elige un archivo .csv', 'error');

    S.csvTexto = await leerArchivo(file);
    const r = validarCSV(S.csvTexto);
    if (r.errorGlobal) return toast(r.errorGlobal, 'error');
    if (!r.validas.length) return toast('No hay filas válidas en el CSV (' + r.rechazadas.length + ' rechazadas).', 'error');

    el.dlgResumen.textContent = 'Válidos: ' + r.validas.length + ' · Rechazados: ' + r.rechazadas.length;
    el.dlgErrores.replaceChildren(...r.rechazadas.slice(0, 8).map((x) => {
      const li = document.createElement('li'); li.textContent = 'Fila ' + x.fila + ': ' + x.motivo; return li;
    }));
    if (r.rechazadas.length > 8) {
      const li = document.createElement('li'); li.textContent = '… y ' + (r.rechazadas.length - 8) + ' más.';
      el.dlgErrores.append(li);
    }
    el.chkReiniciar.checked = false;
    abrirDialogo();
  });

  el.dlgCancelar.addEventListener('click', cerrarDialogo);

  el.dlgConfirmar.addEventListener('click', () => {
    cerrarDialogo();
    ejecutar(async () => {
      try {
        const seq = ++S.reqSeq;
        const data = await api('importar_csv.php', {
          method: 'POST', body: { csv: S.csvTexto, reiniciar: el.chkReiniciar.checked },
        });
        S.seleccionId = null;
        aplicarEstado(data, seq);
        const i = data.importacion;
        toast('Importados: ' + i.importados + ' · Rechazados: ' + i.rechazados, i.rechazados ? 'error' : 'ok');
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  });

  /* --------------------------------------------------------------- Inicio */
  (function init() {
    // PIN opcional en la URL: operador.html?pin=1234 (se borra de la barra al leerlo)
    const params = new URLSearchParams(location.search);
    const urlPin = params.get('pin');
    if (urlPin) history.replaceState(null, '', location.pathname);

    const pin = urlPin || S.pin;
    if (pin) {
      entrar(pin).catch((e) => cerrarSesion(e.status === 401 ? 'PIN incorrecto.' : e.message));
    } else {
      el.pinInput.focus();
    }
  })();
})();
