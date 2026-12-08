/* API client for the Pokémon GO Clone server. */
(function (global) {
  'use strict';
  const PGO = (global.PGO = global.PGO || {});

  class ApiError extends Error {
    constructor(status, code, message, extra) {
      super(message || 'Request failed');
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
      this.extra = extra || {};
    }
  }

  const TOKEN_KEY = 'pgo_token';
  let memoryToken = null;

  function storedToken() {
    try {
      return window.localStorage.getItem(TOKEN_KEY);
    } catch {
      return null; // storage can be unavailable (private mode / sandboxed iframe)
    }
  }

  function getToken() {
    return memoryToken || storedToken();
  }

  function setToken(token) {
    memoryToken = token || null;
    try {
      if (token) window.localStorage.setItem(TOKEN_KEY, token);
      else window.localStorage.removeItem(TOKEN_KEY);
    } catch { /* keep the in-memory token */ }
  }

  function clearToken() {
    setToken(null);
  }

  async function request(path, options = {}) {
    const opts = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    };
    const token = getToken();
    if (token) opts.headers.Authorization = `Bearer ${token}`;
    if (options.body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(path, opts);
    } catch (err) {
      throw new ApiError(0, 'SEM_CONEXAO', 'Cannot reach the game server. Check your connection.');
    }
    const text = await response.text();
    let payload = {};
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = {};
      }
    }
    if (!response.ok) {
      // Notify the app once when an authenticated request loses its session, so
      // it can clear state and return to the login screen instead of looping.
      if (response.status === 401 && options.auth !== false && getToken()) {
        document.dispatchEvent(new CustomEvent('pgo:unauthorized'));
      }
      throw new ApiError(response.status, payload.error || 'ERRO', payload.message || `Request failed (${response.status})`, payload);
    }
    return payload;
  }

  PGO.ApiError = ApiError;
  PGO.api = {
    getToken,
    setToken,
    clearToken,
    me: () => request('/api/me'),
    guest: async () => {
      const data = await request('/api/guest', { method: 'POST', body: {}, auth: false });
      if (data.token) setToken(data.token);
      return data;
    },
    login: async (login, senha) => {
      const data = await request('/api/login', { method: 'POST', body: { login, senha }, auth: false });
      if (data.token) setToken(data.token);
      return data;
    },
    register: async (payload) => {
      const data = await request('/api/register', { method: 'POST', body: payload, auth: false });
      if (data.token) setToken(data.token);
      return data;
    },
    logout: async () => {
      try {
        return await request('/api/logout', { method: 'POST', body: {} });
      } finally {
        clearToken();
      }
    },
    config: () => request('/api/config'),
    health: () => request('/api/health'),
    pokedex: () => request('/api/pokedex'),
    pokemon: (id) => request(`/api/pokemon/${id}`),
    captures: (pokemonId) => request(`/api/captures${pokemonId ? `?pokemonId=${pokemonId}` : ''}`),
    spawns: (lat, lng) => request(`/api/spawns?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`),
    catch: (spawnId, lat, lng) => request('/api/catch', { method: 'POST', body: { spawnId, lat, lng } }),
    stats: () => request('/api/stats'),
  };
})(window);
