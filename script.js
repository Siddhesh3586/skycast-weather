/* SkyCast — Live Weather Studio
   Real data only: Open-Meteo forecast + geocoding + air-quality APIs (no key).
   Pure logic first (unit-testable in Node), DOM app below behind a guard. */
"use strict";

/* ================= Pure logic ================= */

/* WMO weather codes -> label + icon group (Open-Meteo docs). */
var WMO = {
  0:  ["Clear sky", "clear"],
  1:  ["Mainly clear", "mostly-clear"],
  2:  ["Partly cloudy", "partly"],
  3:  ["Overcast", "overcast"],
  45: ["Fog", "fog"],
  48: ["Rime fog", "fog"],
  51: ["Light drizzle", "drizzle"],
  53: ["Drizzle", "drizzle"],
  55: ["Dense drizzle", "drizzle"],
  56: ["Freezing drizzle", "drizzle"],
  57: ["Freezing drizzle", "drizzle"],
  61: ["Light rain", "rain"],
  63: ["Rain", "rain"],
  65: ["Heavy rain", "rain"],
  66: ["Freezing rain", "rain"],
  67: ["Freezing rain", "rain"],
  71: ["Light snow", "snow"],
  73: ["Snow", "snow"],
  75: ["Heavy snow", "snow"],
  77: ["Snow grains", "snow"],
  80: ["Light showers", "showers"],
  81: ["Rain showers", "showers"],
  82: ["Violent showers", "showers"],
  85: ["Snow showers", "snow"],
  86: ["Snow showers", "snow"],
  95: ["Thunderstorm", "thunder"],
  96: ["Thunderstorm, hail", "thunder"],
  99: ["Thunderstorm, hail", "thunder"]
};

function wmoInfo(code, isDay) {
  var entry = WMO[code];
  if (!entry) return { label: "Unknown conditions", group: "overcast", isDay: !!isDay };
  var label = entry[0];
  if (code === 0 && !isDay) label = "Clear night";
  if (code === 1 && !isDay) label = "Mostly clear night";
  return { label: label, group: entry[1], isDay: !!isDay };
}

function cToF(c) { return c * 9 / 5 + 32; }
function convertTemp(celsius, unit) { return unit === "F" ? cToF(celsius) : celsius; }
function formatTemp(celsius, unit, withUnit) {
  if (celsius === null || celsius === undefined || isNaN(celsius)) return "—";
  var v = Math.round(convertTemp(celsius, unit));
  return withUnit ? v + "°" + unit : v + "°";
}

function windDirection(deg) {
  if (deg === null || deg === undefined || isNaN(deg)) return "—";
  var dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
              "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  var idx = Math.round(((deg % 360) + 360) % 360 / 22.5) % 16;
  return dirs[idx];
}

function aqiCategory(aqi) {
  if (aqi === null || aqi === undefined || isNaN(aqi)) return { label: "Unavailable", tone: "none" };
  if (aqi <= 50)  return { label: "Good", tone: "good" };
  if (aqi <= 100) return { label: "Moderate", tone: "moderate" };
  if (aqi <= 150) return { label: "Unhealthy for sensitive groups", tone: "sensitive" };
  if (aqi <= 200) return { label: "Unhealthy", tone: "unhealthy" };
  if (aqi <= 300) return { label: "Very unhealthy", tone: "very" };
  return { label: "Hazardous", tone: "hazardous" };
}

