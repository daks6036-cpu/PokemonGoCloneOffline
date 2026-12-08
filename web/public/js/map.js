/* Leaflet map wrappers: main game map and capture-location map. */
(function (global) {
  'use strict';
  const PGO = (global.PGO = global.PGO || {});
  const h = PGO.ui.h;

  const TILES = {
    satellite: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    ],
    streets: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
  };

  function tileLayer(kind) {
    if (kind === 'streets') {
      return L.tileLayer(TILES.streets[0], {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      });
    }
    const imagery = L.tileLayer(TILES.satellite[0], {
      maxZoom: 19,
      attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
    });
    const labels = L.tileLayer(TILES.satellite[1], { maxZoom: 19, opacity: 0.9 });
    return L.layerGroup([imagery, labels]);
  }

  function baseMap(el, { center, zoom = 17, layer = 'satellite' } = {}) {
    const map = L.map(el, {
      center,
      zoom,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: false,
      zoomSnap: 0.25,
      wheelPxPerZoomLevel: 90,
    });
    let current = tileLayer(layer);
    current.addTo(map);
    let kind = layer;
    return {
      map,
      get layer() { return kind; },
      setLayer(next) {
        if (next === kind) return;
        map.removeLayer(current);
        current = tileLayer(next);
        current.addTo(map);
        kind = next;
      },
      toggleLayer() {
        this.setLayer(kind === 'satellite' ? 'streets' : 'satellite');
        return kind;
      },
    };
  }

  function playerIcon(avatar) {
    return L.divIcon({
      className: 'player-div-icon',
      html: `<div class="player-marker"><div class="avatar"><img src="${avatar}" alt="You"></div></div>`,
      iconSize: [40, 40],
      iconAnchor: [20, 20],
    });
  }

  class GameMap {
    constructor(el, { onSpawnClick, avatar, center, zoom } = {}) {
      this.base = baseMap(el, { center, zoom });
      this.map = this.base.map;
      this.avatar = avatar || '/assets/img/male.png';
      this.onSpawnClick = onSpawnClick || (() => {});
      this.spawnLayer = L.layerGroup().addTo(this.map);
      this.playerMarker = null;
      this.spawnMarkers = new Map();
      this.spawns = [];
      this.position = center ? { lat: center[0], lng: center[1] } : null;

      this.map.on('click', () => {
        if (this.onMapClick) this.onMapClick();
      });
    }

    setPlayer(lat, lng, { recenter = false, animate = false } = {}) {
      this.position = { lat, lng };
      const latlng = [lat, lng];
      if (!this.playerMarker) {
        this.playerMarker = L.marker(latlng, {
          icon: playerIcon(this.avatar),
          interactive: false,
          zIndexOffset: 1000,
        }).addTo(this.map);
      } else {
        this.playerMarker.setLatLng(latlng);
      }
      if (recenter) {
        if (animate) this.map.flyTo(latlng, Math.max(this.map.getZoom(), 17), { duration: 0.8 });
        else this.map.setView(latlng, Math.max(this.map.getZoom(), 17), { animate: false });
      }
    }

    setAvatar(avatar) {
      this.avatar = avatar;
      if (this.playerMarker) this.playerMarker.setIcon(playerIcon(avatar));
    }

    setSpawns(spawns) {
      this.spawns = spawns || [];
      this.spawnLayer.clearLayers();
      this.spawnMarkers.clear();
      for (const spawn of this.spawns) {
        const p = spawn.pokemon;
        const legendary = p.categoria === 'L';
        const dist = spawn.distancia;
        const marker = L.marker([spawn.lat, spawn.lng], {
          icon: L.divIcon({
            className: 'spawn-div-icon',
            html: `
              <div class="spawn-marker ${legendary ? 'legendary' : ''}">
                ${dist <= 150 ? '<span class="near-ring"></span>' : ''}
                <span class="spawn-label ${dist > 150 ? 'too-far' : ''}">${dist <= 150 ? p.nome : `${PGO.ui.formatDistance(dist)}`}</span>
                <img src="${p.icone}" alt="${p.nome}" draggable="false">
              </div>`,
            iconSize: [58, 58],
            iconAnchor: [29, 30],
          }),
          riseOnHover: true,
          title: p.nome,
        });
        marker.on('click', () => this.onSpawnClick(spawn, marker));
        marker.addTo(this.spawnLayer);
        this.spawnMarkers.set(spawn.id, marker);
      }
    }

    removeSpawn(spawnId) {
      const marker = this.spawnMarkers.get(spawnId);
      if (marker) {
        this.spawnLayer.removeLayer(marker);
        this.spawnMarkers.delete(spawnId);
      }
      this.spawns = this.spawns.filter((s) => s.id !== spawnId);
    }

    recenter(animate = true) {
      if (!this.position) return;
      this.map.flyTo([this.position.lat, this.position.lng], Math.max(this.map.getZoom(), 17), { duration: animate ? 0.7 : 0 });
    }

    setLayer(kind) { this.base.setLayer(kind); }
    get layer() { return this.base.layer; }
    toggleLayer() { return this.base.toggleLayer(); }

    invalidate() { this.map.invalidateSize(); }
    destroy() {
      if (this.map) this.map.remove();
      this.map = null;
    }
  }

  /** Read-only map that plots captured Pokémon. */
  class CapturesMap {
    constructor(el, { center, zoom = 16, layer = 'satellite' } = {}) {
      this.base = baseMap(el, { center, zoom, layer });
      this.map = this.base.map;
      this.markers = [];
      this.bounds = null;
    }

    plot(captures) {
      for (const m of this.markers) this.map.removeLayer(m);
      this.markers = [];
      const bounds = [];
      for (const c of captures) {
        const marker = L.marker([c.latitude, c.longitude], {
          icon: L.divIcon({
            className: 'capture-div',
            html: `<div class="capture-pin"><img src="${c.pokemon.icone}" alt="${c.pokemon.nome}"></div>`,
            iconSize: [34, 34],
            iconAnchor: [17, 28],
          }),
          title: c.pokemon.nome,
        });
        marker.bindPopup(
          `<b>${c.pokemon.nome}</b><br>${c.dtCaptura}<br>` +
          `<span style="color:#94a3b8">${c.latitude.toFixed(5)}, ${c.longitude.toFixed(5)}</span>`,
        );
        marker.addTo(this.map);
        this.markers.push(marker);
        bounds.push([c.latitude, c.longitude]);
      }
      if (bounds.length > 1) this.map.fitBounds(bounds, { padding: [50, 50], maxZoom: 17 });
      else if (bounds.length === 1) this.map.setView(bounds[0], 17);
      return bounds.length;
    }

    invalidate() { this.map.invalidateSize(); }
    destroy() {
      if (this.map) this.map.remove();
      this.map = null;
    }
  }

  PGO.GameMap = GameMap;
  PGO.CapturesMap = CapturesMap;
})(window);
