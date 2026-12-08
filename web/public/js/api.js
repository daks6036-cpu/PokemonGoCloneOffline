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

  async function request(path, options = {}) {
    const opts = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    };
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
      throw new ApiError(response.status, payload.error || 'ERRO', payload.message || `Request failed (${response.status})`, payload);
    }
    return payload;
  }

  PGO.ApiError = ApiError;
  PGO.api = {
    me: () => request('/api/me'),
    login: (login, senha) => request('/api/login', { method: 'POST', body: { login, senha } }),
    register: (data) => request('/api/register', { method: 'POST', body: data }),
    logout: () => request('/api/logout', { method: 'POST', body: {} }),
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
