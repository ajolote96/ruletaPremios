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
  // Versión de este código (?v=N del <script>); si el servidor publica otra, la página se recarga sola
  const MI_VERSION = ((document.currentScript && document.currentScript.src.match(/[?&]v=(\d+)/)) || [])[1] || '';
  const POLL_MS = 1200;
  const CSV_MAX = 256 * 1024;
  const $ = (id) => document.getElementById(id);

  const el = {
    login: $('login'), loginForm: $('loginForm'), pinInput: $('pinInput'), loginError: $('loginError'),
    panel: $('panel'), numGanador: $('numGanador'), chipEstado: $('chipEstado'), conn: $('conn'),
    btnSalir: $('btnSalir'), btnNueva: $('btnNueva'), btnImportar: $('btnImportar'), fileCsv: $('fileCsv'),
    btnReiniciar: $('btnReiniciar'), btnSi: $('btnSi'), btnNo: $('btnNo'),
    btnMenu: $('btnMenu'), dlgMenu: $('dlgMenu'), btnMenuCerrar: $('btnMenuCerrar'),
    sinGiro: $('sinGiro'), decision: $('decision'), listaWrap: $('listaWrap'), tituloLista: $('tituloLista'),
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
    modo: null,         // decisión del operador en la ronda en curso: null | 'si' (premio) | 'no' (sin premio)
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
    // Se publicó una versión nueva: recargar, pero no mientras el operador está a mitad de algo
    const ocupado = S.busy || S.modo || S.seleccionId || el.dlg.open || el.dlgMenu.open || $('dlgConfirm').open;
    if (s.version_app && MI_VERSION && s.version_app !== MI_VERSION && !ocupado) { location.reload(); return; }

    // Cabecera
    const girando = s.estado === 'pendiente';
    el.numGanador.textContent = !s.ronda_activa ? '—'
      : girando ? 'GIRANDO…' : (s.sin_premio ? 'SIN PREMIO' : s.numero_ganador);
    el.numGanador.classList.toggle('texto', girando || !!s.sin_premio);

    // La decisión (sí/no) vale solo para la ronda en curso: se reinicia con cada ronda nueva
    if (!girando || s.ronda_activa !== S.ultimaRonda) S.modo = null;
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
    if (p.ganador) {
      const gan = document.createElement('span'); gan.className = 'p-ganador'; gan.textContent = 'Ganador: ' + p.ganador;
      info.append(gan);
    }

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
    const pendiente = !!s && s.estado === 'pendiente';
    const modo = pendiente ? S.modo : null;

    // Paso 1 (¿gana premio?) visible solo con la ruleta girando; paso 2 (lista) solo si la respuesta es SÍ
    el.decision.classList.toggle('hidden', !pendiente);
    el.sinGiro.classList.toggle('hidden', pendiente);
    el.btnSi.setAttribute('aria-pressed', String(modo === 'si'));
    el.btnNo.setAttribute('aria-pressed', String(modo === 'no'));
    el.listaWrap.classList.toggle('hidden', pendiente && modo !== 'si');
    el.tituloLista.textContent = pendiente ? '2. Elige el premio' : 'Premios';

    if (!pendiente) {
      el.seleccion.textContent = 'No hay giro pendiente por asignar';
      el.btnAsignar.textContent = 'ASIGNAR PREMIO';
    } else if (modo === null) {
      el.seleccion.textContent = 'Primero indica si la ruleta da premio';
      el.btnAsignar.textContent = 'ASIGNAR PREMIO';
    } else if (modo === 'no') {
      el.seleccion.textContent = 'La ruleta frenará en una casilla SIN PREMIO';
      el.btnAsignar.textContent = 'CONFIRMAR: SIN PREMIO';
    } else {
      el.seleccion.textContent = p
        ? 'Seleccionado: N.º ' + p.numero + ' · ' + p.nombre + (p.ganador ? ' · Ganador: ' + p.ganador : '')
        : 'Selecciona un premio de la lista';
      el.btnAsignar.textContent = 'ASIGNAR PREMIO';
    }
    el.btnAsignar.classList.toggle('is-inactive', !(pendiente && (modo === 'no' || (modo === 'si' && p))));
    el.btnReiniciar.disabled = S.busy;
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
      return toast('No hay giro pendiente por asignar.', 'error');
    }
    if (S.modo === null) return toast('Primero indica si la ruleta da premio (SÍ / NO).', 'error');
    if (S.modo === 'no') {   // sin premio: la ruleta frena en una casilla gris
      try {
        const seq = ++S.reqSeq;
        const data = await api('asignar.php', { method: 'POST', body: { sin_premio: true } });
        aplicarEstado(data, seq);
        toast('Ronda confirmada: SIN PREMIO.', 'ok');
      } catch (e) { toast(e.message, 'error'); }
      return;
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

  // Paso 1: ¿la ruleta da premio?
  el.btnSi.addEventListener('click', () => { S.modo = 'si'; actualizarBotones(); });
  el.btnNo.addEventListener('click', () => { S.modo = 'no'; actualizarBotones(); });

  /**
   * Confirmación dentro de la página. Sustituye a confirm(): algunos navegadores de
   * teléfono lo bloquean y devuelven "cancelar" sin mostrar nada. Devuelve una Promise<boolean>.
   */
  function confirmar(titulo, texto, textoSi) {
    const d = $('dlgConfirm'), si = $('confSi'), no = $('confNo');
    $('confTitulo').textContent = titulo;
    $('confTexto').textContent = texto;
    si.textContent = textoSi || 'SÍ, CONTINUAR';
    return new Promise((resolve) => {
      const fin = (valor) => {
        si.onclick = no.onclick = d.oncancel = null;
        if (typeof d.close === 'function') { if (d.open) d.close(); } else d.removeAttribute('open');
        resolve(valor);
      };
      si.onclick = () => fin(true);
      no.onclick = () => fin(false);
      d.oncancel = (e) => { e.preventDefault(); fin(false); };   // tecla Esc / botón atrás
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
      no.focus();
    });
  }

  // Reinicio total: premios disponibles, historial borrado, ruleta en reposo
  el.btnReiniciar.addEventListener('click', () => ejecutar(async () => {
    const ok = await confirmar('¿Reiniciar la ruleta?',
      'Todos los premios volverán a estar disponibles y se borrará el historial de rondas.', 'SÍ, REINICIAR');
    if (!ok) return toast('Reinicio cancelado.', 'error');
    try {
      const seq = ++S.reqSeq;
      const data = await api('reiniciar.php', { method: 'POST', body: {} });
      S.seleccionId = null; S.modo = null;
      aplicarEstado(data, seq);
      toast('Ruleta reiniciada.', 'ok');
    } catch (e) { toast(e.message, 'error'); }
  }));

  el.btnNueva.addEventListener('click', () => ejecutar(async () => {
    if (S.estado && S.estado.estado === 'pendiente' &&
        !(await confirmar('¿Nueva ronda?', 'La ruleta está girando sin resultado. ¿Descartar este giro y preparar una nueva ronda?', 'SÍ, DESCARTAR'))) {
      return toast('Acción cancelada.', 'error');
    }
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
    const conGanador = cab.join('|') === 'numero|nombre|descripcion|ganador';
    const columnas = conGanador ? 4 : 3;
    if (!conGanador && cab.join('|') !== 'numero|nombre|descripcion') {
      return { validas: [], rechazadas: [], errorGlobal: 'Encabezado inválido. Debe ser: numero,nombre,descripcion,ganador (ganador es opcional)' };
    }
    const validas = [], rechazadas = [], vistos = new Set();
    filas.slice(1).forEach((f, i) => {
      const n = i + 2; // fila 1 = encabezado
      const [num = '', nombre = '', desc = '', gan = ''] = f.map((c) => c.trim());
      const ganador = conGanador ? gan : '';
      let motivo = null;
      if (f.length < 2) motivo = 'Faltan columnas (se esperan ' + columnas + ').';
      else if (f.length > columnas) motivo = 'Sobran columnas: si el texto lleva comas, enciérralo entre comillas.';
      else if (!/^\d{1,2}$/.test(num) || Number(num) < 1 || Number(num) > 99) motivo = 'Número inválido o fuera de 1–99.';
      else if (vistos.has(Number(num))) motivo = 'Número duplicado.';
      else if (!nombre) motivo = 'El nombre está vacío.';
      else if (!desc && !ganador) motivo = 'Fila sin premio (descripción y ganador vacíos): se omite.';
      else if (nombre.length > 100) motivo = 'El nombre supera 100 caracteres.';
      else if (desc.length > 255) motivo = 'La descripción supera 255 caracteres.';
      else if (ganador.length > 100) motivo = 'El nombre del ganador supera 100 caracteres.';
      if (motivo) { rechazadas.push({ fila: n, motivo }); return; }
      vistos.add(Number(num));
      validas.push({ numero: Number(num), nombre, descripcion: desc, ganador });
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

  /* ---------------------------------------------------------------- Menú */
  function abrirMenu() {
    if (typeof el.dlgMenu.showModal === 'function') el.dlgMenu.showModal(); else el.dlgMenu.setAttribute('open', '');
  }
  function cerrarMenu() {
    if (typeof el.dlgMenu.close === 'function') el.dlgMenu.close(); else el.dlgMenu.removeAttribute('open');
  }
  el.btnMenu.addEventListener('click', abrirMenu);
  el.btnMenuCerrar.addEventListener('click', cerrarMenu);
  // Al elegir una opción, el menú se cierra ANTES de ejecutarla (fase de captura)
  el.dlgMenu.addEventListener('click', (e) => {
    if (e.target.closest('.menu-item')) cerrarMenu();
  }, true);
  // Tocar fuera del menú (el fondo) también lo cierra
  el.dlgMenu.addEventListener('click', (e) => { if (e.target === el.dlgMenu) cerrarMenu(); });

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
