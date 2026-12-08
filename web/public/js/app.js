/* Pokémon GO Clone (Offline) — web port: application shell, router and screens. */
(function (global) {
  'use strict';
  const PGO = global.PGO;
  const { api, audio, ui } = PGO;
  const { h, icon, iconButton, toast, sheet, typeChip, categoryPill, dexNumber, formatDistance } = ui;

  const DEFAULT_POSITION = { lat: 29.3909, lng: 76.9635 }; // used only when geolocation is unavailable
  const WALK_STEP_METERS = 22;
  const SPAWN_POLL_MS = 15000;

  const state = {
    ready: false,
    user: null,
    stats: null,
    pos: null,
    posSource: 'gps',
    lastManualMove: 0,
    spawns: [],
    spawnMeta: { expiraEm: 0, servidorAgora: 0, raioMetros: 150 },
    clockOffset: 0,
    work: [],
  };

  const app = () => document.getElementById('app');

  /* ------------------------------------------------------------------ */
  /* navigation                                                          */
  /* ------------------------------------------------------------------ */

  function go(path, { replace = false } = {}) {
    const target = `#${path}`;
    if (location.hash === target) return route();
    if (replace) location.replace(target);
    else location.hash = target;
  }

  const ROUTES = [
    { name: 'splash', re: /^\/$/, view: splashView, redirectIfLogged: true },
    { name: 'login', re: /^\/login$/, view: loginView, public: true },
    { name: 'register', re: /^\/register$/, view: registerView, public: true },
    { name: 'map', re: /^\/map$/, view: mapView },
    { name: 'capture', re: /^\/capture\/([0-9a-fA-F-]{8,})$/, view: captureView },
    { name: 'profile', re: /^\/profile$/, view: profileView },
    { name: 'pokedex', re: /^\/pokedex$/, view: pokedexView },
    { name: 'pokemon', re: /^\/pokedex\/(\d+)$/, view: pokemonView },
    { name: 'captures', re: /^\/captures$/, view: capturesView },
  ];

  let activeView = null;

  async function route() {
    if (!state.ready) return;
    const raw = (location.hash || '#/').slice(1) || '/';
    const [path, queryString] = raw.split('?');
    const query = new URLSearchParams(queryString || '');

    const matched = ROUTES.map((r) => ({ r, m: path.match(r.re) })).find((x) => x.m);

    if (!matched) {
      go('/');
      return;
    }

    const { r, m } = matched;

    if (!r.public && !state.user) {
      go('/login', { replace: true });
      return;
    }
    if (r.guestOnly && state.user) {
      go('/map', { replace: true });
      return;
    }

    if (activeView && activeView.destroy) {
      try { activeView.destroy(); } catch (err) { console.warn(err); }
    }
    app().innerHTML = '';
    state.work.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    state.work = [];

    let view;
    try {
      view = r.view(m.slice(1), query);
    } catch (err) {
      console.error(err);
      view = errorView(err);
    }
    activeView = view;
    app().appendChild(view.el);
    if (view.mount) {
      requestAnimationFrame(() => {
        try { view.mount(); } catch (err) { console.error(err); }
      });
    }
  }

  function onCleanup(fn) { state.work.push(fn); }

  function setSession(payload) {
    state.user = payload.user;
    state.stats = payload.stats;
  }

  async function refreshSession() {
    try {
      const data = await api.me();
      setSession(data);
    } catch (err) {
      if (err.status !== 401) console.warn('session check failed', err);
      state.user = null;
      state.stats = null;
    }
  }

  function syncStats(stats) {
    if (stats) state.stats = stats;
  }

  /* ------------------------------------------------------------------ */
  /* error / session handling                                            */
  /* ------------------------------------------------------------------ */

  let lastErrorToast = { message: '', at: 0 };
  let expiryHandledAt = 0;

  function toastErrorOnce(message) {
    const now = Date.now();
    if (message === lastErrorToast.message && now - lastErrorToast.at < 8000) return;
    lastErrorToast = { message, at: now };
    toast(message, 'error', 3800);
  }

  let guestRequest = null;

  /**
   * Starts a server-side trainer without any form: the game is always playable.
   * Re-uses an in-flight request so several 401s cannot create several trainers.
   */
  async function ensureSession() {
    if (state.user) return true;
    if (!guestRequest) {
      guestRequest = api.guest()
        .then((data) => {
          setSession(data);
          return true;
        })
        .catch((err) => {
          console.warn('could not start a trainer', err);
          return false;
        })
        .finally(() => { guestRequest = null; });
    }
    return guestRequest;
  }

  /**
   * A 401 means the stored session is gone. Instead of showing a sign-in screen
   * (which used to loop and spam notices), a fresh trainer is started silently
   * and the current screen simply reloads its data.
   */
  async function handleSessionExpired() {
    const now = Date.now();
    if (now - expiryHandledAt < 4000) return;
    expiryHandledAt = now;

    api.clearToken();
    state.user = null;
    state.stats = null;
    state.spawns = [];
    state.pos = null;
    state.posSource = 'gps';
    audio.stopAll();

    const ok = await ensureSession();
    if (!ok) {
      toastErrorOnce('Could not reach the game server. Retrying…');
      return;
    }
    if (!state.ready) return;
    if ((location.hash || '') === '#/login' || (location.hash || '') === '#/register') {
      go('/map', { replace: true });
      return;
    }
    // Re-render the current screen with the new trainer.
    route();
  }

  /** Returns true when the error was handled as an expired session. */
  function handleApiError(err, { silent = false } = {}) {
    if (err && err.status === 401) {
      handleSessionExpired();
      return true;
    }
    if (!silent) toastErrorOnce((err && err.message) || 'Request failed.');
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* shared bits                                                         */
  /* ------------------------------------------------------------------ */

  function brand(compact) {
    return h('div', { class: 'auth-brand' },
      h('div', { class: 'pokeball', style: { width: compact ? '38px' : '46px', height: compact ? '38px' : '46px' } }),
      h('div', null,
        h('h2', null, 'Pokémon GO Clone'),
        h('p', null, compact ? 'Web port · Offline edition' : 'Walk, discover and catch all 151 Pokémon')));
  }

  function helpSheet(onClose) {
    const body = h('div', null,
      h('div', { class: 'panel', style: { marginBottom: '12px' } },
        h('h3', null, 'How to play'),
        h('p', { class: 'panel-sub' }, 'This is the full game, ported from the Android app.'),
        h('ul', { style: { margin: '0', paddingLeft: '18px', fontSize: '13px', lineHeight: '1.8', color: '#cbd5e1' } },
          h('li', null, 'Allow location access, or walk with the D-pad / arrow keys.'),
          h('li', null, 'Wild Pokémon spawn within a 300 m radius and are re-drawn every minute.'),
          h('li', null, 'Get within 150 m of a Pokémon, then tap it on the map.'),
          h('li', null, 'On the capture screen, drag the Poké Ball onto the Pokémon to throw.'),
          h('li', null, 'Caught Pokémon fill your Pokédex and appear on the capture map.'))),
      h('div', { class: 'panel' },
        h('h3', null, 'Rarity'),
        h('p', { class: 'panel-sub' }, 'Spawn odds follow the original game logic.'),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          categoryPill('C'), categoryPill('I'), categoryPill('R'), categoryPill('L'))));
    return sheet({ title: 'Help', body });
  }

  function soundButton() {
    const paint = (muted) => {
      btn.innerHTML = '';
      btn.appendChild(icon(muted ? 'muted' : 'sound'));
      btn.title = muted ? 'Enable sound' : 'Mute sound';
      btn.setAttribute('aria-label', btn.title);
    };
    const btn = iconButton(audio.isMuted() ? 'muted' : 'sound', 'Toggle sound', () => {
      const muted = audio.toggleMuted();
      paint(muted);
      ui.toast(muted ? 'Sound off' : 'Sound on', 'info', 1300);
    });
    const onChange = (e) => paint(e.detail.muted);
    document.addEventListener('pgo:mutedchange', onChange);
    onCleanup(() => document.removeEventListener('pgo:mutedchange', onChange));
    return btn;
  }

  function errorView(err) {
    return {
      el: h('div', { class: 'screen' },
        h('div', { class: 'screen-shell' },
          h('div', { class: 'empty' },
            h('img', { src: '/assets/img/explosion.png', alt: '' }),
            h('h3', null, 'Something went wrong'),
            h('p', null, err && err.message ? err.message : 'Unexpected error.'),
            h('button', { class: 'btn btn-primary', onclick: () => go('/map') }, 'Back to the map')))),
    };
  }

  /* ------------------------------------------------------------------ */
  /* splash                                                              */
  /* ------------------------------------------------------------------ */

  function splashView() {
    let timer;
    let intro = null;
    const start = () => {
      clearTimeout(timer);
      audio.unlock();
      intro = audio.play('splash', { volume: 0.55 });
      go('/map');
    };

    const el = h('div', { class: 'splash' },
      h('div', { class: 'splash-logo' }, h('div', { class: 'pokeball' })),
      h('h1', null, 'Pokémon GO ', h('span', null, 'Clone')),
      h('p', { class: 'splash-sub' }, 'Offline Edition · Web Port'),
      h('img', { class: 'splash-loader', src: '/assets/img/loading.gif', alt: 'Loading' }),
      h('div', { class: 'splash-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: start }, 'Enter the world'),
        h('button', {
          class: 'btn btn-ghost btn-sm',
          type: 'button',
          onclick: () => helpSheet(),
        }, 'How to play')),
      h('p', { class: 'splash-version' }, `v${PGO.version || '1.0.0'} · 151 Pokémon · local server`));

    el.addEventListener('pointerdown', () => audio.unlock());
    timer = setTimeout(start, 2600);
    onCleanup(() => {
      clearTimeout(timer);
      if (intro) intro.pause();
    });

    return { el };
  }

  /* ------------------------------------------------------------------ */
  /* auth                                                                */
  /* ------------------------------------------------------------------ */

  function authScreen(card) {
    return h('div', { class: 'auth-screen' },
      h('div', { class: 'auth-bg' }),
      card,
      h('div', { style: { position: 'absolute', top: '14px', right: '14px', zIndex: 10, display: 'flex', gap: '8px' } },
        soundButton()));
  }

  function loginView() {
    const error = h('div', { class: 'form-error' });
    const submitBtn = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Sign in');
    const userInput = h('input', {
      class: 'input', id: 'login-user', name: 'username', autocomplete: 'username',
      placeholder: 'Your trainer username', maxlength: '45', required: true,
    });
    const passInput = h('input', {
      class: 'input', id: 'login-pass', name: 'password', type: 'password',
      autocomplete: 'current-password', placeholder: 'Password', maxlength: '45', required: true,
    });

    const form = h('form', { class: 'auth-form' },
      h('div', { class: 'field' }, h('label', { for: 'login-user' }, 'Username'), userInput),
      h('div', { class: 'field' }, h('label', { for: 'login-pass' }, 'Password'), passInput),
      error,
      h('div', { class: 'auth-actions' },
        submitBtn,
        h('button', {
          class: 'btn btn-ghost btn-block',
          type: 'button',
          onclick: async () => {
            const ok = await ensureSession();
            if (ok) go('/map');
            else toast('Could not reach the game server.', 'error');
          },
        }, 'Play now — no sign-in needed'),
        h('button', {
          class: 'btn btn-ghost btn-block',
          type: 'button',
          onclick: () => go('/register'),
        }, 'Create a named account')),
      h('div', { class: 'auth-links' },
        h('button', { class: 'linklike', type: 'button', onclick: () => helpSheet() }, 'How to play'),
        h('button', { class: 'linklike', type: 'button', onclick: () => go('/') }, 'Back to splash')));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      error.classList.remove('show');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in…';
      try {
        const data = await api.login(userInput.value.trim(), passInput.value);
        setSession(data);
        audio.unlock();
        toast(`Welcome back, ${data.user.nome}!`, 'success');
        go('/map');
      } catch (err) {
        error.textContent = err.message;
        error.classList.add('show');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign in';
      }
    });

    const card = h('div', { class: 'auth-card' },
      brand(),
      h('p', { class: 'small muted', style: { margin: '0 0 6px' } },
        'Optional: sign in only to continue an existing account. You can always play without one.'),
      form,
      h('p', { class: 'small muted center', style: { marginTop: '14px' } },
        'Progress is stored in the game server database.'));

    setTimeout(() => userInput.focus(), 250);
    return { el: authScreen(card) };
  }

  function registerView() {
    const error = h('div', { class: 'form-error' });
    const submitBtn = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Create trainer');
    const nome = h('input', { class: 'input', id: 'reg-nome', placeholder: 'e.g. Ash Ketchum', maxlength: '50', required: true });
    const login = h('input', { class: 'input', id: 'reg-login', placeholder: 'Username for signing in', maxlength: '45', required: true });
    const senha = h('input', { class: 'input', id: 'reg-senha', type: 'password', placeholder: 'Password', maxlength: '45', required: true });
    const confirma = h('input', { class: 'input', id: 'reg-confirma', type: 'password', placeholder: 'Repeat the password', maxlength: '45', required: true });

    const sexChoice = h('div', { class: 'segmented' },
      h('label', null,
        h('input', { type: 'radio', name: 'sexo', value: 'M', checked: true }),
        h('img', { src: '/assets/img/male_profile.png', alt: '' }),
        'Boy'),
      h('label', null,
        h('input', { type: 'radio', name: 'sexo', value: 'F' }),
        h('img', { src: '/assets/img/female_profile.png', alt: '' }),
        'Girl'));

    const form = h('form', { class: 'auth-form' },
      h('div', { class: 'field' }, h('label', { for: 'reg-nome' }, 'Trainer name'), nome),
      h('div', { class: 'field' }, h('label', { for: 'reg-login' }, 'Username'), login),
      h('div', { class: 'field' }, h('label', { for: 'reg-senha' }, 'Password'), senha),
      h('div', { class: 'field' }, h('label', { for: 'reg-confirma' }, 'Confirm password'), confirma),
      h('div', { class: 'field' }, h('label', null, 'Trainer avatar'), sexChoice),
      error,
      h('div', { class: 'auth-actions' },
        submitBtn,
        h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => go('/login') }, 'I already have an account')));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      error.classList.remove('show');
      const nomeVal = nome.value.trim();
      const loginVal = login.value.trim();
      const senhaVal = senha.value;
      const confVal = confirma.value;
      const sexo = form.querySelector('input[name="sexo"]:checked').value;

      const fail = (msg) => {
        error.textContent = msg;
        error.classList.add('show');
      };
      if (!nomeVal || nomeVal.length > 50) return fail('Enter a name with up to 50 characters.');
      if (!loginVal || loginVal.length > 45) return fail('Enter a username with up to 45 characters.');
      if (!senhaVal || senhaVal.length > 45) return fail('Enter a password with up to 45 characters.');
      if (senhaVal.length < 3) return fail('The password must have at least 3 characters.');
      if (!confVal) return fail('Repeat the password.');
      if (senhaVal !== confVal) return fail("Passwords don't match. Type the confirmation again.");

      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating…';
      try {
        const data = await api.register({ nome: nomeVal, login: loginVal, senha: senhaVal, sexo });
        setSession(data);
        audio.unlock();
        toast(`Trainer ${data.user.nome} created!`, 'success');
        go('/map');
      } catch (err) {
        fail(err.message);
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create trainer';
      }
    });

    const card = h('div', { class: 'auth-card' },
      brand(true),
      form,
      h('p', { class: 'small muted center', style: { marginTop: '14px' } },
        'The avatar defines your character on the map and profile.'));

    return { el: authScreen(card) };
  }

  /* ------------------------------------------------------------------ */
  /* main map                                                            */
  /* ------------------------------------------------------------------ */

  function mapView() {
    const canvas = h('div', { class: 'map-canvas' });
    const loader = h('div', { class: 'loader-overlay' },
      h('img', { src: '/assets/img/loading.gif', alt: '' }),
      h('span', null, 'Searching for Pokémon'));

    const statsChip = h('span', null, `${state.stats ? state.stats.totalCapturas : 0} caught`);
    const trainerChip = h('div', { class: 'trainer-chip' },
      h('img', { src: state.user.avatarPequeno, alt: '' }),
      h('div', { class: 'who' },
        h('strong', null, state.user.nome),
        statsChip));

    const topActions = h('div', { class: 'top-actions' },
      iconButton('dex', 'Pokédex', () => go('/pokedex')),
      iconButton('user', 'Profile', () => go('/profile')),
      iconButton('pin', 'Capture map', () => go('/captures')),
      iconButton('help', 'Help', () => helpSheet()));

    const gpsChip = h('span', { class: 'chip' }, icon('crosshair'), ' Locating…');
    const countdownChip = h('span', { class: 'chip' }, icon('sparkle'), '...');
    const nearestChip = h('span', { class: 'chip hidden' });

    const mapHud = h('div', { class: 'map-hud' },
      h('div', { class: 'map-hud-left' }, gpsChip, countdownChip, nearestChip));

    const layerBtn = iconButton('layers', 'Toggle map layer', () => {
      if (!gameMap) return;
      const kind = gameMap.toggleLayer();
      toast(kind === 'satellite' ? 'Satellite view' : 'Street view', 'info', 1200);
    });
    const soundBtn = soundButton();
    const nearbyBtn = iconButton('list', 'Nearby Pokémon', () => openNearby());
    const refreshBtn = iconButton('refresh', 'Refresh Pokémon', () => {
      loadSpawns({ showLoader: true, force: true });
    });

    const sideControls = h('div', { class: 'map-side' }, layerBtn, nearbyBtn, refreshBtn, soundBtn);

    const dpad = h('div', { class: 'dpad' },
      h('button', { class: 'up', type: 'button', 'aria-label': 'Walk north' }, icon('arrowUp')),
      h('button', { class: 'left', type: 'button', 'aria-label': 'Walk west' }, icon('arrowLeft')),
      h('button', { class: 'dpad-center', type: 'button', 'aria-label': 'Center map' }, icon('crosshair')),
      h('button', { class: 'right', type: 'button', 'aria-label': 'Walk east' }, icon('arrowRight')),
      h('button', { class: 'down', type: 'button', 'aria-label': 'Walk south' }, icon('arrowDown')));

    const el = h('div', { class: 'map-screen' },
      canvas, h('div', { class: 'map-topbar' }, trainerChip, topActions),
      mapHud, h('div', { class: 'map-controls' }, dpad), sideControls, loader);

    let gameMap = null;
    let pollTimer = null;
    let tickTimer = null;
    let watchId = null;
    let destroyed = false;
    let centered = false;
    let onboarded = false;
    let loading = false;

    const [up, left, center, right, down] = dpad.children;

    /* --------------------------- position --------------------------- */
    function setPosition(lat, lng, source, { recenter = false } = {}) {
      state.pos = { lat, lng };
      state.posSource = source;
      if (!gameMap) return;
      gameMap.setPlayer(lat, lng, { recenter });
      if (recenter) centered = true;
      updateGpsChip();
      updateDistances();
    }

    function updateGpsChip() {
      gpsChip.innerHTML = '';
      gpsChip.appendChild(icon('crosshair'));
      if (state.posSource === 'gps') gpsChip.appendChild(document.createTextNode(' GPS live'));
      else gpsChip.appendChild(document.createTextNode(' Walking mode'));
    }

    function startGeolocation() {
      if (!navigator.geolocation) {
        useFallback('This browser has no geolocation — walking mode enabled.');
        return;
      }
      try {
        watchId = navigator.geolocation.watchPosition((pos) => {
          if (destroyed) return;
          const manualRecently = Date.now() - state.lastManualMove < 25000;
          if (manualRecently) return; // the player is walking manually; don't fight the GPS
          setPosition(pos.coords.latitude, pos.coords.longitude, 'gps', {
            recenter: !centered,
          });
          if (!centered) centered = true;
          if (!state.spawns.length) loadSpawns({ showLoader: true });
          else maybeReloadSpawns();
        }, (err) => {
          if (destroyed) return;
          console.warn('geolocation error', err);
          if (!state.pos) useFallback('Location unavailable — walking mode enabled. Use the D-pad.');
        }, { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 });
      } catch (err) {
        console.warn(err);
        useFallback('Location unavailable — walking mode enabled.');
      }
    }

    function useFallback(message) {
      if (state.pos) return;
      setPosition(DEFAULT_POSITION.lat, DEFAULT_POSITION.lng, 'manual', { recenter: true });
      toast(message, 'info', 5200);
      loadSpawns({ showLoader: true });
    }

    function walk(dx, dy) {
      if (!state.pos) return;
      const { lat, lng } = state.pos;
      const dLat = dy / 111320;
      const dLng = dx / (111320 * Math.cos((lat * Math.PI) / 180));
      state.lastManualMove = Date.now();
      setPosition(lat + dLat, lng + dLng, 'manual');
      maybeReloadSpawns();
    }

    function holdable(button, fn) {
      let timer = null;
      let interval = null;
      const startHold = (e) => {
        e.preventDefault();
        fn();
        timer = setTimeout(() => { interval = setInterval(fn, 180); }, 420);
      };
      const stopHold = () => {
        clearTimeout(timer);
        clearInterval(interval);
        timer = null;
        interval = null;
      };
      button.addEventListener('pointerdown', startHold);
      button.addEventListener('pointerup', stopHold);
      button.addEventListener('pointerleave', stopHold);
      button.addEventListener('pointercancel', stopHold);
      button.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    holdable(up, () => walk(0, WALK_STEP_METERS));
    holdable(down, () => walk(0, -WALK_STEP_METERS));
    holdable(left, () => walk(-WALK_STEP_METERS, 0));
    holdable(right, () => walk(WALK_STEP_METERS, 0));
    center.addEventListener('click', () => { if (gameMap) gameMap.recenter(); });

    function onKey(e) {
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      const key = e.key;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) {
        e.preventDefault();
        if (key === 'ArrowUp') walk(0, WALK_STEP_METERS);
        if (key === 'ArrowDown') walk(0, -WALK_STEP_METERS);
        if (key === 'ArrowLeft') walk(-WALK_STEP_METERS, 0);
        if (key === 'ArrowRight') walk(WALK_STEP_METERS, 0);
      }
      if (key === 'r' || key === 'R') loadSpawns({ showLoader: true, force: true });
    }
    document.addEventListener('keydown', onKey);

    /* ---------------------------- spawns ---------------------------- */
    function distanceTo(spawn) {
      if (!state.pos) return Infinity;
      return haversine(state.pos.lat, state.pos.lng, spawn.lat, spawn.lng);
    }

    let lastSpawnRender = 0;
    let lastRangeSignature = '';

    function updateDistances(force = false) {
      if (!gameMap) return;
      const marked = state.spawns.map((s) => ({ ...s, distancia: distanceTo(s) }));
      const rangeSignature = marked.map((s) => (s.distancia <= state.spawnMeta.raioMetros ? '1' : '0')).join('');
      // Rebuild markers only when the "in range" set changes (avoids re-animating
      // every marker on each GPS fix) or every few seconds to refresh distances.
      if (marked.length && (force || rangeSignature !== lastRangeSignature || Date.now() - lastSpawnRender > 5000)) {
        gameMap.setSpawns(marked);
        lastSpawnRender = Date.now();
        lastRangeSignature = rangeSignature;
      }
      const near = marked.filter((s) => s.distancia <= state.spawnMeta.raioMetros).length;
      nearestChip.classList.toggle('hidden', !marked.length);
      if (marked.length) {
        const closest = marked.reduce((a, b) => (a.distancia < b.distancia ? a : b));
        nearestChip.innerHTML = '';
        nearestChip.appendChild(icon('walk'));
        nearestChip.appendChild(document.createTextNode(
          ` ${near ? `${near} in range` : `nearest ${formatDistance(closest.distancia)}`}`));
      }
    }

    let lastLoadedPos = null;

    function maybeReloadSpawns() {
      if (!lastLoadedPos || !state.pos) return;
      if (haversine(lastLoadedPos.lat, lastLoadedPos.lng, state.pos.lat, state.pos.lng) > 55) {
        loadSpawns({ silent: true });
      }
    }

    async function loadSpawns({ showLoader = false, silent = false, force = false } = {}) {
      if (!state.pos || loading || destroyed) return;
      if (!force && !silent && state.spawns.length && Date.now() + state.clockOffset < state.spawnMeta.expiraEm) return;
      loading = true;
      if (showLoader) loader.classList.add('show');
      try {
        const data = await api.spawns(state.pos.lat, state.pos.lng);
        if (destroyed) return;
        state.spawns = data.aparecimentos;
        state.spawnMeta = data;
        state.clockOffset = data.servidorAgora - Date.now();
        lastLoadedPos = { ...state.pos };
        if (gameMap) {
          gameMap.setSpawns(state.spawns.map((s) => ({ ...s, distancia: distanceTo(s) })));
        }
        updateDistances(true);
        updateCountdown();
        if (!silent && !onboarded) {
          onboarded = true;
          toast(`${data.aparecimentos.length} Pokémon nearby. Tap one within 150 m to catch it!`, 'info', 4200);
        }
      } catch (err) {
        handleApiError(err, { silent });
      } finally {
        loading = false;
        if (showLoader) setTimeout(() => loader.classList.remove('show'), 260);
      }
    }

    function updateCountdown() {
      if (!countdownChip) return;
      const remaining = Math.max(0, Math.round((state.spawnMeta.expiraEm - (Date.now() + state.clockOffset)) / 1000));
      countdownChip.innerHTML = '';
      countdownChip.appendChild(icon('refresh'));
      countdownChip.appendChild(document.createTextNode(
        ` ${state.spawns.length} nearby · new spawns in ${String(remaining).padStart(2, '0')}s`));
      if (remaining <= 0 && !loading) loadSpawns({ showLoader: true, force: true });
    }

    function onSpawnClick(spawn) {
      const dist = distanceTo(spawn);
      if (dist <= state.spawnMeta.raioMetros) {
        go(`/capture/${spawn.id}`);
      } else {
        toast(`You are ${Math.round(dist)} m away from ${spawn.pokemon.nome}. ` +
          `Move ${Math.round(dist - state.spawnMeta.raioMetros)} m closer!`, 'error', 3600);
      }
    }

    function openNearby() {
      const list = [...state.spawns]
        .map((s) => ({ ...s, distancia: distanceTo(s) }))
        .sort((a, b) => a.distancia - b.distancia);

      const body = h('div', null,
        list.length
          ? list.map((s) => h('button', {
            class: 'nearby-item',
            type: 'button',
            onclick: () => { close(); onSpawnClick(s); },
          },
          h('img', { src: s.pokemon.icone, alt: '' }),
          h('div', { class: 'meta' },
            h('strong', null, s.pokemon.nome),
            h('span', null, `${ui.CATEGORIES[s.pokemon.categoria].label} · ${s.pokemon.tipos.map((t) => t.nome).join(' / ')}`)),
          h('span', { class: 'dist' }, formatDistance(s.distancia))))
          : h('div', { class: 'empty' },
            h('p', null, 'No Pokémon around right now. They respawn every minute.')));

      const close = sheet({ title: 'Nearby Pokémon', body });
      return close;
    }

    /* ---------------------------- lifecycle -------------------------- */
    function initMap() {
      if (destroyed) return;
      const center = state.pos ? [state.pos.lat, state.pos.lng] : [DEFAULT_POSITION.lat, DEFAULT_POSITION.lng];
      gameMap = new PGO.GameMap(canvas, {
        onSpawnClick,
        avatar: state.user.sexo === 'M' ? '/assets/img/male.png' : '/assets/img/female.png',
        center,
        zoom: 17,
      });
      gameMap.onMapClick = () => {};
      if (state.pos) gameMap.setPlayer(state.pos.lat, state.pos.lng, { recenter: true });
      if (state.spawns.length) {
        gameMap.setSpawns(state.spawns.map((s) => ({ ...s, distancia: distanceTo(s) })));
      }
      setTimeout(() => gameMap && gameMap.invalidate(), 120);

      if (!state.pos) {
        startGeolocation();
      } else {
        if (!state.spawns.length) loadSpawns({ showLoader: true });
        // Keep GPS following even when returning from another screen.
        startGeolocation();
      }

      pollTimer = setInterval(() => {
        if (document.hidden) return;
        const remaining = state.spawnMeta.expiraEm - (Date.now() + state.clockOffset);
        if (remaining <= 0) loadSpawns({ showLoader: true, force: true });
        else if (!state.spawns.length) loadSpawns({ silent: true });
      }, SPAWN_POLL_MS);

      tickTimer = setInterval(() => {
        if (document.hidden) return;
        updateCountdown();
      }, 1000);

      updateGpsChip();
      updateCountdown();
    }

    return {
      el,
      mount() {
        initMap();
        audio.playMusic('map');
        onCleanup(() => {
          destroyed = true;
          if (pollTimer) clearInterval(pollTimer);
          if (tickTimer) clearInterval(tickTimer);
          if (watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
          document.removeEventListener('keydown', onKey);
          if (gameMap) gameMap.destroy();
          audio.stopMusic();
        });
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* capture                                                             */
  /* ------------------------------------------------------------------ */

  function captureView(params) {
    const spawnId = params[0];
    const spawn = state.spawns.find((s) => s.id === spawnId);
    if (!spawn || !state.pos) {
      const el = h('div', { class: 'screen' },
        h('div', { class: 'screen-shell' },
          h('div', { class: 'empty' },
            h('img', { src: '/assets/img/mapa_captura.png', alt: '' }),
            h('h3', null, 'This Pokémon is gone'),
            h('p', null, 'The spawn has expired. Head back to the map and look for another one.'),
            h('button', { class: 'btn btn-primary', onclick: () => go('/map') }, 'Back to the map'))));
      return { el };
    }

    const wrapper = h('div', { style: { position: 'absolute', inset: '0' } });
    let capture = null;

    const screen = PGO.createCapture({
      spawn,
      position: state.pos,
      onCaught: (captura, stats) => {
        syncStats(stats);
        state.spawns = state.spawns.filter((s) => s.id !== spawnId);
        toast(`${captura.pokemon.nome} registered in your Pokédex!`, 'success', 2400);
        go('/map', { replace: true });
      },
      onExit: () => go('/map', { replace: true }),
    });

    capture = screen;
    wrapper.appendChild(screen.el);

    return {
      el: wrapper,
      destroy() {
        try { screen.destroy(); } catch (err) { console.warn(err); }
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* profile                                                             */
  /* ------------------------------------------------------------------ */

  function profileView() {
    const shell = h('div', { class: 'screen-shell' });
    const el = h('div', { class: 'screen' }, shell);
    const back = h('button', { class: 'back', type: 'button', 'aria-label': 'Back to map', onclick: () => go('/map') }, icon('back'));

    shell.appendChild(h('div', { class: 'screen-head' }, back,
      h('div', { class: 'screen-title' },
        h('h1', null, 'Trainer profile'),
        h('p', null, 'Your journey so far')),
      iconButton('help', 'Help', () => helpSheet())));

    const loading = h('div', { class: 'empty' }, h('img', { src: '/assets/img/loading.gif', alt: '' }), h('p', null, 'Loading profile…'));
    shell.appendChild(loading);

    let destroyed = false;

    async function load() {
      let stats = state.stats;
      try {
        const data = await api.me();
        setSession(data);
        stats = data.stats;
      } catch (err) {
        if (handleApiError(err)) return;
      }
      if (destroyed) return;
      loading.remove();
      shell.appendChild(renderProfile(stats));
    }

    function renderProfile(stats) {
      const user = state.user;
      const byCat = stats.porCategoria || {};
      const guest = Boolean(user.convidado);
      const hero = h('div', { class: 'profile-hero' },
        h('div', { class: 'avatar-wrap' }, h('img', { src: user.avatar, alt: user.nome })),
        h('div', { class: 'who' },
          h('div', { class: 'kicker' }, guest ? 'Guest trainer' : (user.sexo === 'M' ? 'Male trainer' : 'Female trainer')),
          h('h2', null, user.nome),
          h('div', { class: 'handle' }, guest ? 'Play saved automatically on this server' : `@${user.login}`),
          h('div', { class: 'since' }, `Trainer since ${user.dtCadastro}`)));

      const statGrid = h('div', { class: 'stat-grid' },
        h('div', { class: 'stat' }, h('div', { class: 'value' }, stats.totalCapturas), h('div', { class: 'label' }, 'Captures')),
        h('div', { class: 'stat' }, h('div', { class: 'value' }, stats.especiesUnicas), h('div', { class: 'label' }, 'Species')),
        h('div', { class: 'stat' }, h('div', { class: 'value' }, stats.progresso, h('small', null, '%')), h('div', { class: 'label' }, 'Pokédex')));

      const progress = h('div', null,
        h('div', { class: 'progress' }, h('i', { style: { width: `${stats.progresso}%` } })),
        h('div', { class: 'progress-label' },
          h('span', null, `${stats.especiesUnicas} of ${stats.totalEspecies} species caught`),
          h('span', null, stats.ultimaCaptura ? `Last: ${formatDate(stats.ultimaCaptura)}` : 'No captures yet')));

      const rarity = h('div', { class: 'panel' },
        h('h3', null, 'Collection by rarity'),
        h('p', { class: 'panel-sub' }, 'Counts of captured Pokémon in each spawn category.'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' } },
          ['C', 'I', 'R', 'L'].map((cat) => h('div', { class: 'stat' },
            h('div', { class: 'value', style: { fontSize: '20px' } }, (byCat[cat] && byCat[cat].total) || 0),
            h('div', { class: 'label' }, ui.CATEGORIES[cat].label)))));

      const actions = h('div', { class: 'panel' },
        h('h3', null, 'More'),
        h('p', { class: 'panel-sub' }, 'Explore your collection or leave the session.'),
        h('div', { class: 'row-buttons' },
          h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => go('/pokedex') }, 'Open Pokédex'),
          h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => go('/captures') }, 'Capture locations map'),
          h('button', {
            class: 'btn btn-ghost btn-block',
            type: 'button',
            onclick: () => go('/login'),
          }, guest ? 'Use an existing trainer account' : 'Switch trainer'),
          h('button', {
            class: 'btn btn-danger btn-block',
            type: 'button',
            onclick: confirmLogout,
          }, guest ? 'Start a brand new trainer' : 'Start over as a guest')));

      return h('div', null, hero, statGrid, h('div', { class: 'panel' }, progress), rarity, actions);
    }

    function confirmLogout() {
      const guest = Boolean(state.user && state.user.convidado);
      const body = h('div', null,
        h('p', { class: 'muted', style: { marginTop: '0' } },
          guest
            ? 'A fresh guest trainer will be created. Your current progress stays saved on this server.'
            : 'You will continue as a new guest trainer. Your account keeps all of its progress.'),
        h('div', { class: 'row-buttons' },
          h('button', {
            class: 'btn btn-danger btn-block',
            type: 'button',
            onclick: async () => {
              try { await api.logout(); } catch { /* ignore */ }
              api.clearToken();
              state.user = null;
              state.stats = null;
              state.spawns = [];
              state.pos = null;
              audio.stopAll();
              close();
              const ok = await ensureSession();
              if (!ok) {
                toast('Could not reach the game server.', 'error');
                return;
              }
              toast('A new trainer is ready.', 'success', 2400);
              go('/map', { replace: true });
            },
          }, guest ? 'Create new trainer' : 'Continue as guest'),
          h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => close() }, 'Cancel')));
      const close = sheet({ title: guest ? 'Start a brand new trainer?' : 'Start over as a guest?', body });
    }

    load();
    return { el, destroy() { destroyed = true; } };
  }

  /* ------------------------------------------------------------------ */
  /* pokédex                                                             */
  /* ------------------------------------------------------------------ */

  function pokedexView() {
    const shell = h('div', { class: 'screen-shell' });
    const el = h('div', { class: 'screen' }, shell);
    const back = h('button', { class: 'back', type: 'button', 'aria-label': 'Back to map', onclick: () => go('/map') }, icon('back'));
    const progressLabel = h('span', { class: 'muted small' }, '');
    const progressBar = h('i', { style: { width: '0%' } });

    shell.appendChild(h('div', { class: 'screen-head' }, back,
      h('div', { class: 'screen-title' },
        h('h1', null, 'Pokédex'),
        h('p', null, 'All 151 first-generation Pokémon')),
      h('span', { class: 'chip accent' }, progressLabel)));

    const search = h('input', {
      class: 'input', type: 'search', placeholder: 'Search by name or number…', 'aria-label': 'Search Pokédex',
    });
    const filters = h('div', { class: 'dex-filters' });
    const grid = h('div', { class: 'pokedex-grid' });
    const status = h('div', { class: 'panel', style: { marginBottom: '14px' } },
      h('div', { class: 'progress-label', style: { marginBottom: '6px' } },
        h('span', null, 'Completion'),
        progressLabel),
      h('div', { class: 'progress' }, progressBar));

    shell.append(h('div', { class: 'dex-toolbar' }, search, filters), status);
    const gridWrap = h('div', null, grid);
    shell.append(gridWrap);

    let pokedex = [];
    let destroyed = false;
    let filter = 'all';
    let term = '';

    const FILTERS = [
      { key: 'all', label: 'All' },
      { key: 'caught', label: 'Caught' },
      { key: 'missing', label: 'Missing' },
      { key: 'C', label: 'Common' },
      { key: 'I', label: 'Uncommon' },
      { key: 'R', label: 'Rare' },
      { key: 'L', label: 'Legendary' },
    ];

    FILTERS.forEach((f) => {
      filters.appendChild(h('button', {
        class: `filter-chip ${f.key === 'all' ? 'active' : ''}`,
        type: 'button',
        dataset: { filter: f.key },
        onclick: (e) => {
          filter = f.key;
          [...filters.children].forEach((b) => b.classList.toggle('active', b === e.currentTarget));
          render();
        },
      }, f.label));
    });

    search.addEventListener('input', () => { term = search.value.trim().toLowerCase(); render(); });

    function render() {
      const filtered = pokedex.filter((p) => {
        if (filter === 'caught' && p.capturados === 0) return false;
        if (filter === 'missing' && p.capturados > 0) return false;
        if (['C', 'I', 'R', 'L'].includes(filter) && p.categoria !== filter) return false;
        if (!term) return true;
        return p.nome.toLowerCase().includes(term) || String(p.id) === term.replace('#', '') || dexNumber(p.id).includes(term);
      });

      grid.innerHTML = '';
      gridWrap.querySelectorAll('.empty').forEach((n) => n.remove());

      if (!filtered.length) {
        gridWrap.appendChild(h('div', { class: 'empty' },
          h('img', { src: '/assets/img/help.png', alt: '' }),
          h('h3', null, 'No Pokémon match'),
          h('p', null, 'Try a different name, number or filter.')));
        return;
      }

      for (const p of filtered) {
        const locked = p.capturados === 0;
        grid.appendChild(h('button', {
          class: `dex-card ${locked ? 'locked' : ''} ${p.categoria === 'L' ? 'legendary' : ''}`,
          type: 'button',
          'aria-label': `${locked ? 'Unknown Pokémon' : p.nome}, ${locked ? 'not caught yet' : `caught ${p.capturados} times`}`,
          onclick: () => go(`/pokedex/${p.id}`),
        },
        h('span', { class: 'num' }, dexNumber(p.id)),
        locked ? null : h('span', { class: 'count' }, p.capturados > 99 ? '99+' : p.capturados),
        h('img', { src: p.icone, alt: '', loading: 'lazy' }),
        h('div', { class: 'name' }, locked ? '???' : p.nome)));
      }
    }

    async function load() {
      try {
        const data = await api.pokedex();
        if (destroyed) return;
        pokedex = data.pokedex;
        syncStats(data.stats);
        progressBar.style.width = `${data.stats.progresso}%`;
        progressLabel.textContent = `${data.stats.especiesUnicas}/${data.stats.totalEspecies}`;
        render();
      } catch (err) {
        if (handleApiError(err)) return;
        if (destroyed) return;
        gridWrap.innerHTML = '';
        gridWrap.appendChild(h('div', { class: 'empty' },
          h('h3', null, 'Could not load the Pokédex'),
          h('p', null, err.message),
          h('button', { class: 'btn btn-primary', onclick: load }, 'Try again')));
      }
    }

    load();
    audio.playMusic('menu');
    onCleanup(() => audio.stopMusic());
    return { el, destroy() { destroyed = true; } };
  }

  function pokemonView(params) {
    const id = Number(params[0]);
    const shell = h('div', { class: 'screen-shell' });
    const el = h('div', { class: 'screen' }, shell);
    const back = h('button', { class: 'back', type: 'button', 'aria-label': 'Back to Pokédex', onclick: () => go('/pokedex') }, icon('back'));
    shell.appendChild(h('div', { class: 'screen-head' }, back,
      h('div', { class: 'screen-title' }, h('h1', null, 'Pokémon details'), h('p', null, 'Pokédex entry'))));

    const body = h('div', null, h('div', { class: 'empty' }, h('img', { src: '/assets/img/loading.gif', alt: '' })));
    shell.appendChild(body);
    let destroyed = false;

    async function load() {
      try {
        const data = await api.pokemon(id);
        if (destroyed) return;
        const p = data.pokemon;
        const caught = data.capturas.length;
        body.innerHTML = '';

        const hero = h('div', { class: 'detail-hero' },
          h('div', { class: 'dex-number' }, dexNumber(p.id)),
          h('img', { class: 'main', src: p.foto, alt: p.nome }),
          h('h2', null, p.nome),
          h('div', { class: 'types' }, p.tipos.map((t) => typeChip(t.nome))));

        const stats = h('div', { class: 'detail-stats' },
          h('div', { class: 'stat' }, h('div', { class: 'value' }, caught), h('div', { class: 'label' }, 'Captured')),
          h('div', { class: 'stat' }, h('div', { class: 'value', style: { fontSize: '17px' } }, ui.CATEGORIES[p.categoria].label), h('div', { class: 'label' }, 'Rarity')));

        const info = h('div', { class: 'panel' },
          h('h3', null, 'Field notes'),
          h('p', { class: 'panel-sub' }, caught
            ? `Last captured on ${formatDate(p.ultimaCaptura)}.`
            : 'You have not captured this Pokémon yet.'),
          h('div', { class: 'row-buttons' },
            h('button', {
              class: 'btn btn-blue btn-block',
              type: 'button',
              disabled: caught === 0,
              onclick: () => go(`/captures?pokemon=${p.id}`),
            }, caught ? `View ${caught} capture location${caught > 1 ? 's' : ''}` : 'No capture locations yet'),
            h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => go(`/pokedex`) }, 'Back to Pokédex')));

        body.append(hero, stats, info);
      } catch (err) {
        if (handleApiError(err)) return;
        if (destroyed) return;
        body.innerHTML = '';
        body.appendChild(h('div', { class: 'empty' },
          h('h3', null, 'Pokémon not found'),
          h('p', null, err.message),
          h('button', { class: 'btn btn-primary', onclick: () => go('/pokedex') }, 'Back to Pokédex')));
      }
    }

    load();
    return { el, destroy() { destroyed = true; } };
  }

  /* ------------------------------------------------------------------ */
  /* capture locations map                                               */
  /* ------------------------------------------------------------------ */

  function capturesView(params, query) {
    const pokemonId = query.get('pokemon');
    const canvas = h('div', { class: 'captures-map' });
    const title = h('strong', null, pokemonId ? 'Capture locations' : 'All captures');
    const subtitle = h('span', null, 'Loading…');
    const head = h('div', { class: 'map-float-head' },
      h('button', {
        class: 'back', type: 'button', 'aria-label': 'Back', style: {
          width: '40px', height: '40px', borderRadius: '12px', border: '1px solid var(--line)',
          background: 'rgba(13,20,35,.85)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        },
        onclick: () => (pokemonId ? go(`/pokedex/${pokemonId}`) : go('/map')),
      }, icon('back')),
      h('div', { class: 'title' }, title, subtitle),
      h('span', { class: 'chip', id: 'captures-count' }, '—'));

    const el = h('div', { class: 'map-screen' }, canvas, head);
    let map = null;
    let destroyed = false;

    async function load() {
      try {
        const data = await api.captures(pokemonId || undefined);
        if (destroyed) return;
        if (data.capturas.length) {
          title.textContent = pokemonId ? `Captures · ${data.capturas[0].pokemon.nome}` : 'All captures';
        }
        subtitle.textContent = data.capturas.length
          ? `${data.capturas.length} capture${data.capturas.length > 1 ? 's' : ''} plotted`
          : 'No captures yet';
        el.querySelector('#captures-count').textContent = `${data.capturas.length} pin${data.capturas.length === 1 ? '' : 's'}`;

        const center = data.capturas.length
          ? [data.capturas[0].latitude, data.capturas[0].longitude]
          : [state.pos ? state.pos.lat : DEFAULT_POSITION.lat, state.pos ? state.pos.lng : DEFAULT_POSITION.lng];

        map = new PGO.CapturesMap(canvas, { center, zoom: 16 });
        map.plot(data.capturas);
        setTimeout(() => map && map.invalidate(), 120);

        if (!data.capturas.length) {
          el.appendChild(h('div', {
            style: {
              position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)',
              width: 'min(340px, 86vw)', zIndex: '950',
            },
          }, h('div', { class: 'panel center' },
            h('img', { src: '/assets/img/mapa_captura.png', alt: '', style: { width: '54px', height: '54px', objectFit: 'contain' } }),
            h('h3', null, 'No captures yet'),
            h('p', { class: 'panel-sub' }, 'Catch a Pokémon and its location will appear here.'),
            h('button', { class: 'btn btn-primary btn-block', onclick: () => go('/map') }, 'Find Pokémon'))));
        }
      } catch (err) {
        if (handleApiError(err)) return;
        if (destroyed) return;
        subtitle.textContent = err.message;
      }
    }

    load();
    return {
      el,
      destroy() {
        destroyed = true;
        if (map) map.destroy();
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* helpers                                                             */
  /* ------------------------------------------------------------------ */

  function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (v) => (v * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */

  async function boot() {
    window.addEventListener('hashchange', route);
    window.addEventListener('pgo:unauthorized', () => handleSessionExpired());
    window.addEventListener('unhandledrejection', (e) => {
      console.warn('Unhandled promise rejection', e.reason);
      if (e.reason && e.reason.message) toast(e.reason.message, 'error');
    });
    try {
      const cfg = await api.config();
      PGO.version = cfg.version;
    } catch { /* server still reachable via other endpoints */ }

    await refreshSession();

    // No sign-in wall: if there is no session (or it was rejected), start a
    // trainer automatically and go straight into the world.
    if (!state.user) await ensureSession();

    state.ready = true;
    if (!location.hash) location.replace('#/');
    route();
  }

  boot();
})(window);
