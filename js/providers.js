(() => {
  'use strict';

  const WMO_CODES = new Map([
    [0, { label: 'Clear sky', icon: '☀️' }],
    [1, { label: 'Mainly clear', icon: '🌤️' }],
    [2, { label: 'Partly cloudy', icon: '⛅' }],
    [3, { label: 'Overcast', icon: '☁️' }],
    [45, { label: 'Fog', icon: '🌫️' }],
    [48, { label: 'Depositing rime fog', icon: '🌫️' }],
    [51, { label: 'Light drizzle', icon: '🌦️' }],
    [53, { label: 'Moderate drizzle', icon: '🌦️' }],
    [55, { label: 'Dense drizzle', icon: '🌧️' }],
    [61, { label: 'Slight rain', icon: '🌧️' }],
    [63, { label: 'Moderate rain', icon: '🌧️' }],
    [65, { label: 'Heavy rain', icon: '🌧️' }],
    [71, { label: 'Slight snow', icon: '🌨️' }],
    [73, { label: 'Moderate snow', icon: '🌨️' }],
    [75, { label: 'Heavy snow', icon: '❄️' }],
    [80, { label: 'Slight rain showers', icon: '🌦️' }],
    [81, { label: 'Moderate rain showers', icon: '🌧️' }],
    [82, { label: 'Violent rain showers', icon: '⛈️' }],
    [95, { label: 'Thunderstorm', icon: '⛈️' }],
    [96, { label: 'Thunderstorm with hail', icon: '⛈️' }],
    [99, { label: 'Heavy hailstorm', icon: '⛈️' }],
  ]);

  function describeWmoCode(code) {
    return WMO_CODES.get(Number(code)) ?? { label: 'Variable conditions', icon: '🌤️' };
  }

  async function fetchJson(url, timeoutMs = 8000) {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    }
    return response.json();
  }

  /**
   * Requests the device's current GPS / network coordinates via Geolocation API.
   */
  function getDeviceLocation() {
    if (!('geolocation' in navigator)) {
      return Promise.reject(new Error('Geolocation is not supported by this browser.'));
    }

    const { promise, resolve, reject } = Promise.withResolvers();
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: Math.round(pos.coords.accuracy),
        });
      },
      (err) => {
        const messages = {
          1: 'Location permission was denied. Enable GPS access or search a location manually.',
          2: 'Device location is currently unavailable.',
          3: 'Location request timed out. Please retry or search manually.',
        };
        reject(new Error(messages[err.code] || 'Unable to determine device location.', { cause: err }));
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 120000,
      },
    );
    return promise;
  }

  /**
   * Best-effort reverse geocoding to turn coordinates into a readable place name.
   */
  async function reverseGeocode(latitude, longitude) {
    try {
      const params = new URLSearchParams({
        latitude: String(latitude),
        longitude: String(longitude),
        localityLanguage: 'en',
      });
      const data = await fetchJson(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?${params}`,
        5000,
      );
      const parts = [data.city || data.locality, data.principalSubdivision, data.countryCode].filter(Boolean);
      return parts.length > 0 ? parts.join(', ') : `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`;
    } catch {
      return `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`;
    }
  }

  /**
   * Searches locations by name using Open-Meteo Geocoding API.
   */
  async function searchLocations(query) {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const params = new URLSearchParams({
      name: trimmed,
      count: '6',
      language: 'en',
      format: 'json',
    });
    const data = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?${params}`, 6000);
    return (data.results ?? []).map((item) => ({
      name: [item.name, item.admin1, item.country].filter(Boolean).join(', '),
      latitude: item.latitude,
      longitude: item.longitude,
    }));
  }

  /**
   * Fetches real-time weather and soil telemetry from Open-Meteo and normalizes it
   * into the unified AgroPulse TelemetrySnapshot shape.
   */
  async function fetchWeatherTelemetry(latitude, longitude) {
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: [
        'temperature_2m',
        'relative_humidity_2m',
        'rain',
        'precipitation',
        'weather_code',
        'wind_speed_10m',
        'soil_moisture_0_to_1cm',
      ].join(','),
      hourly: [
        'temperature_2m',
        'relative_humidity_2m',
        'rain',
        'precipitation',
        'precipitation_probability',
        'soil_moisture_0_to_1cm',
        'soil_moisture_1_to_3cm',
        'soil_temperature_0cm',
      ].join(','),
      daily: [
        'temperature_2m_max',
        'temperature_2m_min',
        'precipitation_sum',
        'rain_sum',
        'precipitation_probability_max',
        'weather_code',
      ].join(','),
      timezone: 'auto',
      forecast_days: '7',
    });

    const raw = await fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`, 9000);
    const current = raw.current ?? {};
    const hourly = raw.hourly ?? {};
    const daily = raw.daily ?? {};

    // Align 24h window to the current hour returned by Open-Meteo
    const hourlyTimes = hourly.time ?? [];
    const currentHourPrefix = typeof current.time === 'string' ? current.time.slice(0, 13) : '';
    let startIdx = hourlyTimes.findIndex((t) => t.startsWith(currentHourPrefix));
    if (startIdx < 0) startIdx = 0;
    const endIdx = Math.min(startIdx + 24, hourlyTimes.length);

    const next24h = [];
    for (let i = startIdx; i < endIdx; i++) {
      const precipMm = hourly.precipitation?.[i] ?? hourly.rain?.[i] ?? 0;
      next24h.push({
        time: hourlyTimes[i],
        temperatureC: hourly.temperature_2m?.[i] ?? null,
        humidityPct: hourly.relative_humidity_2m?.[i] ?? null,
        rainfallMm: precipMm,
        rainProbPct: hourly.precipitation_probability?.[i] ?? 0,
        soilMoistureVwc: hourly.soil_moisture_0_to_1cm?.[i] ?? null,
        subsurfaceMoistureVwc: hourly.soil_moisture_1_to_3cm?.[i] ?? null,
        soilTemperatureC: hourly.soil_temperature_0cm?.[i] ?? null,
      });
    }

    const forecastDays = (daily.time ?? []).map((dateStr, idx) => ({
      date: dateStr,
      tempMaxC: daily.temperature_2m_max?.[idx] ?? null,
      tempMinC: daily.temperature_2m_min?.[idx] ?? null,
      rainSumMm: daily.precipitation_sum?.[idx] ?? daily.rain_sum?.[idx] ?? 0,
      rainProbMaxPct: daily.precipitation_probability_max?.[idx] ?? 0,
      weatherCode: daily.weather_code?.[idx] ?? 0,
    }));

    const rainNext24hMm = next24h.reduce((sum, pt) => sum + (Number(pt.rainfallMm) || 0), 0);
    const peakRainProb24hPct = next24h.reduce((max, pt) => Math.max(max, Number(pt.rainProbPct) || 0), 0);
    const rain7dMm = forecastDays.reduce((sum, d) => sum + (Number(d.rainSumMm) || 0), 0);

    return {
      source: 'weather-api',
      providerLabel: 'WeatherApiProvider (Open-Meteo)',
      syncedAt: new Date().toISOString(),
      timezone: raw.timezone ?? 'UTC',
      elevationMeters: raw.elevation ?? null,
      current: {
        temperatureC: current.temperature_2m ?? null,
        soilTemperatureC: next24h[0]?.soilTemperatureC ?? null,
        soilMoistureVwc: current.soil_moisture_0_to_1cm ?? next24h[0]?.soilMoistureVwc ?? null,
        subsurfaceMoistureVwc: next24h[0]?.subsurfaceMoistureVwc ?? null,
        humidityPct: current.relative_humidity_2m ?? null,
        rainfallMm: current.precipitation ?? current.rain ?? 0,
        rainProbNowPct: next24h[0]?.rainProbPct ?? 0,
        windSpeedKmh: current.wind_speed_10m ?? null,
        weatherCode: current.weather_code ?? 0,
        tempMinTodayC: forecastDays[0]?.tempMinC ?? null,
        tempMaxTodayC: forecastDays[0]?.tempMaxC ?? null,
        rainNext24hMm,
        peakRainProb24hPct,
        rain7dMm,
      },
      hourly24h: next24h,
      daily7d: forecastDays,
    };
  }

  /**
   * Fetches telemetry from a user-supplied hardware REST endpoint when connected later.
   */
  async function fetchHardwareTelemetry(endpointUrl, fallbackSnapshot) {
    const data = await fetchJson(endpointUrl, 5000);
    const base = fallbackSnapshot ? structuredClone(fallbackSnapshot) : {
      hourly24h: [],
      daily7d: [],
      current: {},
    };

    return {
      ...base,
      source: 'hardware',
      providerLabel: `HardwareSensorProvider (${data.deviceId || 'Custom Node'})`,
      syncedAt: new Date().toISOString(),
      current: {
        ...base.current,
        temperatureC: Number(data.temperatureC ?? base.current.temperatureC),
        soilTemperatureC: Number(data.soilTemperatureC ?? base.current.soilTemperatureC),
        soilMoistureVwc: Number(data.soilMoistureVwc ?? base.current.soilMoistureVwc),
        subsurfaceMoistureVwc: Number(data.subsurfaceMoistureVwc ?? base.current.subsurfaceMoistureVwc),
        humidityPct: Number(data.humidityPct ?? base.current.humidityPct),
        rainfallMm: Number(data.rainfallMm ?? base.current.rainfallMm ?? 0),
        windSpeedKmh: Number(data.windSpeedKmh ?? base.current.windSpeedKmh),
      },
    };
  }

  /**
   * Generates a realistic simulated hardware reading based on the current snapshot
   * so the user can preview how their hardware node will override the live weather feed.
   */
  function createSimulatedHardwareSnapshot(baseSnapshot) {
    const clone = structuredClone(baseSnapshot);
    clone.source = 'hardware';
    clone.providerLabel = 'HardwareSensorProvider (Simulated Node #01)';
    clone.syncedAt = new Date().toISOString();
    clone.current.temperatureC = Number(((clone.current.temperatureC ?? 24) + 0.8).toFixed(1));
    clone.current.soilTemperatureC = Number(((clone.current.soilTemperatureC ?? 21) - 0.5).toFixed(1));
    clone.current.soilMoistureVwc = 0.285;
    clone.current.subsurfaceMoistureVwc = 0.312;
    clone.current.humidityPct = Math.min(98, Math.round((clone.current.humidityPct ?? 60) + 4));
    clone.current.rainfallMm = Number((clone.current.rainfallMm ?? 0).toFixed(1));
    return clone;
  }

  /**
   * Connects to a local Wi-Fi WebSocket stream (e.g. ws://192.168.1.50:81)
   * for real-time hardware pushes from ESP32 / Raspberry Pi.
   */
  function connectHardwareWebSocket(wsUrl, onReading, onError) {
    const socket = new WebSocket(wsUrl);
    socket.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(event.data);
        onReading(data);
      } catch (err) {
        onError?.(new Error('Invalid JSON from hardware WebSocket', { cause: err }));
      }
    });
    socket.addEventListener('error', () => {
      onError?.(new Error(`WebSocket connection failed for ${wsUrl}`));
    });
    return () => socket.close();
  }

  window.AgroProviders = {
    describeWmoCode,
    getDeviceLocation,
    reverseGeocode,
    searchLocations,
    fetchWeatherTelemetry,
    fetchHardwareTelemetry,
    createSimulatedHardwareSnapshot,
    connectHardwareWebSocket,
  };
})();
