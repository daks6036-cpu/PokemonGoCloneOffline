/* Sound manager — uses the original Android raw resources (res/raw). */
(function (global) {
  'use strict';
  const PGO = (global.PGO = global.PGO || {});

  const FILES = {
    splash: '/assets/sound/abertura2.ogg',
    menu: '/assets/sound/tema_menu.ogg',
    map: '/assets/sound/tema_rota_1.ogg',
    battle: '/assets/sound/battle.ogg',
    throw: '/assets/sound/arremesso.wav',
    bounce: '/assets/sound/quicando.wav',
    success: '/assets/sound/sucesso.wav',
  };

  const MUSIC = new Set(['splash', 'menu', 'map', 'battle']);

  let muted = false;
  try {
    muted = localStorage.getItem('pgo_muted') === '1';
  } catch { /* storage unavailable */ }

  const music = {};      // name -> HTMLAudioElement (looping music)
  let currentMusic = null;

  function canPlay() {
    return !muted;
  }

  function getMusic(name) {
    if (!music[name]) {
      const audio = new Audio(FILES[name]);
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = name === 'battle' ? 0.35 : 0.28;
      music[name] = audio;
    }
    return music[name];
  }

  function stopMusic() {
    if (!currentMusic) return;
    const audio = music[currentMusic];
    if (audio) {
      audio.pause();
      try { audio.currentTime = 0; } catch { /* ignore */ }
    }
    currentMusic = null;
  }

  async function playMusic(name) {
    if (!canPlay() || !FILES[name]) return;
    if (currentMusic === name) {
      const audio = music[name];
      if (audio && audio.paused) audio.play().catch(() => {});
      return;
    }
    stopMusic();
    const audio = getMusic(name);
    currentMusic = name;
    try {
      await audio.play();
    } catch {
      // Autoplay blocked until the first user gesture: retry on the next interaction.
      currentMusic = null;
      const retry = () => {
        document.removeEventListener('pointerdown', retry);
        document.removeEventListener('keydown', retry);
        playMusic(name);
      };
      document.addEventListener('pointerdown', retry, { once: true });
      document.addEventListener('keydown', retry, { once: true });
    }
  }

  function play(name, { volume = 0.6, restart = false } = {}) {
    if (!canPlay() || !FILES[name]) return null;
    const audio = new Audio(FILES[name]);
    audio.volume = Math.max(0, Math.min(1, volume));
    audio.play().catch(() => {});
    if (restart && audio.currentTime) audio.currentTime = 0;
    return audio;
  }

  function stopAll() {
    stopMusic();
    Object.values(music).forEach((a) => a.pause());
  }

  function setMuted(value) {
    muted = !!value;
    try { localStorage.setItem('pgo_muted', muted ? '1' : '0'); } catch { /* ignore */ }
    if (muted) stopAll();
    document.dispatchEvent(new CustomEvent('pgo:mutedchange', { detail: { muted } }));
  }

  function toggleMuted() {
    setMuted(!muted);
    if (!muted) {
      const route = (location.hash || '').replace('#', '');
      if (route.startsWith('/map')) playMusic('map');
    }
    return muted;
  }

  /** Call once from a user gesture so later programmatic playback is allowed. */
  function unlock() {
    if (muted) return;
    // Playing a near-silent buffer unlocks most browsers' audio policies.
    const a = new Audio(FILES.menu);
    a.volume = 0;
    a.play().then(() => { a.pause(); }).catch(() => {});
  }

  PGO.audio = {
    isMuted: () => muted,
    toggleMuted,
    setMuted,
    playMusic,
    stopMusic,
    stopAll,
    play,
    unlock,
    FILES,
    get currentMusic() { return currentMusic; },
  };
})(window);
