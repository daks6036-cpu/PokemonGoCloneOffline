/* AR-style capture screen — port of Controller/CapturaActivity.java.
 * Camera preview + gyroscope/drag movement + physical Poké Ball throw. */
(function (global) {
  'use strict';
  const PGO = (global.PGO = global.PGO || {});
  const { h, icon, iconButton, toast, categoryPill, typeChip, formatDistance } = PGO.ui;
  const audio = PGO.audio;

  const SHAKE_MS = 620;

  function createCapture({ spawn, position, onCaught, onExit }) {
    const p = spawn.pokemon;
    const root = h('div', { class: 'capture-screen' });

    const bg = h('div', { class: 'capture-bg' });
    const ground = h('div', { class: 'capture-scene-ground' });
    const video = h('video', {
      class: 'capture-video',
      autoplay: true,
      playsinline: true,
      muted: true,
    });
    const vignette = h('div', { class: 'capture-vignette' });
    const pokemonEl = h('img', {
      class: 'capture-pokemon idle',
      src: p.foto,
      alt: p.nome,
      draggable: 'false',
    });
    const flash = h('div', { class: 'capture-flash' });
    const explosion = h('img', { class: 'explosion', src: '/assets/img/explosion.png', alt: '' });
    const ball = h('div', { class: 'throw-ball' }, h('div', { class: 'pokeball' }));

    const hud = h('div', { class: 'capture-hud' },
      iconButton('back', 'Run away', () => exit()),
      h('div', { class: 'info' },
        h('strong', null, p.nome),
        h('div', { class: 'sub' }, categoryPill(p.categoria), ...p.tipos.map((t) => typeChip(t.nome)))),
      h('span', { class: 'chip' }, icon('walk'), formatDistance(spawn.distancia ?? 0)));

    const hint = h('div', { class: 'capture-hint' }, 'Drag the Poké Ball onto the Pokémon to throw');

    const actions = h('div', { class: 'capture-actions' });

    root.append(bg, ground, video, vignette, pokemonEl, flash, explosion, ball, hud, hint, actions);

    /* ------------------------------ camera ------------------------------ */
    let stream = null;
    let destroyed = false;

    const onResize = () => {
      layoutBall();
      applyTransform();
    };

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (destroyed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});
        video.classList.add('live');
      } catch {
        // No camera (or blocked): keep the painted scene, which is the same
        // fallback the Android app effectively has on devices without a camera.
        toast('Camera unavailable — using the painted AR scene.', 'info');
      }
    }

    /* --------------------------- movement (AR) --------------------------- */
    const MAX_OFFSET_X = 0.26;
    const MAX_OFFSET_Y = 0.22;
    let offsetX = 0;
    let offsetY = 0;
    let dragX = 0;
    let dragY = 0;
    let baseGamma = null;
    let baseBeta = null;

    function applyTransform() {
      const w = root.clientWidth || 1;
      const hh = root.clientHeight || 1;
      const dx = Math.max(-MAX_OFFSET_X, Math.min(MAX_OFFSET_X, offsetX)) * w + dragX;
      const dy = Math.max(-MAX_OFFSET_Y, Math.min(MAX_OFFSET_Y, offsetY)) * hh + dragY;
      pokemonEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    }

    function onOrientation(event) {
      if (event.gamma === null || event.beta === null) return;
      if (baseGamma === null) {
        baseGamma = event.gamma;
        baseBeta = event.beta;
        return;
      }
      const FOV = 72; // degrees across the screen, same as the Android activity
      offsetX = (event.gamma - baseGamma) / FOV;
      offsetY = (event.beta - baseBeta) / FOV;
      applyTransform();
    }

    // Touch/mouse fallback: drag the Pokémon itself (as in the original app).
    let dragging = false;
    let dragStart = null;
    pokemonEl.addEventListener('pointerdown', (e) => {
      if (busy) return;
      dragging = true;
      dragStart = { x: e.clientX - dragX, y: e.clientY - dragY };
      pokemonEl.classList.remove('idle');
      pokemonEl.setPointerCapture(e.pointerId);
    });
    pokemonEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      dragX = e.clientX - dragStart.x;
      dragY = e.clientY - dragStart.y;
      applyTransform();
    });
    pokemonEl.addEventListener('pointerup', () => { dragging = false; });
    pokemonEl.addEventListener('pointercancel', () => { dragging = false; });

    /* ------------------------------ ball throw --------------------------- */
    const BALL_SIZE = 58;
    let ballStart = { x: 0, y: 0 };
    let ballPos = { x: 0, y: 0 };
    let busy = false;
    let caught = false;

    function layoutBall() {
      const w = root.clientWidth || 480;
      const hh = root.clientHeight || 720;
      ballStart = { x: w / 2, y: hh - BALL_SIZE / 2 - 58 - safeBottom() };
      ballPos = { ...ballStart };
      ball.style.left = `${ballPos.x - BALL_SIZE / 2}px`;
      ball.style.top = `${ballPos.y - BALL_SIZE / 2}px`;
      ball.style.bottom = 'auto';
      ball.style.transform = 'none';
      ball.style.transition = 'none';
    }

    function safeBottom() {
      const value = getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom');
      return parseFloat(value) || 0;
    }

    function setBallPos(x, y) {
      ballPos = { x, y };
      ball.style.left = `${x - BALL_SIZE / 2}px`;
      ball.style.top = `${y - BALL_SIZE / 2}px`;
    }

    function pokemonRect() {
      const r = pokemonEl.getBoundingClientRect();
      const base = root.getBoundingClientRect();
      return {
        left: r.left - base.left,
        top: r.top - base.top,
        right: r.right - base.left,
        bottom: r.bottom - base.top,
      };
    }

    function hitTest(x, y) {
      const r = pokemonRect();
      const pad = 8;
      return x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad;
    }

    let tracking = null;

    ball.addEventListener('pointerdown', (e) => {
      if (busy || caught) return;
      ball.setPointerCapture(e.pointerId);
      tracking = { points: [{ x: e.clientX, y: e.clientY, t: performance.now() }], grab: { x: e.clientX - ballPos.x, y: e.clientY - ballPos.y } };
      ball.style.transition = 'none';
      hint.classList.add('fade');
    });

    ball.addEventListener('pointermove', (e) => {
      if (!tracking || busy) return;
      const base = root.getBoundingClientRect();
      const x = e.clientX - base.left - tracking.grab.x;
      const y = e.clientY - base.top - tracking.grab.y;
      setBallPos(x, y);
      tracking.points.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      if (tracking.points.length > 8) tracking.points.shift();
    });

    ball.addEventListener('pointerup', (e) => {
      if (!tracking || busy) return;
      const base = root.getBoundingClientRect();
      const releaseX = e.clientX - base.left;
      const releaseY = e.clientY - base.top;
      const points = tracking.points;
      tracking = null;

      // Quick tap/drag straight onto the Pokémon = accurate throw.
      if (hitTest(releaseX, releaseY) || hitTest(ballPos.x, ballPos.y)) {
        flyToTarget();
        return;
      }

      const last = points[points.length - 1];
      const first = points[0];
      const dt = Math.max(1, last.t - first.t);
      let vx = ((last.x - first.x) / dt) * 16;
      let vy = ((last.y - first.y) / dt) * 16;
      const speed = Math.hypot(vx, vy);

      if (speed < 1.2) {
        returnBall();
        toast('Swipe the ball towards the Pokémon!', 'info', 1800);
        return;
      }
      throwBall(vx, vy);
    });

    ball.addEventListener('pointercancel', () => {
      tracking = null;
      returnBall();
    });

    function returnBall(delay = 0) {
      setTimeout(() => {
        if (caught || destroyed) return;
        ball.style.transition = 'left .28s ease, top .28s ease';
        setBallPos(ballStart.x, ballStart.y);
      }, delay);
    }

    function throwBall(vx, vy) {
      ball.classList.add('thrown');
      const startedAt = performance.now();
      let last = startedAt;
      let live = true;

      function frame(now) {
        if (!live || caught || destroyed) return;
        const dt = Math.min(40, now - last);
        last = now;
        const bx = ballPos.x + vx * (dt / 16);
        const by = ballPos.y + vy * (dt / 16);
        vx *= Math.pow(0.955, dt / 16);
        vy *= Math.pow(0.955, dt / 16);
        setBallPos(bx, by);

        if (hitTest(bx, by)) {
          live = false;
          beginCatch();
          return;
        }
        const w = root.clientWidth;
        const hh = root.clientHeight;
        if (bx < -80 || bx > w + 80 || by < -80 || by > hh + 80 || now - startedAt > 2200) {
          live = false;
          toast('Missed! Try again.', 'error', 1600);
          returnBall();
          return;
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }

    function flyToTarget() {
      if (busy || caught) return;
      busy = true;
      ball.classList.add('thrown');
      const target = pokemonRect();
      const tx = (target.left + target.right) / 2;
      const ty = (target.top + target.bottom) / 2;
      const dx = tx - ballPos.x;
      const dy = ty - ballPos.y;
      ball.style.transition = 'transform .34s cubic-bezier(.2,.7,.4,1)';
      ball.style.transform = `translate(${dx}px, ${dy}px)`;
      setTimeout(beginCatch, 340);
    }

    /* --------------------------- capture sequence ------------------------ */
    async function beginCatch() {
      if (caught) return;
      busy = true;
      const rect = pokemonRect();
      const cx = (rect.left + rect.right) / 2;
      const cy = (rect.top + rect.bottom) / 2;

      // Place the ball on the Pokémon and hide it behind the explosion.
      ball.style.transition = 'none';
      ball.style.transform = 'none';
      setBallPos(cx, cy);
      ball.style.zIndex = '90';

      explosion.style.left = `${cx}px`;
      explosion.style.top = `${cy}px`;
      pokemonEl.classList.add('hit');
      flash.classList.add('go');
      explosion.classList.add('go');
      audio.play('bounce', { volume: 0.55 });

      let capture = null;
      let failure = null;
      const request = PGO.api
        .catch(spawn.id, position.lat, position.lng)
        .then((res) => { capture = res; })
        .catch((err) => { failure = err; });

      // Three shakes, then the result — mirrors `configuraEfeitoCaptura`.
      for (let i = 0; i < 3; i++) {
        await wait(SHAKE_MS * 0.55);
        ball.style.transition = 'transform .28s ease';
        ball.style.transform = `rotate(${i % 2 === 0 ? -22 : 18}deg)`;
        if (i > 0) audio.play('bounce', { volume: 0.42 });
      }
      await wait(320);
      await request;

      if (failure) {
        if (failure.status === 401) {
          // The session handler takes over and returns to the login screen.
          busy = false;
          return;
        }
        pokemonEl.classList.remove('hit');
        ball.classList.remove('thrown');
        ball.style.zIndex = '60';
        ball.style.transform = 'rotate(0deg)';
        returnBall(60);
        busy = false;
        const message = failure.message || 'Could not catch this Pokémon.';
        toast(message, 'error', 4200);
        if (failure.code === 'LONGE_DEMAIS' || failure.code === 'JA_CAPTURADO' || failure.code === 'NAO_ENCONTRADO') {
          setTimeout(() => exit(true), 900);
        }
        return;
      }

      caught = true;
      audio.stopMusic();
      audio.play('success', { volume: 0.8 });
      showResult(capture.captura, capture.stats);
    }

    function showResult(captura, stats) {
      hint.classList.add('fade');
      ball.style.opacity = '0';
      const card = h('div', { class: 'caught-card' },
        captura.primeiraVez ? h('span', { class: 'badge-new' }, 'New species!') : null,
        h('img', { src: p.foto, alt: p.nome }),
        h('h2', null, `${p.nome} was caught!`),
        h('p', null, captura.primeiraVez
          ? 'Added to your Pokédex for the first time.'
          : `This is your ${ordinal(captura.capturados)} ${p.nome}.`),
        h('div', { class: 'details-row' },
          h('span', { class: 'chip' }, icon('dex'), ` ${stats.especiesUnicas}/${stats.totalEspecies} species`),
          h('span', { class: 'chip' }, icon('sparkle'), ` ${stats.totalCapturas} caught`)),
        h('button', {
          class: 'btn btn-primary btn-block',
          type: 'button',
          onclick: () => {
            audio.stopMusic();
            onCaught(captura, stats);
          },
        }, 'Continue'));
      root.appendChild(card);
    }

    function ordinal(n) {
      const s = ['th', 'st', 'nd', 'rd'];
      const v = n % 100;
      return n + (s[(v - 20) % 10] || s[v] || s[0]);
    }

    function wait(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    /* ------------------------------- lifecycle --------------------------- */
    function exit(silent = false) {
      if (busy && !silent) return;
      destroy();
      audio.stopMusic();
      if (onExit) onExit();
    }

    function destroy() {
      destroyed = true;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      window.removeEventListener('deviceorientation', onOrientation);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('pgo:mutedchange', onMuteChange);
      audio.stopMusic();
    }

    function onMuteChange() {
      if (audio.isMuted()) return;
      audio.playMusic('battle');
    }

    function mount() {
      layoutBall();
      applyTransform();
      requestAnimationFrame(() => {
        layoutBall();
        applyTransform();
      });
      startCamera();
      audio.playMusic('battle');
      if (window.DeviceOrientationEvent) {
        window.addEventListener('deviceorientation', onOrientation);
      }
      document.addEventListener('pgo:mutedchange', onMuteChange);
      setTimeout(() => hint.classList.add('fade'), 7000);
      window.addEventListener('resize', onResize);
      if (p.categoria === 'L') {
        toast('A legendary Pokémon appeared!', 'success', 2600);
      }
    }

    mount();

    return {
      el: root,
      destroy() {
        destroy();
        root.remove();
      },
      spawn,
    };
  }

  PGO.createCapture = createCapture;
})(window);