function uvLevel(uv) {
  if (uv === null || uv === undefined || isNaN(uv)) return "—";
  if (uv < 3) return "Low";
  if (uv < 6) return "Moderate";
  if (uv < 8) return "High";
  if (uv < 11) return "Very high";
  return "Extreme";
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/* Outdoor score 0–100 from real readings. Transparent penalties:
   temperature comfort (ideal ~24°C), rain chance, wind, humidity,
   UV and AQI. Missing inputs simply don't penalise. */
function outdoorScore(input) {
  var score = 100;
  var t = input.tempC;
  if (typeof t === "number" && !isNaN(t)) {
    var dist = Math.abs(t - 24);
    score -= clamp((dist - 3) * 2.4, 0, 42);          // comfort band 21–27°C
    if (t >= 38) score -= 10;                          // dangerous heat
    if (t <= 2) score -= 10;                           // bitter cold
  }
  if (typeof input.rainProb === "number" && !isNaN(input.rainProb)) {
    score -= clamp(input.rainProb * 0.42, 0, 42);
  }
  if (typeof input.windKmh === "number" && !isNaN(input.windKmh)) {
    score -= clamp((input.windKmh - 14) * 0.7, 0, 20);
  }
  if (typeof input.humidity === "number" && !isNaN(input.humidity) && typeof t === "number" && t >= 27) {
    score -= clamp((input.humidity - 62) * 0.28, 0, 12); // muggy heat only
  }
  if (typeof input.uv === "number" && !isNaN(input.uv)) {
    score -= clamp((input.uv - 5) * 1.6, 0, 10);
  }
  if (typeof input.aqi === "number" && !isNaN(input.aqi)) {
    score -= clamp((input.aqi - 80) * 0.09, 0, 18);
  }
  if (input.group === "thunder") score -= 30;
  if (input.group === "rain" || input.group === "showers") score -= 12;
  if (input.group === "fog") score -= 8;
  return Math.round(clamp(score, 0, 100));
}

function scoreVerdict(score) {
  if (score >= 85) return "Shandaar din hai — perfect weather to be outside. Go enjoy it.";
  if (score >= 70) return "Great day to step out. A walk, chai outside, plans on.";
  if (score >= 55) return "Decent enough outside — just dress for the conditions below.";
  if (score >= 40) return "Manageable, but keep outdoor plans short and flexible.";
  if (score >= 25) return "Tough day outside. Prefer indoor plans if you can.";
  return "Best to stay in today — conditions are genuinely harsh.";
}

/* Best 3-hour outdoor window within the given hours (next 12).
   hours: [{time, tempC, rainProb, windKmh}] -> best window or null. */
function hourComfort(h) {
  var s = 100;
  if (typeof h.tempC === "number") s -= clamp((Math.abs(h.tempC - 24) - 3) * 2.6, 0, 45);
  if (typeof h.rainProb === "number") s -= clamp(h.rainProb * 0.5, 0, 50);
  if (typeof h.windKmh === "number") s -= clamp((h.windKmh - 16) * 0.7, 0, 18);
  return s;
}
function bestWindow(hours, windowSize) {
  var size = windowSize || 3;
  if (!hours || hours.length === 0) return null;
  if (hours.length < size) size = hours.length;
  var best = null;
  for (var i = 0; i + size <= hours.length; i++) {
    var sum = 0, tempSum = 0, maxRain = 0;
    for (var j = i; j < i + size; j++) {
      sum += hourComfort(hours[j]);
      tempSum += (typeof hours[j].tempC === "number" ? hours[j].tempC : 24);
      if (typeof hours[j].rainProb === "number") maxRain = Math.max(maxRain, hours[j].rainProb);
    }
    var avg = sum / size;
    if (!best || avg > best.score) {
      best = {
        startIndex: i,
        startTime: hours[i].time,
        endTime: hours[i + size - 1].time,
        score: Math.round(avg),
        avgTempC: Math.round(tempSum / size * 10) / 10,
        maxRainProb: maxRain
      };
    }
  }
  return best;
}

function umbrellaAdvice(maxRainProbNext12, precipMm) {
  if ((typeof precipMm === "number" && precipMm >= 0.5) || maxRainProbNext12 >= 60) {
    return { take: true, text: "Yes — carry an umbrella. Rain is likely in the next 12 hours (" +
      Math.round(maxRainProbNext12 || 0) + "% peak chance)." };
  }
  if (maxRainProbNext12 >= 30) {
    return { take: true, text: "Keep a compact umbrella handy — up to " +
      Math.round(maxRainProbNext12) + "% rain chance in the next 12 hours." };
  }
  return { take: false, text: "No umbrella needed — rain chance stays low (peak " +
    Math.round(maxRainProbNext12 || 0) + "% in the next 12 hours)." };
}

function clothingTip(tempC, rainProb) {
  var base;
  if (tempC >= 33) base = "Light cotton, loose fit. Cap and sunglasses will help.";
  else if (tempC >= 27) base = "T-shirt weather — breathable fabrics, stay in shade at noon.";
  else if (tempC >= 21) base = "Comfortable in a tee; carry a light layer for the evening.";
  else if (tempC >= 15) base = "Light jacket or full sleeves will feel right.";
  else if (tempC >= 8)  base = "Warm jacket time — layers you can add or remove.";
  else if (tempC >= 0)  base = "Heavy jacket, covered ears and warm socks.";
  else base = "Full winter gear — insulated layers, gloves and a cap.";
  if (typeof rainProb === "number" && rainProb >= 50) base += " Add a rain jacket or quick-dry shoes.";
  return base;
}

function bodyTip(tempC, humidity, uv, aqi) {
  if (typeof aqi === "number" && aqi > 150) {
    return "Air quality is poor (AQI " + Math.round(aqi) + ") — a mask outdoors and shorter intense exercise are wise.";
  }
  if (tempC >= 34) return "Heat alert: sip water every 20–30 minutes outdoors and avoid peak-afternoon exertion.";
  if (tempC >= 29 && humidity >= 65) return "Hot and humid — hydrate more than usual; electrolytes help on long outings.";
  if (typeof uv === "number" && uv >= 8) return "UV is " + uvLevel(uv).toLowerCase() + " today — sunscreen, cap and shade breaks between 11 am and 3 pm.";
  if (tempC <= 6) return "Cold air dries skin and lungs — moisturise, and warm up before outdoor exercise.";
  if (typeof aqi === "number" && aqi > 100) return "AQI is " + Math.round(aqi) + " — sensitive lungs should take it easy outdoors.";
  return "Conditions are kind to the body — normal hydration and you're set.";
}

/* Sky backdrop mode from condition group + day/night. */
function skyMode(group, isDay) {
  if (group === "thunder") return "storm";
  var wet = (group === "rain" || group === "showers" || group === "drizzle" || group === "snow");
  var cloudy = (group === "overcast" || group === "fog" || group === "partly");
  if (isDay) return wet ? "day-rain" : (cloudy ? "day-cloud" : "day-clear");
  return wet ? "night-rain" : (cloudy ? "night-cloud" : "night-clear");
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    wmoInfo: wmoInfo, cToF: cToF, convertTemp: convertTemp, formatTemp: formatTemp,
    windDirection: windDirection, aqiCategory: aqiCategory, uvLevel: uvLevel,
    outdoorScore: outdoorScore, scoreVerdict: scoreVerdict, bestWindow: bestWindow,
    hourComfort: hourComfort, umbrellaAdvice: umbrellaAdvice, clothingTip: clothingTip,
    bodyTip: bodyTip, skyMode: skyMode, clamp: clamp
  };
}

/* ================= Icons (inline SVG, no emoji) ================= */
function iconSvg(group, isDay) {
  var sun = '<circle cx="32" cy="32" r="12" fill="#f2a93b"/>' +
    '<g stroke="#f2a93b" stroke-width="4" stroke-linecap="round">' +
    '<path d="M32 6v7M32 51v7M6 32h7M51 32h7M13.6 13.6l5 5M45.4 45.4l5 5M50.4 13.6l-5 5M18.6 45.4l-5 5"/></g>';
  var moon = '<path d="M44 8a24 24 0 1 0 12 32A27 27 0 0 1 44 8z" fill="#f4d58a"/>' +
    '<circle cx="48" cy="14" r="2.6" fill="#fdf6e9"/><circle cx="55" cy="26" r="1.9" fill="#fdf6e9"/>';
  var cloud = function (fill, dy) {
    return '<path transform="translate(0 ' + (dy || 0) + ')" d="M20 47a9.5 9.5 0 0 1-1.2-18.9A13.5 13.5 0 0 1 45 21a10.5 10.5 0 0 1 1 26z" fill="' + fill + '"/>';
  };
  var smallSun = '<circle cx="23" cy="21" r="9" fill="#f2a93b"/>' +
    '<g stroke="#f2a93b" stroke-width="3.6" stroke-linecap="round"><path d="M23 4v5M6 21h5M11 9l3.5 3.5M35 9l-3.5 3.5"/></g>';
  var smallMoon = '<path d="M34 4a15 15 0 1 0 7 20A17 17 0 0 1 34 4z" fill="#f4d58a"/>';
  var rainDrops = '<g stroke="#2a9d8f" stroke-width="4" stroke-linecap="round">' +
    '<path d="M24 52l-2.5 6M34 52l-2.5 6M44 52l-2.5 6"/></g>';
  var inner = "";
  switch (group) {
    case "clear": inner = isDay ? sun : moon; break;
    case "mostly-clear": inner = (isDay ? smallSun : smallMoon) + cloud("#cfe0da", 8); break;
    case "partly": inner = (isDay ? smallSun : smallMoon) + cloud("#a9c6bd", 9); break;
    case "overcast": inner = cloud("#b7c9c4", -4) + cloud("#8fb0a8", 9); break;
    case "fog": inner = cloud("#b7c9c4", -6) +
      '<g stroke="#7d9a93" stroke-width="4" stroke-linecap="round"><path d="M18 52h28M23 59h18"/></g>'; break;
    case "drizzle": inner = cloud("#a9c6bd", -5) +
      '<g fill="#2a9d8f"><circle cx="25" cy="54" r="2.6"/><circle cx="35" cy="58" r="2.6"/><circle cx="45" cy="54" r="2.6"/></g>'; break;
    case "rain": inner = cloud("#8fb0a8", -5) + rainDrops; break;
    case "showers": inner = (isDay ? smallSun : smallMoon) + cloud("#8fb0a8", 4) +
      '<g stroke="#2a9d8f" stroke-width="4" stroke-linecap="round"><path d="M28 56l-2 5M40 56l-2 5"/></g>'; break;
    case "snow": inner = cloud("#b7c9c4", -5) +
      '<g stroke="#5d8f96" stroke-width="3" stroke-linecap="round">' +
      '<path d="M25 52v8M21.5 54l7 4M28.5 54l-7 4M42 52v8M38.5 54l7 4M45.5 54l-7 4"/></g>'; break;
    case "thunder": inner = cloud("#6f8f89", -6) +
      '<polygon points="35,42 25,58 33,58 29,68 43,52 35,52" fill="#f2a93b" transform="translate(0 -6)"/>'; break;
    default: inner = cloud("#a9c6bd", 2);
  }
  return '<svg viewBox="0 0 64 64" role="presentation" focusable="false">' + inner + "</svg>";
}

