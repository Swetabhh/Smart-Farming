(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function formatHourLabel(isoTime) {
    if (!isoTime) return '';
    const hourPart = isoTime.slice(11, 13);
    const hour = Number(hourPart);
    if (Number.isNaN(hour)) return isoTime;
    return `${String(hour).padStart(2, '0')}:00`;
  }

  function toFahrenheit(c) {
    return (c * 9) / 5 + 32;
  }

  /**
   * Renders a compact sparkline SVG inside `container`.
   * Handles flat/zero series cleanly with a visible baseline.
   */
  function renderSparkline(container, values, strokeColor) {
    if (!container) return;
    const clean = values.filter((v) => typeof v === 'number' && !Number.isNaN(v));
    if (clean.length < 2) {
      container.replaceChildren();
      return;
    }

    const w = 112;
    const h = 40;
    const pad = 5;
    const min = Math.min(...clean);
    const max = Math.max(...clean);
    const isFlat = max - min === 0;
    const span = isFlat ? 1 : max - min;

    const points = clean.map((val, idx) => {
      const x = pad + (idx / (clean.length - 1)) * (w - pad * 2);
      const y = isFlat ? h - pad - 4 : h - pad - ((val - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const svg = createSvgEl('svg', {
      viewBox: `0 0 ${w} ${h}`,
      'aria-hidden': 'true',
    });

    const polyline = createSvgEl('polyline', {
      fill: 'none',
      stroke: strokeColor,
      'stroke-width': '2.25',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      opacity: isFlat ? '0.6' : '1',
      points: points.join(' '),
    });

    svg.appendChild(polyline);

    const lastPt = points.at(-1).split(',');
    svg.appendChild(createSvgEl('circle', {
      cx: lastPt[0],
      cy: lastPt[1],
      r: '3',
      fill: strokeColor,
    }));

    container.replaceChildren(svg);
  }

  /**
   * Renders an interactive 24-hour telemetry chart with hover crosshair & tooltip.
   * For rainfall, renders both Rain Volume (mm) bars and Rain Probability (%) curve.
   */
  function renderHourlyChart(container, hourly24h, metric, unitSystem) {
    if (!container) return;
    if (!Array.isArray(hourly24h) || hourly24h.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'card-subtitle';
      empty.textContent = 'No hourly telemetry available yet.';
      container.replaceChildren(empty);
      return;
    }

    const configMap = {
      temperature: {
        label: 'Air Temp',
        color: 'var(--color-temp)',
        unit: unitSystem === 'F' ? '°F' : '°C',
        extract: (pt) => {
          if (pt.temperatureC == null) return null;
          return unitSystem === 'F' ? toFahrenheit(pt.temperatureC) : pt.temperatureC;
        },
        formatVal: (v) => `${v.toFixed(1)}°${unitSystem}`,
        isRainCombo: false,
      },
      soilMoisture: {
        label: 'Soil Moisture',
        color: 'var(--color-soil)',
        unit: '%',
        extract: (pt) => (pt.soilMoistureVwc == null ? null : pt.soilMoistureVwc * 100),
        formatVal: (v) => `${v.toFixed(1)}% VWC`,
        isRainCombo: false,
      },
      humidity: {
        label: 'Humidity',
        color: 'var(--color-humidity)',
        unit: '%',
        extract: (pt) => pt.humidityPct,
        formatVal: (v) => `${Math.round(v)}%`,
        isRainCombo: false,
      },
      rainfall: {
        label: 'Rainfall',
        color: 'var(--color-rain)',
        unit: ' mm',
        extract: (pt) => pt.rainfallMm ?? 0,
        formatVal: (v, pt) => `${v.toFixed(1)} mm · ${Math.round(pt.rainProbPct ?? 0)}% chance`,
        isRainCombo: true,
      },
    };

    const cfg = configMap[metric] ?? configMap.temperature;
    const series = hourly24h.map((pt) => ({
      label: formatHourLabel(pt.time),
      value: cfg.extract(pt),
      raw: pt,
    }));

    const numericValues = series.map((s) => s.value).filter((v) => typeof v === 'number' && !Number.isNaN(v));
    if (numericValues.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'card-subtitle';
      empty.textContent = 'Sensor series unavailable for this metric.';
      container.replaceChildren(empty);
      return;
    }

    const width = 820;
    const height = 260;
    const padLeft = 54;
    const padRight = cfg.isRainCombo ? 48 : 20;
    const padTop = 20;
    const padBottom = 36;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    let minVal = Math.min(...numericValues);
    let maxVal = Math.max(...numericValues);
    if (cfg.isRainCombo) {
      minVal = 0;
      maxVal = Math.max(maxVal, 4);
    } else if (maxVal - minVal < 1) {
      minVal -= 1;
      maxVal += 1;
    } else {
      const margin = (maxVal - minVal) * 0.14;
      minVal -= margin;
      maxVal += margin;
    }

    const span = maxVal - minVal || 1;
    const svg = createSvgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': `24-hour ${cfg.label} chart`,
    });

    // Horizontal grid lines + left Y-axis labels
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const ratio = i / ticks;
      const y = padTop + plotH - ratio * plotH;
      const tickVal = minVal + ratio * span;

      svg.appendChild(createSvgEl('line', {
        x1: padLeft,
        y1: y.toFixed(1),
        x2: width - padRight,
        y2: y.toFixed(1),
        stroke: i === 0 ? 'var(--border-strong)' : 'var(--border-subtle)',
        'stroke-dasharray': i === 0 ? 'none' : '3 4',
      }));

      const label = createSvgEl('text', {
        x: padLeft - 10,
        y: (y + 4).toFixed(1),
        'text-anchor': 'end',
        fill: 'var(--text-muted)',
        'font-size': '11',
      });
      label.textContent = `${tickVal.toFixed(cfg.isRainCombo ? 1 : 0)}${cfg.unit}`;
      svg.appendChild(label);

      if (cfg.isRainCombo) {
        const probLabel = createSvgEl('text', {
          x: width - padRight + 8,
          y: (y + 4).toFixed(1),
          'text-anchor': 'start',
          fill: 'var(--color-humidity)',
          'font-size': '11',
        });
        probLabel.textContent = `${Math.round(ratio * 100)}%`;
        svg.appendChild(probLabel);
      }
    }

    const pointCoords = [];

    if (cfg.isRainCombo) {
      // 1) Draw Rain Probability (%) area & dashed line
      const probCoords = series.map((pt, idx) => {
        const prob = Math.min(100, Math.max(0, Number(pt.raw.rainProbPct ?? 0)));
        const x = padLeft + (idx / Math.max(1, series.length - 1)) * plotW;
        const y = padTop + plotH - (prob / 100) * plotH;
        return { x, y, prob };
      });

      if (probCoords.length > 1) {
        const probLine = probCoords
          .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
          .join(' ');
        const probArea = `${probLine} L ${probCoords.at(-1).x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${probCoords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

        svg.appendChild(createSvgEl('path', {
          d: probArea,
          fill: 'var(--color-humidity)',
          opacity: '0.12',
        }));

        svg.appendChild(createSvgEl('path', {
          d: probLine,
          fill: 'none',
          stroke: 'var(--color-humidity)',
          'stroke-width': '2',
          'stroke-dasharray': '5 4',
        }));
      }

      // 2) Draw Rain Volume (mm) bars
      const slotW = plotW / series.length;
      const barW = Math.max(6, slotW - 6);
      series.forEach((pt, idx) => {
        const val = pt.value ?? 0;
        const barH = ((val - minVal) / span) * plotH;
        const cx = padLeft + (idx / Math.max(1, series.length - 1)) * plotW;
        const barX = padLeft + idx * slotW + (slotW - barW) / 2;
        const y = padTop + plotH - barH;

        svg.appendChild(createSvgEl('rect', {
          x: barX.toFixed(1),
          y: (val > 0 ? y : padTop + plotH - 3).toFixed(1),
          width: barW.toFixed(1),
          height: (val > 0 ? Math.max(3, barH) : 3).toFixed(1),
          rx: '3',
          fill: cfg.color,
          opacity: val > 0 ? '0.9' : '0.35',
        }));

        pointCoords.push({
          x: cx,
          y: val > 0 ? y : probCoords[idx].y,
          label: pt.label,
          text: cfg.formatVal(val, pt.raw),
        });
      });
    } else {
      series.forEach((pt, idx) => {
        if (pt.value == null) return;
        const x = padLeft + (idx / Math.max(1, series.length - 1)) * plotW;
        const y = padTop + plotH - ((pt.value - minVal) / span) * plotH;
        pointCoords.push({
          x,
          y,
          label: pt.label,
          text: cfg.formatVal(pt.value, pt.raw),
        });
      });

      if (pointCoords.length > 1) {
        const linePath = pointCoords
          .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
          .join(' ');
        const areaPath = `${linePath} L ${pointCoords.at(-1).x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${pointCoords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

        svg.appendChild(createSvgEl('path', {
          d: areaPath,
          fill: cfg.color,
          opacity: '0.16',
        }));

        svg.appendChild(createSvgEl('path', {
          d: linePath,
          fill: 'none',
          stroke: cfg.color,
          'stroke-width': '2.75',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }));
      }

      pointCoords.forEach((c, idx) => {
        if (idx % 3 === 0 || idx === pointCoords.length - 1) {
          svg.appendChild(createSvgEl('circle', {
            cx: c.x.toFixed(1),
            cy: c.y.toFixed(1),
            r: '3.5',
            fill: 'var(--bg-surface)',
            stroke: cfg.color,
            'stroke-width': '2',
          }));
        }
      });
    }

    // X-axis labels every 4 hours
    series.forEach((pt, idx) => {
      if (idx % 4 === 0 || idx === series.length - 1) {
        const x = padLeft + (idx / Math.max(1, series.length - 1)) * plotW;
        const text = createSvgEl('text', {
          x: x.toFixed(1),
          y: height - 10,
          'text-anchor': idx === 0 ? 'start' : idx === series.length - 1 ? 'end' : 'middle',
          fill: 'var(--text-muted)',
          'font-size': '11',
        });
        text.textContent = pt.label;
        svg.appendChild(text);
      }
    });

    // Interactive Crosshair + Focus Dot
    const crosshair = createSvgEl('line', {
      x1: 0,
      y1: padTop,
      x2: 0,
      y2: padTop + plotH,
      stroke: 'var(--text-muted)',
      'stroke-width': '1.25',
      'stroke-dasharray': '3 3',
      visibility: 'hidden',
    });
    const activeDot = createSvgEl('circle', {
      cx: 0,
      cy: 0,
      r: '5.5',
      fill: cfg.color,
      stroke: 'var(--bg-surface)',
      'stroke-width': '2.5',
      visibility: 'hidden',
    });
    svg.append(crosshair, activeDot);

    // Floating HTML tooltip
    const tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.hidden = true;

    const hitRect = createSvgEl('rect', {
      x: padLeft,
      y: padTop,
      width: plotW,
      height: plotH,
      fill: 'transparent',
      cursor: 'crosshair',
    });
    svg.appendChild(hitRect);

    function showNearestPoint(clientX) {
      if (pointCoords.length === 0) return;
      const rect = svg.getBoundingClientRect();
      const relX = ((clientX - rect.left) / rect.width) * width;
      let nearest = pointCoords[0];
      let minDist = Math.abs(relX - nearest.x);
      for (const pt of pointCoords) {
        const d = Math.abs(relX - pt.x);
        if (d < minDist) {
          minDist = d;
          nearest = pt;
        }
      }

      crosshair.setAttribute('x1', nearest.x.toFixed(1));
      crosshair.setAttribute('x2', nearest.x.toFixed(1));
      crosshair.setAttribute('visibility', 'visible');

      activeDot.setAttribute('cx', nearest.x.toFixed(1));
      activeDot.setAttribute('cy', nearest.y.toFixed(1));
      activeDot.setAttribute('visibility', 'visible');

      tooltip.textContent = `${nearest.label} · ${nearest.text}`;
      tooltip.hidden = false;

      const pctX = (nearest.x / width) * 100;
      const pctY = (nearest.y / height) * 100;
      tooltip.style.left = `${Math.min(82, Math.max(18, pctX))}%`;
      tooltip.style.top = `${Math.max(10, pctY - 12)}%`;
    }

    function hideTooltip() {
      crosshair.setAttribute('visibility', 'hidden');
      activeDot.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    }

    svg.addEventListener('pointermove', (e) => showNearestPoint(e.clientX));
    svg.addEventListener('pointerleave', hideTooltip);

    container.replaceChildren(svg, tooltip);
  }

  window.AgroCharts = {
    renderSparkline,
    renderHourlyChart,
  };
})();
