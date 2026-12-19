(() => {
  'use strict';

  const STORAGE_KEYS = {
    location: 'agropulse_location',
    unit: 'agropulse_unit',
    hwEndpoint: 'agropulse_hw_endpoint',
    hwMode: 'agropulse_hw_mode',
  };

  function getSavedLocation() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.location);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveLocation(loc) {
    try {
      localStorage.setItem(STORAGE_KEYS.location, JSON.stringify(loc));
    } catch {
      // ignore
    }
  }

  function getUnitSystem() {
    try {
      return localStorage.getItem(STORAGE_KEYS.unit) === 'F' ? 'F' : 'C';
    } catch {
      return 'C';
    }
  }

  function setUnitSystem(unit) {
    try {
      localStorage.setItem(STORAGE_KEYS.unit, unit === 'F' ? 'F' : 'C');
    } catch {
      // ignore
    }
  }

  function formatTemp(tempC, unit = getUnitSystem()) {
    if (tempC == null || Number.isNaN(tempC)) return '—';
    const val = unit === 'F' ? (tempC * 9) / 5 + 32 : tempC;
    return `${val.toFixed(1)}°${unit}`;
  }

  function getHardwareConfig() {
    try {
      return {
        mode: localStorage.getItem(STORAGE_KEYS.hwMode) || 'weather-api',
        endpoint: localStorage.getItem(STORAGE_KEYS.hwEndpoint) || '',
      };
    } catch {
      return { mode: 'weather-api', endpoint: '' };
    }
  }

  function saveHardwareConfig(mode, endpoint = '') {
    try {
      localStorage.setItem(STORAGE_KEYS.hwMode, mode);
      localStorage.setItem(STORAGE_KEYS.hwEndpoint, endpoint);
    } catch {
      // ignore
    }
  }

  /* ── Theme Toggle ─────────────────────────────────────────────────────── */
  function getSystemScheme() {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function getRenderedScheme() {
    const meta = document.querySelector('meta[name="color-scheme"]');
    const content = meta?.getAttribute('content');
    if (content === 'dark' || content === 'light') return content;
    return getSystemScheme();
  }

  function applyColorScheme(schemeValue) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', schemeValue);
  }

  function toggleTheme() {
    const target = getRenderedScheme() === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem('color-scheme', target);
    } catch {
      // ignore
    }
    applyColorScheme(target);
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'color-scheme' && (e.newValue === 'light' || e.newValue === 'dark')) {
      applyColorScheme(e.newValue);
    }
  });

  function wireThemeAndUnitButtons(onUnitChange) {
    const themeBtn = document.getElementById('btn-theme-toggle');
    themeBtn?.addEventListener('click', toggleTheme);

    const unitBtn = document.getElementById('btn-unit-toggle');
    if (unitBtn) {
      const updateUnitLabel = () => {
        const u = getUnitSystem();
        unitBtn.textContent = `°${u}`;
        unitBtn.setAttribute('aria-pressed', String(u === 'F'));
      };
      updateUnitLabel();
      unitBtn.addEventListener('click', () => {
        const next = getUnitSystem() === 'C' ? 'F' : 'C';
        setUnitSystem(next);
        updateUnitLabel();
        onUnitChange?.(next);
      });
    }
  }

  /**
   * Resolves the user's location (cached or fresh GPS) and fetches telemetry
   * respecting the saved hardware mode.
   */
  async function loadTelemetry({ forceGps = false } = {}) {
    const {
      getDeviceLocation,
      reverseGeocode,
      fetchWeatherTelemetry,
      fetchHardwareTelemetry,
      createSimulatedHardwareSnapshot,
    } = window.AgroProviders;

    let loc = forceGps ? null : getSavedLocation();
    if (!loc) {
      const coords = await getDeviceLocation();
      const name = await reverseGeocode(coords.latitude, coords.longitude);
      loc = {
        name,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracyMeters: coords.accuracyMeters,
      };
      saveLocation(loc);
    }

    const weatherSnap = await fetchWeatherTelemetry(loc.latitude, loc.longitude);
    const hw = getHardwareConfig();
    let snapshot = weatherSnap;

    if (hw.mode === 'hardware-rest' && hw.endpoint) {
      snapshot = await fetchHardwareTelemetry(hw.endpoint, weatherSnap);
    } else if (hw.mode === 'hardware-sim') {
      snapshot = createSimulatedHardwareSnapshot(weatherSnap);
    }

    return { location: loc, snapshot };
  }

  function renderLocationChip(loc, snapshot) {
    const nameEl = document.getElementById('location-name');
    const coordsEl = document.getElementById('location-coords');
    const elevEl = document.getElementById('location-elevation');
    const updatedEl = document.getElementById('last-updated');
    const sourceBadge = document.getElementById('btn-source-badge');
    const sourceLabel = document.getElementById('source-label');

    if (nameEl && loc) nameEl.textContent = loc.name;
    if (coordsEl && loc) {
      coordsEl.textContent = `${loc.latitude.toFixed(4)}°, ${loc.longitude.toFixed(4)}°`;
    }
    if (elevEl) {
      elevEl.textContent =
        snapshot?.elevationMeters != null
          ? `Elevation: ${Math.round(snapshot.elevationMeters)} m`
          : 'Elevation: —';
    }
    if (updatedEl && snapshot?.syncedAt) {
      const t = new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(snapshot.syncedAt));
      updatedEl.textContent = `Last synced: ${t}`;
    }
    if (sourceBadge && sourceLabel && snapshot) {
      const isHw = snapshot.source === 'hardware';
      sourceBadge.classList.toggle('is-hardware', isHw);
      sourceLabel.textContent = isHw ? 'Hardware Node · Active' : 'Weather API · Live';
    }
  }

  /**
   * Returns a helper path that works on both clean routes (server.py / Firebase Hosting)
   * and direct file:// previews.
   */
  function routeHref(name) {
    if (window.location.protocol === 'file:') {
      return `${name}.html`;
    }
    return `/${name}`;
  }

  window.AgroCommon = {
    getSavedLocation,
    saveLocation,
    getUnitSystem,
    setUnitSystem,
    formatTemp,
    getHardwareConfig,
    saveHardwareConfig,
    toggleTheme,
    wireThemeAndUnitButtons,
    loadTelemetry,
    renderLocationChip,
    routeHref,
  };
})();
