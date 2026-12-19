(() => {
  'use strict';

  function clamp(val, min = 0, max = 100) {
    return Math.min(max, Math.max(min, Math.round(val)));
  }

  function classifyScore(score) {
    if (score >= 70) return { level: 'High', variant: 'alert' };
    if (score >= 40) return { level: 'Moderate', variant: 'warn' };
    return { level: 'Low', variant: 'ok' };
  }

  function computeDewPointC(tempC, humidityPct) {
    if (tempC == null || humidityPct == null || humidityPct <= 0) return null;
    const a = 17.625;
    const b = 243.04;
    const gamma = Math.log(humidityPct / 100) + (a * tempC) / (b + tempC);
    return (b * gamma) / (a - gamma);
  }

  /**
   * Computes Heat Index / apparent temperature stress factor in Celsius.
   */
  function computeHeatIndexC(tempC, humidityPct) {
    if (tempC == null || humidityPct == null) return tempC ?? 0;
    if (tempC < 26) return tempC;
    const tF = (tempC * 9) / 5 + 32;
    const r = humidityPct;
    const hiF =
      -42.379 +
      2.04901523 * tF +
      10.14333127 * r -
      0.22475541 * tF * r -
      0.00683783 * tF * tF -
      0.05481717 * r * r +
      0.00122874 * tF * tF * r +
      0.00085282 * tF * r * r -
      0.00000199 * tF * tF * r * r;
    return ((hiF - 32) * 5) / 9;
  }

  /**
   * Computes 4 agronomic farm risk scores (0–100) from a TelemetrySnapshot:
   * - Disease Risk (fungal/blight conditions: high humidity, leaf wetness, mild temp)
   * - Pest Activity (breeding favorability: warm temp, moderate humidity, calm wind)
   * - Heat Stress (Heat Index + soil surface temperature)
   * - Flood Risk (soil saturation + rainfall intensity + 24h & 7d accumulation)
   */
  function computeFarmRisks(snapshot) {
    const c = snapshot?.current ?? {};
    const tempC = Number(c.temperatureC ?? 22);
    const soilTempC = Number(c.soilTemperatureC ?? tempC - 2);
    const hum = Number(c.humidityPct ?? 55);
    const vwc = Number(c.soilMoistureVwc ?? 0.25);
    const subVwc = Number(c.subsurfaceMoistureVwc ?? vwc);
    const moisturePct = vwc * 100;
    const rainNow = Number(c.rainfallMm ?? 0);
    const rain24h = Number(c.rainNext24hMm ?? 0);
    const rain7d = Number(c.rain7dMm ?? 0);
    const rainProb = Number(c.peakRainProb24hPct ?? 0);
    const wind = Number(c.windSpeedKmh ?? 8);
    const dewC = computeDewPointC(tempC, hum) ?? tempC - 6;
    const dewSpread = Math.max(0, tempC - dewC);

    // 1. Disease Risk (Fungal / Blight / Mildew)
    let diseaseScore = 0;
    if (hum >= 85) diseaseScore += 45;
    else if (hum >= 70) diseaseScore += 28;
    else if (hum >= 55) diseaseScore += 12;

    if (tempC >= 15 && tempC <= 28) diseaseScore += 25;
    else if (tempC >= 10 && tempC <= 32) diseaseScore += 12;

    if (dewSpread <= 2.5) diseaseScore += 18;
    else if (dewSpread <= 5) diseaseScore += 8;

    if (rainNow > 0 || rain24h >= 5) diseaseScore += 15;
    diseaseScore = clamp(diseaseScore);
    const diseaseCls = classifyScore(diseaseScore);

    // 2. Pest Activity (Insects / Aphids / Mites / Borers)
    let pestScore = 0;
    if (tempC >= 24 && tempC <= 34) pestScore += 42;
    else if (tempC >= 18 && tempC < 24) pestScore += 26;
    else if (tempC > 34) pestScore += 18;

    if (hum >= 40 && hum <= 75) pestScore += 24;
    else if (hum > 75) pestScore += 14;
    else pestScore += 10;

    if (wind <= 10) pestScore += 18;
    else if (wind <= 18) pestScore += 9;

    if (rain24h < 2) pestScore += 16;
    pestScore = clamp(pestScore);
    const pestCls = classifyScore(pestScore);

    // 3. Heat Stress (Crop Canopy & Root Zone)
    const heatIndexC = computeHeatIndexC(tempC, hum);
    let heatScore = 0;
    if (heatIndexC >= 40) heatScore += 70;
    else if (heatIndexC >= 35) heatScore += 52;
    else if (heatIndexC >= 31) heatScore += 34;
    else if (heatIndexC >= 27) heatScore += 16;

    if (soilTempC >= 35) heatScore += 22;
    else if (soilTempC >= 30) heatScore += 12;

    if (moisturePct < 15) heatScore += 15;
    else if (moisturePct < 20) heatScore += 8;

    heatScore = clamp(heatScore);
    const heatCls = classifyScore(heatScore);

    // 4. Flood / Waterlogging Risk
    let floodScore = 0;
    const avgSatPct = ((vwc + subVwc) / 2) * 100;
    if (avgSatPct >= 45) floodScore += 38;
    else if (avgSatPct >= 38) floodScore += 24;
    else if (avgSatPct >= 30) floodScore += 10;

    if (rainNow >= 10) floodScore += 35;
    else if (rainNow >= 3) floodScore += 20;
    else if (rainNow > 0) floodScore += 8;

    if (rain24h >= 35) floodScore += 30;
    else if (rain24h >= 15) floodScore += 18;
    else if (rain24h >= 5) floodScore += 8;

    if (rain7d >= 80) floodScore += 15;
    else if (rain7d >= 40) floodScore += 8;

    if (rainProb >= 75 && rain24h >= 5) floodScore += 8;

    floodScore = clamp(floodScore);
    const floodCls = classifyScore(floodScore);

    return {
      diseaseRisk: {
        score: diseaseScore,
        level: diseaseCls.level,
        variant: diseaseCls.variant,
        summary:
          diseaseScore >= 70
            ? 'High fungal pressure (blight/mildew). Inspect dense canopies and avoid overhead irrigation.'
            : diseaseScore >= 40
              ? 'Moderate moisture and temperature favor spore development. Monitor lower leaves closely.'
              : 'Dry air or unfavorable temperatures keep fungal disease pressure low.',
        factors: [
          `Humidity: ${Math.round(hum)}%`,
          `Dew spread: ${dewSpread.toFixed(1)}°C`,
          `24h rain: ${rain24h.toFixed(1)} mm`,
        ],
      },
      pestRisk: {
        score: pestScore,
        level: pestCls.level,
        variant: pestCls.variant,
        summary:
          pestScore >= 70
            ? 'Warm, calm, and dry conditions strongly accelerate insect and mite reproduction.'
            : pestScore >= 40
              ? 'Active pest scouting window. Check undersides of leaves and pheromone traps.'
              : 'Weather is currently less favorable for rapid pest population buildup.',
        factors: [
          `Air temp: ${tempC.toFixed(1)}°C`,
          `Wind: ${wind.toFixed(1)} km/h`,
          `Humidity: ${Math.round(hum)}%`,
        ],
      },
      heatRisk: {
        score: heatScore,
        level: heatCls.level,
        variant: heatCls.variant,
        summary:
          heatScore >= 70
            ? 'Severe heat stress risk. Schedule early-morning irrigation and protect sensitive seedlings with shade.'
            : heatScore >= 40
              ? 'Elevated thermal load during midday. Monitor leaf wilting and topsoil evaporation.'
              : 'Comfortable thermal range for active photosynthesis and root uptake.',
        factors: [
          `Heat index: ${heatIndexC.toFixed(1)}°C`,
          `Soil surface: ${soilTempC.toFixed(1)}°C`,
          `Topsoil moisture: ${moisturePct.toFixed(1)}%`,
        ],
      },
      floodRisk: {
        score: floodScore,
        level: floodCls.level,
        variant: floodCls.variant,
        summary:
          floodScore >= 70
            ? 'High waterlogging / runoff risk. Clear drainage channels and halt all scheduled irrigation.'
            : floodScore >= 40
              ? 'Moderate runoff potential. Check low-lying plots and keep drainage outlets unobstructed.'
              : 'Soil drainage capacity is sufficient for current and forecast precipitation.',
        factors: [
          `Avg soil sat.: ${avgSatPct.toFixed(1)}%`,
          `24h rain: ${rain24h.toFixed(1)} mm`,
          `7-day rain: ${rain7d.toFixed(1)} mm`,
        ],
      },
    };
  }

  window.AgroRisk = {
    computeFarmRisks,
    computeDewPointC,
    computeHeatIndexC,
  };
})();
