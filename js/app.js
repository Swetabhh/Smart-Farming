(() => {
  'use strict';

  const {
    describeWmoCode,
    getDeviceLocation,
    reverseGeocode,
    searchLocations,
    fetchWeatherTelemetry,
    fetchHardwareTelemetry,
    createSimulatedHardwareSnapshot,
    connectHardwareWebSocket,
  } = window.AgroProviders;

  const { renderSparkline, renderHourlyChart } = window.AgroCharts;

  const state = {
    location: null, // { name, latitude, longitude, accuracyMeters }
    snapshot: null,
    unitSystem: 'C', // 'C' | 'F'
    chartMetric: 'temperature',
    mode: 'weather-api', // 'weather-api' | 'hardware-sim' | 'hardware-rest' | 'hardware-ws'
    hardwareEndpoint: '',
    refreshTimerId: null,
    closeWs: null,
  };

  const els = {
    sourceBadge: document.getElementById('btn-source-badge'),
    sourceLabel: document.getElementById('source-label'),
    locationName: document.getElementById('location-name'),
    locationCoords: document.getElementById('location-coords'),
    locationElevation: document.getElementById('location-elevation'),
    conditionIcon: document.getElementById('weather-condition-icon'),
    conditionText: document.getElementById('weather-condition-text'),
    lastUpdated: document.getElementById('last-updated'),
    statusBanner: document.getElementById('status-banner'),
    statusBannerText: document.getElementById('status-banner-text'),
    livePolite: document.getElementById('live-polite'),
    liveAlert: document.getElementById('live-alert'),

    valTemp: document.getElementById('val-temp'),
    valSoilTemp: document.getElementById('val-soil-temp'),
    valTempRange: document.getElementById('val-temp-range'),
    tempBadge: document.getElementById('temp-badge'),
    sparkTemp: document.getElementById('spark-temp'),

    valSoilMoisture: document.getElementById('val-soil-moisture'),
    valSoilVwc: document.getElementById('val-soil-vwc'),
    valSoilSub: document.getElementById('val-soil-sub'),
    soilBadge: document.getElementById('soil-badge'),
    soilMeterFill: document.getElementById('soil-meter-fill'),
    sparkSoil: document.getElementById('spark-soil'),

    valHumidity: document.getElementById('val-humidity'),
    valWind: document.getElementById('val-wind'),
    valDewPoint: document.getElementById('val-dew-point'),
    humidityBadge: document.getElementById('humidity-badge'),
    sparkHumidity: document.getElementById('spark-humidity'),

    valRain: document.getElementById('val-rain'),
    valRainProb: document.getElementById('val-rain-prob'),
    valRain24h: document.getElementById('val-rain-24h'),
    valRain7d: document.getElementById('val-rain-7d'),
    rainBadge: document.getElementById('rain-badge'),
    sparkRain: document.getElementById('spark-rain'),

    telemetryChart: document.getElementById('telemetry-chart'),
    chartCaption: document.getElementById('chart-caption'),
    advisoryList: document.getElementById('advisory-list'),
    forecastTbody: document.getElementById('forecast-tbody'),

    hwStatusBadge: document.getElementById('hw-status-badge'),
    hwActiveProvider: document.getElementById('hw-active-provider'),

    btnUnitToggle: document.getElementById('btn-unit-toggle'),
    btnThemeToggle: document.getElementById('btn-theme-toggle'),
    btnRefresh: document.getElementById('btn-refresh'),
    btnUseGps: document.getElementById('btn-use-gps'),
    btnLocation: document.getElementById('btn-location'),
    btnBannerRetry: document.getElementById('btn-banner-retry'),
    btnBannerSearch: document.getElementById('btn-banner-search'),
    btnOpenHardwareDialog: document.getElementById('btn-open-hardware-dialog'),
    btnConfigureHardware: document.getElementById('btn-configure-hardware'),

    dialogLocation: document.getElementById('dialog-location'),
    formLocationSearch: document.getElementById('form-location-search'),
    inputCitySearch: document.getElementById('input-city-search'),
    citySearchResults: document.getElementById('city-search-results'),
    btnDialogGps: document.getElementById('btn-dialog-gps'),

    dialogHardware: document.getElementById('dialog-hardware'),
    inputHwEndpoint: document.getElementById('input-hw-endpoint'),
    btnUseWeatherApi: document.getElementById('btn-use-weather-api'),
    btnSimulateHardware: document.getElementById('btn-simulate-hardware'),
  };

  function announce(message, urgent = false) {
    const target = urgent ? els.liveAlert : els.livePolite;
    if (!target) return;
    target.textContent = '';
    requestAnimationFrame(() => {
      target.textContent = message;
    });
  }

  function formatTemp(tempC) {
    if (tempC == null || Number.isNaN(tempC)) return '—';
    const val = state.unitSystem === 'F' ? (tempC * 9) / 5 + 32 : tempC;
    return `${val.toFixed(1)}°${state.unitSystem}`;
  }

  function computeDewPointC(tempC, humidityPct) {
    if (tempC == null || humidityPct == null || humidityPct <= 0) return null;
    const a = 17.625;
    const b = 243.04;
    const gamma = Math.log(humidityPct / 100) + (a * tempC) / (b + tempC);
    return (b * gamma) / (a - gamma);
  }

  function setBadge(el, text, variant) {
    el.textContent = text;
    el.className = `badge badge-${variant}`;
  }

  function showStatusBanner(message) {
    els.statusBannerText.textContent = message;
    els.statusBanner.hidden = false;
  }

  function hideStatusBanner() {
    els.statusBanner.hidden = true;
  }

  /* ── Theme Toggle (Modern Web Guidance pattern) ───────────────────────── */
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
    const current = getRenderedScheme();
    const target = current === 'dark' ? 'light' : 'dark';
    const system = getSystemScheme();

    try {
      if (target === system) {
        localStorage.removeItem('color-scheme');
        applyColorScheme('light dark');
      } else {
        localStorage.setItem('color-scheme', target);
        applyColorScheme(target);
      }
    } catch {
      applyColorScheme(target);
    }
    announce(`Switched to ${target} theme`);
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'color-scheme') {
      applyColorScheme(e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'light dark');
    }
  });

  /* ── Rendering ────────────────────────────────────────────────────────── */
  function renderLocationHeader() {
    const loc = state.location;
    if (!loc) return;

    els.locationName.textContent = loc.name;
    const accText = loc.accuracyMeters ? ` (±${loc.accuracyMeters}m)` : '';
    els.locationCoords.textContent = `${loc.latitude.toFixed(4)}°, ${loc.longitude.toFixed(4)}°${accText}`;

    const elev = state.snapshot?.elevationMeters;
    els.locationElevation.textContent = elev != null ? `Elevation: ${Math.round(elev)} m` : 'Elevation: —';
  }

  function renderTelemetry() {
    const snap = state.snapshot;
    if (!snap) return;
    const c = snap.current;
    const hourly = snap.hourly24h ?? [];

    // Source indicators
    const isHw = snap.source === 'hardware';
    els.sourceBadge.classList.toggle('is-hardware', isHw);
    els.sourceLabel.textContent = isHw ? 'Hardware Node · Active' : 'Weather API · Live';
    els.hwActiveProvider.textContent = snap.providerLabel;
    setBadge(els.hwStatusBadge, isHw ? 'Connected' : 'Standby', isHw ? 'ok' : 'neutral');

    // Weather condition & timestamp
    const wmo = describeWmoCode(c.weatherCode);
    els.conditionIcon.textContent = wmo.icon;
    els.conditionText.textContent = wmo.label;
    const syncedTime = new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(snap.syncedAt));
    els.lastUpdated.textContent = `Last synced: ${syncedTime}`;

    // 1. Temperature
    els.valTemp.textContent = formatTemp(c.temperatureC);
    els.valSoilTemp.textContent = formatTemp(c.soilTemperatureC);
    els.valTempRange.textContent =
      c.tempMinTodayC != null && c.tempMaxTodayC != null
        ? `${formatTemp(c.tempMinTodayC)} / ${formatTemp(c.tempMaxTodayC)}`
        : '—';

    if (c.temperatureC == null) {
      setBadge(els.tempBadge, 'No Data', 'neutral');
    } else if (c.temperatureC <= 4) {
      setBadge(els.tempBadge, 'Frost Risk', 'alert');
    } else if (c.temperatureC >= 35) {
      setBadge(els.tempBadge, 'Heat Stress', 'warn');
    } else {
      setBadge(els.tempBadge, 'Optimal', 'ok');
    }
    renderSparkline(
      els.sparkTemp,
      hourly.map((h) => h.temperatureC),
      'var(--color-temp)',
    );

    // 2. Soil Moisture
    const vwc = c.soilMoistureVwc;
    const moisturePct = vwc != null ? vwc * 100 : null;
    els.valSoilMoisture.textContent = moisturePct != null ? `${moisturePct.toFixed(1)}%` : '—';
    els.valSoilVwc.textContent = vwc != null ? `${vwc.toFixed(3)} m³/m³` : '—';
    els.valSoilSub.textContent =
      c.subsurfaceMoistureVwc != null ? `${(c.subsurfaceMoistureVwc * 100).toFixed(1)}%` : '—';

    const meterWidth = moisturePct != null ? Math.min(100, Math.max(0, (moisturePct / 50) * 100)) : 0;
    els.soilMeterFill.style.width = `${meterWidth.toFixed(1)}%`;

    if (moisturePct == null) {
      setBadge(els.soilBadge, 'No Data', 'neutral');
    } else if (moisturePct < 15) {
      setBadge(els.soilBadge, 'Dry · Irrigate', 'alert');
    } else if (moisturePct <= 38) {
      setBadge(els.soilBadge, 'Optimal', 'ok');
    } else {
      setBadge(els.soilBadge, 'Saturated', 'warn');
    }
    renderSparkline(
      els.sparkSoil,
      hourly.map((h) => (h.soilMoistureVwc != null ? h.soilMoistureVwc * 100 : null)),
      'var(--color-soil)',
    );

    // 3. Humidity
    const hum = c.humidityPct;
    els.valHumidity.textContent = hum != null ? `${Math.round(hum)}%` : '—';
    els.valWind.textContent = c.windSpeedKmh != null ? `${c.windSpeedKmh.toFixed(1)} km/h` : '—';
    const dewC = computeDewPointC(c.temperatureC, hum);
    els.valDewPoint.textContent = formatTemp(dewC);

    if (hum == null) {
      setBadge(els.humidityBadge, 'No Data', 'neutral');
    } else if (hum >= 85) {
      setBadge(els.humidityBadge, 'High · Fungal Risk', 'warn');
    } else if (hum < 30) {
      setBadge(els.humidityBadge, 'Low · Dry Air', 'warn');
    } else {
      setBadge(els.humidityBadge, 'Balanced', 'ok');
    }
    renderSparkline(
      els.sparkHumidity,
      hourly.map((h) => h.humidityPct),
      'var(--color-humidity)',
    );

    // 4. Rainfall & Probability
    const rainNow = c.rainfallMm ?? 0;
    const rainProbNow = Math.round(c.rainProbNowPct ?? 0);
    const rainPeak24h = Math.round(c.peakRainProb24hPct ?? 0);
    els.valRain.textContent = `${rainNow.toFixed(1)} mm`;
    els.valRainProb.textContent = `${rainProbNow}% chance now`;
    els.valRain24h.textContent = `${(c.rainNext24hMm ?? 0).toFixed(1)} mm / ${rainPeak24h}%`;
    els.valRain7d.textContent = `${(c.rain7dMm ?? 0).toFixed(1)} mm`;

    if (rainNow > 0) {
      setBadge(els.rainBadge, 'Raining Now', 'ok');
    } else if ((c.rainNext24hMm ?? 0) >= 2 || rainPeak24h >= 50) {
      setBadge(els.rainBadge, 'Rain Expected', 'ok');
    } else {
      setBadge(els.rainBadge, 'Dry Window', 'neutral');
    }
    const rainSeries = hourly.some((h) => (h.rainfallMm ?? 0) > 0)
      ? hourly.map((h) => h.rainfallMm ?? 0)
      : hourly.map((h) => h.rainProbPct ?? 0);
    renderSparkline(els.sparkRain, rainSeries, 'var(--color-rain)');

    renderChart();
    renderAdvisories();
    renderForecastTable();
  }

  function renderChart() {
    if (!state.snapshot) return;
    renderHourlyChart(els.telemetryChart, state.snapshot.hourly24h, state.chartMetric, state.unitSystem);

    const captions = {
      temperature: `Showing next 24 hours of air temperature (°${state.unitSystem}).`,
      soilMoisture: 'Showing next 24 hours of topsoil volumetric moisture (% at 0–1 cm).',
      humidity: 'Showing next 24 hours of relative air humidity (%).',
      rainfall: 'Showing next 24 hours of rainfall volume (mm bars) and rain probability (% dashed curve).',
    };
    els.chartCaption.textContent = captions[state.chartMetric] ?? '';
  }

  function renderAdvisories() {
    const c = state.snapshot?.current;
    if (!c) return;

    const items = [];
    const moisturePct = c.soilMoistureVwc != null ? c.soilMoistureVwc * 100 : null;

    if (c.rainNext24hMm >= 3) {
      items.push({
        variant: 'is-rain',
        title: 'Skip scheduled irrigation',
        body: `Approximately ${c.rainNext24hMm.toFixed(1)} mm of rainfall is forecast in the next 24 hours. Conserve water and let natural precipitation replenish the root zone.`,
      });
    } else if (moisturePct != null && moisturePct < 15) {
      items.push({
        variant: 'is-warn',
        title: 'Irrigation recommended',
        body: `Topsoil moisture is low (${moisturePct.toFixed(1)}%) with minimal rain expected. Schedule drip or sprinkler irrigation during cooler hours.`,
      });
    } else if (moisturePct != null) {
      items.push({
        variant: '',
        title: 'Soil moisture in healthy range',
        body: `Current topsoil moisture is ${moisturePct.toFixed(1)}% (${c.soilMoistureVwc.toFixed(3)} m³/m³). No immediate irrigation needed.`,
      });
    }

    if (c.humidityPct != null && c.humidityPct >= 85) {
      items.push({
        variant: 'is-warn',
        title: 'Elevated humidity alert',
        body: `Relative humidity is ${Math.round(c.humidityPct)}%. Monitor dense canopies for early blight or powdery mildew.`,
      });
    }

    if (c.temperatureC != null && c.temperatureC <= 4) {
      items.push({
        variant: 'is-warn',
        title: 'Frost protection advisory',
        body: `Air temperature is ${formatTemp(c.temperatureC)}. Protect sensitive seedlings and consider row covers overnight.`,
      });
    } else if (c.windSpeedKmh != null && c.windSpeedKmh <= 12 && (c.rainfallMm ?? 0) === 0) {
      items.push({
        variant: '',
        title: 'Good foliar spraying window',
        body: `Calm wind (${c.windSpeedKmh.toFixed(1)} km/h) and dry conditions minimize drift for nutrient or bio-pesticide application.`,
      });
    }

    const nodes = items.map((item) => {
      const li = document.createElement('li');
      li.className = `advisory-item ${item.variant}`.trim();
      const strong = document.createElement('strong');
      strong.textContent = item.title;
      const p = document.createElement('p');
      p.textContent = item.body;
      li.append(strong, p);
      return li;
    });

    els.advisoryList.replaceChildren(...nodes);
  }

  function renderForecastTable() {
    const days = state.snapshot?.daily7d ?? [];
    if (days.length === 0) return;

    const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

    const rows = days.map((d, idx) => {
      const tr = document.createElement('tr');
      const wmo = describeWmoCode(d.weatherCode);

      const tdDay = document.createElement('td');
      tdDay.textContent = idx === 0 ? 'Today' : dayFmt.format(new Date(`${d.date}T12:00:00`));

      const tdCond = document.createElement('td');
      tdCond.textContent = `${wmo.icon} ${wmo.label}`;

      const tdTemp = document.createElement('td');
      tdTemp.textContent = `${formatTemp(d.tempMinC)} / ${formatTemp(d.tempMaxC)}`;

      const tdRain = document.createElement('td');
      tdRain.textContent = `${(d.rainSumMm ?? 0).toFixed(1)} mm / ${Math.round(d.rainProbMaxPct ?? 0)}%`;

      tr.append(tdDay, tdCond, tdTemp, tdRain);
      return tr;
    });

    els.forecastTbody.replaceChildren(...rows);
  }

  /* ── Data Loading & Sync ──────────────────────────────────────────────── */
  async function loadTelemetryForLocation(loc) {
    state.location = loc;
    renderLocationHeader();
    hideStatusBanner();

    try {
      const weatherSnap = await fetchWeatherTelemetry(loc.latitude, loc.longitude);

      if (state.mode === 'hardware-rest' && state.hardwareEndpoint) {
        state.snapshot = await fetchHardwareTelemetry(state.hardwareEndpoint, weatherSnap);
      } else if (state.mode === 'hardware-sim') {
        state.snapshot = createSimulatedHardwareSnapshot(weatherSnap);
      } else {
        state.snapshot = weatherSnap;
      }

      renderLocationHeader();
      renderTelemetry();
      announce(`Dashboard updated for ${loc.name}`);
    } catch (err) {
      showStatusBanner(`Unable to fetch telemetry: ${err.message}`);
      announce(`Error loading telemetry: ${err.message}`, true);
    }
  }

  async function detectAndLoadDeviceLocation() {
    els.locationName.textContent = 'Requesting device GPS…';
    els.locationCoords.textContent = 'Waiting for browser permission';
    hideStatusBanner();

    try {
      const coords = await getDeviceLocation();
      const placeName = await reverseGeocode(coords.latitude, coords.longitude);
      await loadTelemetryForLocation({
        name: placeName,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracyMeters: coords.accuracyMeters,
      });
    } catch (err) {
      els.locationName.textContent = 'Location permission needed';
      els.locationCoords.textContent = 'GPS unavailable';
      showStatusBanner(err.message);
      announce(err.message, true);
    }
  }

  function startAutoRefresh() {
    if (state.refreshTimerId) clearInterval(state.refreshTimerId);
    state.refreshTimerId = setInterval(() => {
      if (state.location) {
        loadTelemetryForLocation(state.location);
      }
    }, 5 * 60 * 1000);
  }

  /* ── Event Listeners ──────────────────────────────────────────────────── */
  els.btnThemeToggle.addEventListener('click', toggleTheme);

  els.btnUnitToggle.addEventListener('click', () => {
    state.unitSystem = state.unitSystem === 'C' ? 'F' : 'C';
    els.btnUnitToggle.textContent = `°${state.unitSystem}`;
    els.btnUnitToggle.setAttribute('aria-pressed', String(state.unitSystem === 'F'));
    els.btnUnitToggle.setAttribute(
      'aria-label',
      `Switch temperature unit to ${state.unitSystem === 'C' ? 'Fahrenheit' : 'Celsius'}`,
    );
    renderTelemetry();
  });

  els.btnRefresh.addEventListener('click', () => {
    if (state.location) {
      loadTelemetryForLocation(state.location);
    } else {
      detectAndLoadDeviceLocation();
    }
  });

  els.btnUseGps.addEventListener('click', detectAndLoadDeviceLocation);
  els.btnBannerRetry.addEventListener('click', detectAndLoadDeviceLocation);

  // Chart metric tabs
  document.querySelectorAll('[data-chart-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-chart-metric]').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      state.chartMetric = btn.dataset.chartMetric;
      renderChart();
    });
  });

  // Dialog close buttons
  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => btn.closest('dialog')?.close());
  });

  // Location Search Dialog
  function openLocationDialog() {
    els.citySearchResults.replaceChildren();
    els.dialogLocation.showModal();
    els.inputCitySearch.focus();
  }

  els.btnLocation.addEventListener('click', openLocationDialog);
  els.btnBannerSearch.addEventListener('click', openLocationDialog);

  els.btnDialogGps.addEventListener('click', () => {
    els.dialogLocation.close();
    detectAndLoadDeviceLocation();
  });

  els.formLocationSearch.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = els.inputCitySearch.value.trim();
    if (!query) return;

    const loading = document.createElement('p');
    loading.className = 'card-subtitle';
    loading.textContent = 'Searching locations…';
    els.citySearchResults.replaceChildren(loading);

    try {
      const results = await searchLocations(query);
      if (results.length === 0) {
        const none = document.createElement('p');
        none.className = 'card-subtitle';
        none.textContent = 'No matching locations found. Try another city or region.';
        els.citySearchResults.replaceChildren(none);
        return;
      }

      const buttons = results.map((loc) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn search-result-btn';

        const nameSpan = document.createElement('span');
        nameSpan.textContent = loc.name;

        const coordSpan = document.createElement('span');
        coordSpan.className = 'mono';
        coordSpan.textContent = `${loc.latitude.toFixed(2)}°, ${loc.longitude.toFixed(2)}°`;

        btn.append(nameSpan, coordSpan);
        btn.addEventListener('click', () => {
          els.dialogLocation.close();
          loadTelemetryForLocation({
            name: loc.name,
            latitude: loc.latitude,
            longitude: loc.longitude,
          });
        });
        return btn;
      });

      els.citySearchResults.replaceChildren(...buttons);
    } catch (err) {
      const errEl = document.createElement('p');
      errEl.className = 'card-subtitle';
      errEl.textContent = `Search failed: ${err.message}`;
      els.citySearchResults.replaceChildren(errEl);
    }
  });

  // Hardware Dialog
  function openHardwareDialog() {
    els.dialogHardware.showModal();
  }

  els.sourceBadge.addEventListener('click', openHardwareDialog);
  els.btnOpenHardwareDialog.addEventListener('click', openHardwareDialog);
  els.btnConfigureHardware?.addEventListener('click', openHardwareDialog);

  els.btnUseWeatherApi.addEventListener('click', () => {
    state.closeWs?.();
    state.closeWs = null;
    state.mode = 'weather-api';
    state.hardwareEndpoint = '';
    els.dialogHardware.close();
    if (state.location) {
      loadTelemetryForLocation(state.location);
    }
  });

  els.btnSimulateHardware.addEventListener('click', () => {
    state.closeWs?.();
    state.closeWs = null;
    const endpoint = els.inputHwEndpoint.value.trim();

    if (/^wss?:\/\//i.test(endpoint)) {
      state.mode = 'hardware-ws';
      state.hardwareEndpoint = endpoint;
      els.dialogHardware.close();
      state.closeWs = connectHardwareWebSocket(
        endpoint,
        (data) => {
          if (!state.snapshot) return;
          state.snapshot = {
            ...structuredClone(state.snapshot),
            source: 'hardware',
            providerLabel: `HardwareSensorProvider (WS · ${data.deviceId || 'Node'})`,
            syncedAt: new Date().toISOString(),
            current: {
              ...state.snapshot.current,
              temperatureC: Number(data.temperatureC ?? state.snapshot.current.temperatureC),
              soilTemperatureC: Number(data.soilTemperatureC ?? state.snapshot.current.soilTemperatureC),
              soilMoistureVwc: Number(data.soilMoistureVwc ?? state.snapshot.current.soilMoistureVwc),
              subsurfaceMoistureVwc: Number(data.subsurfaceMoistureVwc ?? state.snapshot.current.subsurfaceMoistureVwc),
              humidityPct: Number(data.humidityPct ?? state.snapshot.current.humidityPct),
              rainfallMm: Number(data.rainfallMm ?? state.snapshot.current.rainfallMm ?? 0),
              windSpeedKmh: Number(data.windSpeedKmh ?? state.snapshot.current.windSpeedKmh),
            },
          };
          renderTelemetry();
        },
        (err) => showStatusBanner(err.message),
      );
      announce(`Connected WebSocket listener to ${endpoint}`);
      return;
    }

    if (endpoint) {
      state.mode = 'hardware-rest';
      state.hardwareEndpoint = endpoint;
    } else {
      state.mode = 'hardware-sim';
    }
    els.dialogHardware.close();
    if (state.location) {
      loadTelemetryForLocation(state.location);
    } else if (state.mode === 'hardware-sim') {
      state.location = { name: 'Demo Farm Field', latitude: 28.6139, longitude: 77.209 };
      loadTelemetryForLocation(state.location);
    }
  });

  // Initialize
  startAutoRefresh();
  detectAndLoadDeviceLocation();
})();
