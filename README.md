# SkyCast — Live Weather Studio

**Mausam dekho, din plan karo.**

A premium, mobile-first live weather studio. Every number on the page is real —
fetched live from the free [Open-Meteo](https://open-meteo.com/) APIs (no API key,
no sign-up). If the network fails, SkyCast shows an honest error with a retry
button, or your last cached reading clearly labelled "Cached". It never invents
weather.

**Live:** https://siddhesh3586.github.io/skycast-weather/

## Features

- **Live hero** — current temperature (count-up), condition with day/night WMO
  icons, feels-like, today's high/low, sunrise/sunset, local time in the city's
  own timezone, last-updated stamp.
- **Search any city** — Open-Meteo geocoding with debounced results, full
  keyboard support (arrows / Enter / Escape) and an empty state.
  **Use my location** via browser geolocation, with a graceful message if denied.
- **Preset chips** — Panvel (default), Mumbai, Delhi, Bengaluru, Chennai,
  Kolkata, Hyderabad, Pune, Jaipur, Kochi.
- **Detail grid** — humidity, wind speed + compass direction + gusts, pressure,
  cloud cover, precipitation, UV index max with level, US AQI with category,
  PM2.5 / PM10. An AQI outage never breaks the weather ("AQI unavailable").
- **Plan your day** — an outdoor score (0–100) computed transparently from
  temperature, rain chance, wind, humidity, UV and AQI; the best 3-hour outdoor
  window in the next 12 hours; umbrella, clothing and body-care tips.
- **Next 24 hours** — scrollable hour cards plus a canvas temperature-curve
  chart with rain-chance bars (devicePixelRatio-aware, redraws on resize and
  unit change).
- **7-day forecast** — condition icons, rain chance, and temperature-range bars
  positioned against the week's min/max.
- **Saved cities** — save up to 6 cities, compare their live temperature and
  condition side by side, tap to load, remove anytime (localStorage).
- **°C / °F toggle** (persisted, converts everything including charts), refresh
  button, and copy-summary to clipboard.
- **Animated sky backdrop** that reacts to the real condition and day/night —
  sun glow, drifting haze, rain streaks, twinkling stars — lightweight and
  `prefers-reduced-motion` friendly.
- GSAP + ScrollTrigger enhancement layer (safe no-op if the CDN fails),
  spring-easing micro-interactions, loading skeleton, accessible labels,
  focus rings and `aria-live` updates, SEO/OG meta and an inline SVG favicon.

## Tech

Vanilla HTML / CSS / JavaScript. No build step, no backend.

| File | Purpose |
| --- | --- |
| `index.html` | Page structure + meta |
| `style.css` | Deep teal-ink / amber / coral / cream design system |
| `script.js` | Pure weather logic (WMO mapping, scoring, tips) + app |
| `gsap-enhance.js` | Shared GSAP animation layer |

## Data sources (all free, no key)

- Forecast: `api.open-meteo.com/v1/forecast`
- Geocoding: `geocoding-api.open-meteo.com/v1/search`
- Air quality: `air-quality-api.open-meteo.com/v1/air-quality`

Live data: Open-Meteo. Saved cities and preferences stay in your browser's
localStorage — nothing is sent anywhere else.

Built by [Siddhesh Mahadik](https://siddhesh3586.github.io/).