/* ================= App ================= */
if (typeof document !== "undefined") {
(function () {
  var PRESETS = [
    { name: "Panvel", admin: "Maharashtra", country: "India", lat: 18.9894, lon: 73.1175 },
    { name: "Mumbai", admin: "Maharashtra", country: "India", lat: 19.076, lon: 72.8777 },
    { name: "Delhi", admin: "Delhi", country: "India", lat: 28.6139, lon: 77.209 },
    { name: "Bengaluru", admin: "Karnataka", country: "India", lat: 12.9716, lon: 77.5946 },
    { name: "Chennai", admin: "Tamil Nadu", country: "India", lat: 13.0827, lon: 80.2707 },
    { name: "Kolkata", admin: "West Bengal", country: "India", lat: 22.5726, lon: 88.3639 },
    { name: "Hyderabad", admin: "Telangana", country: "India", lat: 17.385, lon: 78.4867 },
    { name: "Pune", admin: "Maharashtra", country: "India", lat: 18.5204, lon: 73.8567 },
    { name: "Jaipur", admin: "Rajasthan", country: "India", lat: 26.9124, lon: 75.7873 },
    { name: "Kochi", admin: "Kerala", country: "India", lat: 9.9312, lon: 76.2673 }
  ];
  var LS = { unit: "skycast-unit", saved: "skycast-saved-v1", cache: "skycast-cache-v1", place: "skycast-place-v1" };
  var reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var state = {
    unit: "C",
    place: PRESETS[0],
    weather: null,      // forecast payload
    aqi: null,          // air-quality payload or null
    aqiFailed: false,
    cachedAt: null,     // timestamp if showing cache
    saved: [],
    savedLive: {},      // key -> {tempC, code, isDay} | "error"
    loading: false
  };

  function $(id) { return document.getElementById(id); }
  var els = {};
  ["skyCanvas","unitC","unitF","refreshBtn","copyBtn","searchInput","searchResults","locateBtn",
   "locateMsg","presetChips","skeleton","loadingNote","errorState","errorText","retryBtn","content",
   "cityName","cityMeta","localTime","saveCityBtn","saveCityLabel","bigTemp","bigTempUnit",
   "conditionLabel","feelsLike","conditionIcon","todayHigh","todayLow","sunrise","sunset",
   "updatedAt","cachedBadge","statHumidity","statHumiditySub","meterHumidity","statWind",
   "statWindSub","meterWind","statPressure","meterPressure","statCloud","statCloudSub","meterCloud",
   "statPrecip","meterPrecip","statUv","statUvSub","meterUv","statAqi","statAqiSub","meterAqi",
   "statPm","statPmSub","meterPm","scoreRingWrap","scoreRing","scoreValue","scoreVerdict",
   "tipWindow","tipUmbrella","tipClothing","tipBody","tempChart","hourlyStrip","dailyList",
   "savedStrip","savedEmpty","toast"].forEach(function (id) { els[id] = $(id); });

  /* ---------- storage helpers ---------- */
  function lsGet(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }
  function placeKey(p) { return p.lat.toFixed(3) + "," + p.lon.toFixed(3); }

  /* ---------- formatting helpers ---------- */
  function fmtTime12(isoLocal) {           // "2026-12-24T06:58" -> "6:58 am"
    if (!isoLocal || isoLocal.length < 16) return "—";
    var h = parseInt(isoLocal.slice(11, 13), 10);
    var m = isoLocal.slice(14, 16);
    var suffix = h >= 12 ? "pm" : "am";
    var h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ":" + m + " " + suffix;
  }
  function fmtHour(isoLocal) {             // -> "9 am"
    var h = parseInt(isoLocal.slice(11, 13), 10);
    var suffix = h >= 12 ? "pm" : "am";
    return (h % 12 === 0 ? 12 : h % 12) + " " + suffix;
  }
  function dayLabel(isoDate, index) {
    if (index === 0) return { name: "Today", sub: "" };
    var d = new Date(isoDate + "T00:00:00");
    return {
      name: d.toLocaleDateString("en-GB", { weekday: "short" }),
      sub: d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
    };
  }
  var toastTimer = null;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, 3200);
  }

  /* ---------- network ---------- */
  function fetchJson(url, timeoutMs) {
    var ctrl = ("AbortController" in window) ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 12000) : null;
    return fetch(url, ctrl ? { signal: ctrl.signal } : {})
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .catch(function (err) { if (timer) clearTimeout(timer); throw err; });
  }
  function forecastUrl(p) {
    return "https://api.open-meteo.com/v1/forecast?latitude=" + p.lat + "&longitude=" + p.lon +
      "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation," +
      "weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
      "&hourly=temperature_2m,precipitation_probability,weather_code,wind_speed_10m,relative_humidity_2m" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max," +
      "precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=7";
  }
  function aqiUrl(p) {
    return "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=" + p.lat +
      "&longitude=" + p.lon + "&current=us_aqi,pm2_5,pm10&timezone=auto";
  }

  function loadWeather(place, opts) {
    opts = opts || {};
    state.place = place;
    lsSet(LS.place, place);
    state.loading = true;
    els.refreshBtn.classList.add("spinning");
    els.errorState.hidden = true;
    if (!state.weather && !opts.keepContent) {
      els.skeleton.hidden = false;
      els.content.hidden = true;
      els.loadingNote.textContent = "Loading live weather for " + place.name + "…";
    }
    markActiveChip();

    var weatherPromise = fetchJson(forecastUrl(place));
    var aqiPromise = fetchJson(aqiUrl(place)).then(
      function (data) { return { ok: true, data: data }; },
      function () { return { ok: false, data: null }; }   // AQI failure never breaks weather
    );

    return Promise.all([weatherPromise, aqiPromise]).then(function (results) {
      state.weather = results[0];
      state.aqi = results[1].ok ? results[1].data : null;
      state.aqiFailed = !results[1].ok;
      state.cachedAt = null;
      lsSet(LS.cache, {
        place: place, weather: state.weather, aqi: state.aqi, fetchedAt: Date.now()
      });
      finishLoad();
      renderAll(true);
    }).catch(function () {
      var cache = lsGet(LS.cache, null);
      if (cache && cache.weather) {
        state.place = cache.place;
        state.weather = cache.weather;
        state.aqi = cache.aqi || null;
        state.aqiFailed = !cache.aqi;
        state.cachedAt = cache.fetchedAt;
        finishLoad();
        renderAll(false);
        toast("Live update failed — showing cached weather for " + cache.place.name + ".");
      } else {
        finishLoad();
        els.skeleton.hidden = true;
        els.content.hidden = true;
        els.errorState.hidden = false;
        els.errorText.textContent = "The weather service didn’t respond for " + place.name +
          ". Check your connection and try again — SkyCast never makes up numbers.";
      }
    });
  }
  function finishLoad() {
    state.loading = false;
    els.refreshBtn.classList.remove("spinning");
    els.skeleton.hidden = true;
  }

  /* ---------- derived data ---------- */
  function hourlySlice(count) {
    var w = state.weather;
    var nowKey = (w.current.time || "").slice(0, 13);
    var start = 0;
    for (var i = 0; i < w.hourly.time.length; i++) {
      if (w.hourly.time[i].slice(0, 13) === nowKey) { start = i; break; }
      if (w.hourly.time[i].slice(0, 13) > nowKey) { start = Math.max(0, i - 1); break; }
    }
    var out = [];
    for (var j = start; j < Math.min(start + count, w.hourly.time.length); j++) {
      out.push({
        time: w.hourly.time[j],
        tempC: w.hourly.temperature_2m[j],
        rainProb: w.hourly.precipitation_probability[j],
        code: w.hourly.weather_code[j],
        windKmh: w.hourly.wind_speed_10m[j],
        humidity: w.hourly.relative_humidity_2m[j],
        isNow: j === start
      });
    }
    return out;
  }
  function isDayAt(isoLocal) {
    var w = state.weather;
    var date = isoLocal.slice(0, 10);
    for (var i = 0; i < w.daily.time.length; i++) {
      if (w.daily.time[i] === date) {
        return isoLocal >= w.daily.sunrise[i] && isoLocal < w.daily.sunset[i];
      }
    }
    var h = parseInt(isoLocal.slice(11, 13), 10);
    return h >= 6 && h < 19;
  }

  /* ---------- rendering ---------- */
  function countUp(el, targetCelsius) {
    var target = convertTemp(targetCelsius, state.unit);
    if (reducedMotion) { el.textContent = Math.round(target); return; }
    var from = target - 9, startTs = null, dur = 850;
    function step(ts) {
      if (!startTs) startTs = ts;
      var p = Math.min(1, (ts - startTs) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (target - from) * eased);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function renderAll(animate) {
    if (!state.weather) return;
    els.content.hidden = false;
    els.errorState.hidden = true;
    renderHero(animate);
    renderStats();
    renderPlan();
    renderHourly();
    renderDaily();
    renderSaved();
    updateSaveButton();
    var cur = state.weather.current;
    setSky(skyMode(wmoInfo(cur.weather_code, cur.is_day).group, !!cur.is_day));
  }

  function renderHero(animate) {
    var w = state.weather, cur = w.current, place = state.place;
    var info = wmoInfo(cur.weather_code, cur.is_day);
    els.cityName.textContent = place.name;
    var meta = [place.admin, place.country].filter(Boolean).join(", ");
    els.cityMeta.textContent = meta || (place.lat.toFixed(2) + "°, " + place.lon.toFixed(2) + "°");
    updateClock();
    if (animate) countUp(els.bigTemp, cur.temperature_2m);
    else els.bigTemp.textContent = Math.round(convertTemp(cur.temperature_2m, state.unit));
    els.bigTempUnit.textContent = "°" + state.unit;
    els.conditionLabel.textContent = info.label;
    els.feelsLike.textContent = formatTemp(cur.apparent_temperature, state.unit, true);
    els.conditionIcon.innerHTML = iconSvg(info.group, !!cur.is_day);
    els.todayHigh.textContent = formatTemp(w.daily.temperature_2m_max[0], state.unit);
    els.todayLow.textContent = formatTemp(w.daily.temperature_2m_min[0], state.unit);
    els.sunrise.textContent = fmtTime12(w.daily.sunrise[0]);
    els.sunset.textContent = fmtTime12(w.daily.sunset[0]);
    els.updatedAt.textContent = fmtTime12(cur.time);
    if (state.cachedAt) {
      var d = new Date(state.cachedAt);
      els.cachedBadge.textContent = "Cached · " + d.toLocaleString("en-GB",
        { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) +
        " — live update failed, showing last saved weather.";
      els.cachedBadge.hidden = false;
    } else {
      els.cachedBadge.hidden = true;
    }
  }

  function setMeter(el, pct) {
    requestAnimationFrame(function () { el.style.width = clamp(pct, 0, 100) + "%"; });
  }

  function renderStats() {
    var cur = state.weather.current;
    var uv = state.weather.daily.uv_index_max[0];

    els.statHumidity.innerHTML = Math.round(cur.relative_humidity_2m) + "<small>%</small>";
    els.statHumiditySub.textContent = cur.relative_humidity_2m >= 70 ? "humid air" :
      (cur.relative_humidity_2m <= 35 ? "dry air" : "comfortable");
    setMeter(els.meterHumidity, cur.relative_humidity_2m);

    els.statWind.innerHTML = Math.round(cur.wind_speed_10m) + "<small> km/h</small>";
    els.statWindSub.textContent = "from " + windDirection(cur.wind_direction_10m) +
      " · gusts " + Math.round(cur.wind_gusts_10m) + " km/h";
    setMeter(els.meterWind, cur.wind_speed_10m / 60 * 100);

    els.statPressure.innerHTML = Math.round(cur.pressure_msl) + "<small> hPa</small>";
    setMeter(els.meterPressure, (cur.pressure_msl - 980) / 60 * 100);

    els.statCloud.innerHTML = Math.round(cur.cloud_cover) + "<small>%</small>";
    els.statCloudSub.textContent = cur.cloud_cover <= 15 ? "mostly clear sky" :
      (cur.cloud_cover >= 80 ? "fully covered" : "partly covered");
    setMeter(els.meterCloud, cur.cloud_cover);

    els.statPrecip.innerHTML = (Math.round(cur.precipitation * 10) / 10) + "<small> mm</small>";
    setMeter(els.meterPrecip, cur.precipitation / 10 * 100);

    if (typeof uv === "number") {
      els.statUv.textContent = Math.round(uv * 10) / 10;
      els.statUvSub.textContent = uvLevel(uv) + (uv >= 6 ? " — use sun protection" : "");
      setMeter(els.meterUv, uv / 12 * 100);
    } else {
      els.statUv.textContent = "—";
      els.statUvSub.textContent = "not available";
      setMeter(els.meterUv, 0);
    }

    var aqiCur = state.aqi && state.aqi.current ? state.aqi.current : null;
    if (aqiCur && typeof aqiCur.us_aqi === "number") {
      var cat = aqiCategory(aqiCur.us_aqi);
      els.statAqi.textContent = Math.round(aqiCur.us_aqi);
      els.statAqiSub.textContent = cat.label;
      setMeter(els.meterAqi, aqiCur.us_aqi / 300 * 100);
      els.statPm.innerHTML = Math.round(aqiCur.pm2_5) + "<small> µg/m³</small>";
      els.statPmSub.textContent = "PM2.5 · PM10 " + Math.round(aqiCur.pm10) + " µg/m³";
      setMeter(els.meterPm, aqiCur.pm2_5 / 150 * 100);
    } else {
      els.statAqi.textContent = "—";
      els.statAqiSub.textContent = "AQI unavailable right now";
      setMeter(els.meterAqi, 0);
      els.statPm.textContent = "—";
      els.statPmSub.textContent = "particle data unavailable";
      setMeter(els.meterPm, 0);
    }
  }

  function renderPlan() {
    var cur = state.weather.current;
    var next12 = hourlySlice(12);
    var maxRain = next12.reduce(function (m, h) {
      return typeof h.rainProb === "number" ? Math.max(m, h.rainProb) : m;
    }, 0);
    var uv = state.weather.daily.uv_index_max[0];
    var aqiVal = state.aqi && state.aqi.current ? state.aqi.current.us_aqi : null;
    var info = wmoInfo(cur.weather_code, cur.is_day);

    var score = outdoorScore({
      tempC: cur.temperature_2m,
      rainProb: Math.max(maxRain, next12.length && typeof next12[0].rainProb === "number" ? next12[0].rainProb : 0),
      windKmh: cur.wind_speed_10m,
      humidity: cur.relative_humidity_2m,
      uv: uv, aqi: aqiVal, group: info.group
    });
    els.scoreValue.textContent = score;
    els.scoreRingWrap.setAttribute("aria-label", "Outdoor score " + score + " out of 100");
    var circumference = 251.3;
    els.scoreRing.style.stroke = score >= 70 ? "#2a9d8f" : (score >= 45 ? "#f2a93b" : "#ff6f59");
    requestAnimationFrame(function () {
      els.scoreRing.style.strokeDashoffset = circumference * (1 - score / 100);
    });
    els.scoreVerdict.textContent = scoreVerdict(score);

    var win = bestWindow(next12, 3);
    if (win) {
      var endHour = parseInt(win.endTime.slice(11, 13), 10) + 1;
      var endLabel = fmtHour(win.endTime.slice(0, 11) + String(endHour % 24).padStart(2, "0") + ":00");
      els.tipWindow.textContent = fmtHour(win.startTime) + " – " + endLabel +
        " looks best: around " + formatTemp(win.avgTempC, state.unit, true) +
        ", rain chance up to " + Math.round(win.maxRainProb) + "%.";
    } else {
      els.tipWindow.textContent = "Hourly data unavailable for a window right now.";
    }
    els.tipUmbrella.textContent = umbrellaAdvice(maxRain, cur.precipitation).text;
    els.tipClothing.textContent = clothingTip(cur.apparent_temperature, maxRain);
    els.tipBody.textContent = bodyTip(cur.temperature_2m, cur.relative_humidity_2m, uv, aqiVal);
  }

  function renderHourly() {
    var hours = hourlySlice(24);
    els.hourlyStrip.innerHTML = hours.map(function (h) {
      var info = wmoInfo(h.code, isDayAt(h.time));
      var rain = typeof h.rainProb === "number" ? Math.round(h.rainProb) : null;
      return '<article class="hour-card card' + (h.isNow ? " is-now" : "") + '">' +
        '<span class="hour-time">' + (h.isNow ? "Now" : fmtHour(h.time)) + "</span>" +
        '<span class="hour-icon">' + iconSvg(info.group, isDayAt(h.time)) + "</span>" +
        '<span class="hour-temp">' + formatTemp(h.tempC, state.unit) + "</span>" +
        '<span class="hour-rain' + (rain === 0 ? " dry" : "") + '">' +
          (rain === null ? "—" : rain + "% rain") + "</span>" +
        "</article>";
    }).join("");
    drawChart(hours);
  }

  function drawChart(hours) {
    var canvas = els.tempChart;
    if (!canvas || !hours.length) return;
    var cssW = canvas.parentElement.clientWidth - 28;
    var cssH = 150;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = cssW * dpr;
    canvas.height = cssH * dpr;
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    var temps = hours.map(function (h) { return convertTemp(h.tempC, state.unit); });
    var min = Math.min.apply(null, temps), max = Math.max.apply(null, temps);
    if (max - min < 4) { max += 2; min -= 2; }
    var padX = 26, padTop = 26, padBot = 30;
    var plotW = cssW - padX * 2, plotH = cssH - padTop - padBot;
    function x(i) { return padX + plotW * (hours.length === 1 ? 0.5 : i / (hours.length - 1)); }
    function y(t) { return padTop + plotH * (1 - (t - min) / (max - min)); }

    /* rain bars */
    var barW = Math.max(4, plotW / hours.length * 0.5);
    ctx.fillStyle = "rgba(42,157,143,.4)";
    hours.forEach(function (h, i) {
      var rp = typeof h.rainProb === "number" ? h.rainProb : 0;
      var bh = plotH * rp / 100;
      if (bh > 1) {
        if (ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(x(i) - barW / 2, padTop + plotH - bh, barW, bh, 3);
          ctx.fill();
        } else {
          ctx.fillRect(x(i) - barW / 2, padTop + plotH - bh, barW, bh);
        }
      }
    });

    /* area + line */
    var grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    grad.addColorStop(0, "rgba(242,169,59,.38)");
    grad.addColorStop(1, "rgba(242,169,59,.02)");
    ctx.beginPath();
    hours.forEach(function (h, i) {
      var px = x(i), py = y(temps[i]);
      if (i === 0) ctx.moveTo(px, py);
      else {
        var prevX = x(i - 1), prevY = y(temps[i - 1]);
        var midX = (prevX + px) / 2;
        ctx.bezierCurveTo(midX, prevY, midX, py, px, py);
      }
    });
    ctx.strokeStyle = "#d9821e";
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.lineTo(x(hours.length - 1), padTop + plotH);
    ctx.lineTo(x(0), padTop + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    /* dots + labels every 3 hours, plus max/min */
    ctx.font = "700 11.5px 'Avenir Next','Segoe UI',system-ui,sans-serif";
    ctx.textAlign = "center";
    var maxI = temps.indexOf(Math.max.apply(null, temps));
    var minI = temps.indexOf(Math.min.apply(null, temps));
    hours.forEach(function (h, i) {
      var px = x(i), py = y(temps[i]);
      if (i % 3 === 0 || i === maxI || i === minI) {
        ctx.beginPath();
        ctx.arc(px, py, i === maxI || i === minI ? 4.4 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = i === maxI ? "#ff6f59" : (i === minI ? "#2a9d8f" : "#d9821e");
        ctx.fill();
        ctx.fillStyle = "#17323b";
        ctx.fillText(Math.round(temps[i]) + "°", px, py - 10);
      }
      if (i % 6 === 0) {
        ctx.fillStyle = "#5d726f";
        ctx.fillText(h.isNow ? "Now" : fmtHour(h.time), px, cssH - 10);
      }
    });
  }

  function renderDaily() {
    var d = state.weather.daily;
    var weekMin = Math.min.apply(null, d.temperature_2m_min);
    var weekMax = Math.max.apply(null, d.temperature_2m_max);
    var span = Math.max(1, weekMax - weekMin);
    els.dailyList.innerHTML = d.time.map(function (date, i) {
      var info = wmoInfo(d.weather_code[i], true);
      var label = dayLabel(date, i);
      var rain = d.precipitation_probability_max[i];
      var left = (d.temperature_2m_min[i] - weekMin) / span * 100;
      var width = (d.temperature_2m_max[i] - d.temperature_2m_min[i]) / span * 100;
      return '<li class="day-row" style="animation-delay:' + (i * 0.06) + 's">' +
        '<span class="day-name">' + label.name +
          (label.sub ? "<small>" + label.sub + "</small>" : "<small>" + info.label + "</small>") + "</span>" +
        '<span class="day-icon" title="' + info.label + '">' + iconSvg(info.group, true) + "</span>" +
        '<span class="day-rain' + (rain === 0 ? " dry" : "") + '">' +
          (typeof rain === "number" ? Math.round(rain) + "% rain" : "—") + "</span>" +
        '<span class="day-range"><span class="lo">' + formatTemp(d.temperature_2m_min[i], state.unit) + "</span>" +
          '<span class="range-track"><span class="range-fill" style="left:' + left.toFixed(1) +
            "%;width:" + Math.max(width, 6).toFixed(1) + '%"></span></span>' +
          '<span class="hi">' + formatTemp(d.temperature_2m_max[i], state.unit) + "</span></span>" +
        "</li>";
    }).join("");
  }

  /* ---------- saved cities ---------- */
  function isSaved(place) {
    return state.saved.some(function (p) { return placeKey(p) === placeKey(place); });
  }
  function updateSaveButton() {
    var saved = isSaved(state.place);
    els.saveCityBtn.classList.toggle("is-saved", saved);
    els.saveCityBtn.setAttribute("aria-pressed", saved ? "true" : "false");
    els.saveCityLabel.textContent = saved ? "Saved" : "Save city";
  }
  function renderSaved() {
    els.savedEmpty.hidden = state.saved.length > 0;
    els.savedStrip.innerHTML = state.saved.map(function (p) {
      var live = state.savedLive[placeKey(p)];
      var body;
      if (live && live !== "error") {
        var info = wmoInfo(live.code, live.isDay);
        body = '<span class="saved-icon">' + iconSvg(info.group, live.isDay) + "</span>" +
          '<span><span class="saved-temp">' + formatTemp(live.tempC, state.unit) + "</span>" +
          '<span class="saved-cond">' + info.label + "</span></span>";
      } else if (live === "error") {
        body = '<span class="saved-cond">Live temp unavailable — tap to retry</span>';
      } else {
        body = '<span class="saved-cond">Loading live temp…</span>';
      }
      var current = placeKey(p) === placeKey(state.place);
      return '<div style="position:relative">' +
        '<button type="button" class="saved-card card' + (current ? " is-current" : "") +
          '" data-saved-key="' + placeKey(p) + '" aria-label="Show weather for ' + p.name + '">' +
          '<span class="saved-name">' + p.name + "</span>" +
          '<span class="saved-sub">' + [p.admin, p.country].filter(Boolean).join(", ") + "</span>" +
          '<span class="saved-main">' + body + "</span>" +
        "</button>" +
        '<button type="button" class="saved-remove" data-remove-key="' + placeKey(p) +
          '" aria-label="Remove ' + p.name + ' from saved cities">×</button>' +
        "</div>";
    }).join("");

    els.savedStrip.querySelectorAll("[data-saved-key]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = state.saved.find(function (s) { return placeKey(s) === btn.dataset.savedKey; });
        if (p) { loadWeather(p); window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" }); }
      });
    });
    els.savedStrip.querySelectorAll("[data-remove-key]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.saved = state.saved.filter(function (s) { return placeKey(s) !== btn.dataset.removeKey; });
        lsSet(LS.saved, state.saved);
        renderSaved();
        updateSaveButton();
        toast("Removed from saved cities.");
      });
    });
  }
  function fetchSavedLive() {
    state.saved.forEach(function (p) {
      var key = placeKey(p);
      var url = "https://api.open-meteo.com/v1/forecast?latitude=" + p.lat + "&longitude=" + p.lon +
        "&current=temperature_2m,weather_code,is_day&timezone=auto";
      fetchJson(url, 10000).then(function (data) {
        state.savedLive[key] = {
          tempC: data.current.temperature_2m,
          code: data.current.weather_code,
          isDay: !!data.current.is_day
        };
        renderSaved();
      }).catch(function () {
        state.savedLive[key] = "error";
        renderSaved();
      });
    });
  }

  /* ---------- clock ---------- */
  function updateClock() {
    if (!state.weather) return;
    try {
      var fmt = new Intl.DateTimeFormat("en-GB", {
        timeZone: state.weather.timezone,
        weekday: "short", day: "numeric", month: "short",
        hour: "numeric", minute: "2-digit", hour12: true
      });
      els.localTime.textContent = fmt.format(new Date());
    } catch (e) {
      els.localTime.textContent = fmtTime12(state.weather.current.time);
    }
  }
  setInterval(updateClock, 20000);

  /* ---------- presets ---------- */
  function renderChips() {
    els.presetChips.innerHTML = PRESETS.map(function (p) {
      return '<button type="button" class="chip" data-chip="' + p.name + '">' + p.name + "</button>";
    }).join("");
    els.presetChips.querySelectorAll(".chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        var p = PRESETS.find(function (x) { return x.name === chip.dataset.chip; });
        if (p) loadWeather(p);
      });
    });
    markActiveChip();
  }
  function markActiveChip() {
    if (!els.presetChips) return;
    els.presetChips.querySelectorAll(".chip").forEach(function (chip) {
      chip.classList.toggle("is-active", chip.dataset.chip === state.place.name);
    });
  }

  /* ---------- search ---------- */
  var searchTimer = null, searchResultsData = [], highlightIdx = -1;
  function closeSearch() {
    els.searchResults.hidden = true;
    els.searchInput.setAttribute("aria-expanded", "false");
    highlightIdx = -1;
  }
  function openSearch(html) {
    els.searchResults.innerHTML = html;
    els.searchResults.hidden = false;
    els.searchInput.setAttribute("aria-expanded", "true");
  }
  function doSearch(q) {
    var url = "https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(q) +
      "&count=6&language=en&format=json";
    fetchJson(url, 10000).then(function (data) {
      var results = data.results || [];
      searchResultsData = results;
      highlightIdx = -1;
      if (!results.length) {
        openSearch('<div class="search-empty">No places found for “' + q +
          '”. Try a different spelling.</div>');
        return;
      }
      openSearch(results.map(function (r, i) {
        var sub = [r.admin1, r.country].filter(Boolean).join(", ");
        return '<button type="button" role="option" id="search-opt-' + i + '" data-idx="' + i +
          '" aria-selected="false"><strong>' + r.name + "</strong><span>" + sub + "</span></button>";
      }).join(""));
      els.searchResults.querySelectorAll("button").forEach(function (btn) {
        btn.addEventListener("click", function () { pickSearchResult(parseInt(btn.dataset.idx, 10)); });
      });
    }).catch(function () {
      openSearch('<div class="search-empty">Search is unavailable right now — check your connection and try again.</div>');
    });
  }
  function pickSearchResult(i) {
    var r = searchResultsData[i];
    if (!r) return;
    closeSearch();
    els.searchInput.value = "";
    loadWeather({ name: r.name, admin: r.admin1 || "", country: r.country || "", lat: r.latitude, lon: r.longitude });
  }
  els.searchInput.addEventListener("input", function () {
    var q = els.searchInput.value.trim();
    clearTimeout(searchTimer);
    if (q.length < 2) { closeSearch(); return; }
    searchTimer = setTimeout(function () { doSearch(q); }, 300);
  });
  els.searchInput.addEventListener("keydown", function (e) {
    var buttons = els.searchResults.querySelectorAll("button");
    if (e.key === "Escape") { closeSearch(); return; }
    if (!buttons.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      highlightIdx = e.key === "ArrowDown"
        ? Math.min(buttons.length - 1, highlightIdx + 1)
        : Math.max(0, highlightIdx - 1);
      buttons.forEach(function (b, i) {
        b.classList.toggle("is-highlighted", i === highlightIdx);
        b.setAttribute("aria-selected", i === highlightIdx ? "true" : "false");
      });
      els.searchInput.setAttribute("aria-activedescendant", "search-opt-" + highlightIdx);
    } else if (e.key === "Enter" && highlightIdx >= 0) {
      e.preventDefault();
      pickSearchResult(highlightIdx);
    }
  });
  document.addEventListener("click", function (e) {
    if (!e.target.closest(".search-box")) closeSearch();
  });

  /* ---------- geolocation ---------- */
  els.locateBtn.addEventListener("click", function () {
    els.locateMsg.hidden = true;
    if (!navigator.geolocation) {
      els.locateMsg.textContent = "This browser doesn’t support location. Search your city above instead.";
      els.locateMsg.hidden = false;
      return;
    }
    els.locateBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(function (pos) {
      els.locateBtn.disabled = false;
      loadWeather({
        name: "My location", admin: "", country: "",
        lat: Math.round(pos.coords.latitude * 10000) / 10000,
        lon: Math.round(pos.coords.longitude * 10000) / 10000
      });
      toast("Showing weather for your location.");
    }, function (err) {
      els.locateBtn.disabled = false;
      els.locateMsg.textContent = err && err.code === 1
        ? "Location permission was denied. No problem — search your city above, or tap a preset chip."
        : "Couldn’t get your location right now. Search your city above instead.";
      els.locateMsg.hidden = false;
    }, { timeout: 10000, maximumAge: 300000 });
  });

  /* ---------- controls ---------- */
  function setUnit(unit) {
    state.unit = unit;
    lsSet(LS.unit, unit);
    els.unitC.classList.toggle("is-active", unit === "C");
    els.unitF.classList.toggle("is-active", unit === "F");
    els.unitC.setAttribute("aria-pressed", unit === "C" ? "true" : "false");
    els.unitF.setAttribute("aria-pressed", unit === "F" ? "true" : "false");
    if (state.weather) renderAll(false);
  }
  els.unitC.addEventListener("click", function () { setUnit("C"); });
  els.unitF.addEventListener("click", function () { setUnit("F"); });
  els.refreshBtn.addEventListener("click", function () {
    if (state.loading) return;
    loadWeather(state.place, { keepContent: true }).then(function () {
      if (!state.cachedAt) toast("Weather refreshed.");
    });
    fetchSavedLive();
  });
  els.retryBtn.addEventListener("click", function () { loadWeather(state.place); });
  els.saveCityBtn.addEventListener("click", function () {
    if (isSaved(state.place)) {
      state.saved = state.saved.filter(function (p) { return placeKey(p) !== placeKey(state.place); });
      toast(state.place.name + " removed from saved cities.");
    } else {
      if (state.saved.length >= 6) {
        toast("Saved cities is full (6). Remove one to add " + state.place.name + ".");
        return;
      }
      state.saved.push(state.place);
      toast(state.place.name + " saved — compare it below.");
      fetchSavedLive();
    }
    lsSet(LS.saved, state.saved);
    renderSaved();
    updateSaveButton();
  });
  els.copyBtn.addEventListener("click", function () {
    if (!state.weather) { toast("Weather is still loading."); return; }
    var cur = state.weather.current;
    var info = wmoInfo(cur.weather_code, cur.is_day);
    var aqiVal = state.aqi && state.aqi.current ? Math.round(state.aqi.current.us_aqi) : null;
    var text = "SkyCast · " + state.place.name + ": " +
      formatTemp(cur.temperature_2m, state.unit, true) + ", " + info.label +
      " (feels " + formatTemp(cur.apparent_temperature, state.unit, true) + "). " +
      "Today " + formatTemp(state.weather.daily.temperature_2m_max[0], state.unit) + "/" +
      formatTemp(state.weather.daily.temperature_2m_min[0], state.unit) +
      ", humidity " + Math.round(cur.relative_humidity_2m) + "%, wind " +
      Math.round(cur.wind_speed_10m) + " km/h " + windDirection(cur.wind_direction_10m) +
      (aqiVal !== null ? ", AQI " + aqiVal + " (" + aqiCategory(aqiVal).label + ")" : "") +
      ". Mausam dekho, din plan karo — https://siddhesh3586.github.io/skycast-weather/";
    function done() { toast("Weather summary copied."); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  });
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* clipboard unavailable */ }
    document.body.removeChild(ta);
  }

  var resizeTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      sizeSky();
      if (state.weather && !els.content.hidden) drawChart(hourlySlice(24));
    }, 180);
  });

  /* ---------- animated sky backdrop ---------- */
  var sky = { mode: "day-clear", particles: [], raf: null, w: 0, h: 0 };
  function sizeSky() {
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    sky.w = window.innerWidth; sky.h = window.innerHeight;
    els.skyCanvas.width = sky.w * dpr;
    els.skyCanvas.height = sky.h * dpr;
    var ctx = els.skyCanvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function seedSky() {
    var mode = sky.mode;
    var count = mode.indexOf("rain") >= 0 || mode === "storm" ? 90 :
      mode.indexOf("night") === 0 ? 110 : 26;
    if (window.innerWidth < 560) count = Math.round(count * 0.6);
    sky.particles = [];
    for (var i = 0; i < count; i++) {
      sky.particles.push({
        x: Math.random() * sky.w,
        y: Math.random() * sky.h,
        r: 0.6 + Math.random() * 1.9,
        speed: 0.25 + Math.random() * 0.9,
        drift: (Math.random() - 0.5) * 0.35,
        phase: Math.random() * Math.PI * 2,
        len: 12 + Math.random() * 18
      });
    }
  }
  function drawSky(ts) {
    var ctx = els.skyCanvas.getContext("2d");
    var mode = sky.mode;
    ctx.clearRect(0, 0, sky.w, sky.h);

    if (mode === "day-clear") {
      var glow = ctx.createRadialGradient(sky.w * 0.82, -60, 10, sky.w * 0.82, -60, 460);
      glow.addColorStop(0, "rgba(242,169,59,.5)");
      glow.addColorStop(0.35, "rgba(242,169,59,.18)");
      glow.addColorStop(1, "rgba(242,169,59,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, sky.w, sky.h);
    }
    if (mode.indexOf("night") === 0) {
      var moonGlow = ctx.createRadialGradient(sky.w * 0.85, 70, 6, sky.w * 0.85, 70, 240);
      moonGlow.addColorStop(0, "rgba(244,213,138,.35)");
      moonGlow.addColorStop(1, "rgba(244,213,138,0)");
      ctx.fillStyle = moonGlow;
      ctx.fillRect(0, 0, sky.w, sky.h);
    }

    var isRain = mode.indexOf("rain") >= 0 || mode === "storm";
    var isNight = mode.indexOf("night") === 0 || mode === "storm";
    sky.particles.forEach(function (p) {
      if (isRain) {
        ctx.strokeStyle = "rgba(190,225,220,.4)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - 3, p.y + p.len);
        ctx.stroke();
        p.y += 9 * p.speed + 5;
        p.x += p.drift;
        if (p.y > sky.h) { p.y = -20; p.x = Math.random() * sky.w; }
      } else if (isNight) {
        var tw = 0.35 + 0.65 * Math.abs(Math.sin(ts / 1400 + p.phase));
        ctx.fillStyle = "rgba(253,246,233," + (0.75 * tw).toFixed(3) + ")";
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        p.x += p.drift * 0.25;
        if (p.x < -4) p.x = sky.w + 4;
        if (p.x > sky.w + 4) p.x = -4;
      } else {
        /* soft drifting light motes / cloud haze in daytime */
        var pulse = 0.5 + 0.5 * Math.sin(ts / 2600 + p.phase);
        ctx.fillStyle = "rgba(253,246,233," + (0.05 + 0.07 * pulse).toFixed(3) + ")";
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, 46 + p.r * 26, 15 + p.r * 8, 0, 0, Math.PI * 2);
        ctx.fill();
        p.x += 0.16 * p.speed + p.drift * 0.2;
        if (p.x - 90 > sky.w) { p.x = -90; p.y = Math.random() * sky.h * 0.55; }
      }
    });
    if (!reducedMotion && !document.hidden) {
      sky.raf = requestAnimationFrame(drawSky);
    }
  }
  function setSky(mode) {
    sky.mode = mode;
    document.body.dataset.sky = mode;
    seedSky();
    if (sky.raf) cancelAnimationFrame(sky.raf);
    if (reducedMotion) { drawSky(0); }
    else sky.raf = requestAnimationFrame(drawSky);
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && !reducedMotion) {
      if (sky.raf) cancelAnimationFrame(sky.raf);
      sky.raf = requestAnimationFrame(drawSky);
    }
  });

  /* ---------- init ---------- */
  state.unit = lsGet(LS.unit, "C") === "F" ? "F" : "C";
  state.saved = lsGet(LS.saved, []);
  if (!Array.isArray(state.saved)) state.saved = [];
  var lastPlace = lsGet(LS.place, null);
  if (lastPlace && typeof lastPlace.lat === "number") state.place = lastPlace;

  sizeSky();
  renderChips();
  els.unitC.classList.toggle("is-active", state.unit === "C");
  els.unitF.classList.toggle("is-active", state.unit === "F");
  els.unitC.setAttribute("aria-pressed", state.unit === "C" ? "true" : "false");
  els.unitF.setAttribute("aria-pressed", state.unit === "F" ? "true" : "false");
  setSky("day-clear");

  /* Instant paint from cache (clearly labelled), then refresh live. */
  var cache = lsGet(LS.cache, null);
  if (cache && cache.weather && placeKey(cache.place) === placeKey(state.place)) {
    state.weather = cache.weather;
    state.aqi = cache.aqi || null;
    state.aqiFailed = !cache.aqi;
    state.cachedAt = cache.fetchedAt;
    els.skeleton.hidden = true;
    renderAll(false);
    loadWeather(state.place, { keepContent: true });
  } else {
    loadWeather(state.place);
  }
  if (state.saved.length) fetchSavedLive();
})();
}
