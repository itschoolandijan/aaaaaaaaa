import { TRANSLATIONS } from './data/translations.js';
import {
  DEFAULT_LANG,
  SUPPORTED_LANGS,
  tVal,
  formatAreaKm2,
  formatPopulationWithYear,
  formatStatNumber,
  searchLocations,
  filterAttractions,
  validateContactForm
} from './lib/uzbekistan-helpers.js';

const STORAGE_KEY = 'uzbekistan_tourism_lang';

const state = {
  lang: loadInitialLang(),
  data: null,
  adm1Geo: null,
  adm2Geo: null,
  selectedRegionId: null,
  selectedDistrictId: null,
  activePanelTab: 'overview',
  showRegionsLayer: true,
  showDistrictsLayer: false,
  showMarkersLayer: true,
  showLabels: true,
  attractionCategory: 'all',
  cityRegionFilter: 'all',
  chartMode: 'population',
  heroSlideIndex: 0
};

let map = null;
let regionsGeoLayer = null;
let districtsGeoLayer = null;
let markersLayer = null;
let labelsLayer = null;
let statsChart = null;
const regionLayerById = new Map();
const districtLayersByGeoName = new Map();

const MAP_LABEL_ANCHORS = {
  karakalpakstan: [43.25, 59.1],
  khorezm: [41.52, 60.55],
  navoiy: [42.15, 64.15],
  bukhara: [40.15, 63.7],
  samarkand: [39.78, 66.25],
  kashkadarya: [38.82, 65.75],
  surkhandarya: [37.92, 67.62],
  jizzakh: [40.35, 67.55],
  syrdarya: [40.55, 68.75],
  'tashkent-region': [40.98, 69.9],
  'tashkent-city': [41.48, 69.1],
  namangan: [41.18, 71.35],
  fergana: [40.25, 71.32],
  andijan: [40.78, 72.52]
};

function getShortRegionLabel(region) {
  const full = tVal(region.name, state.lang);
  return full
    .replace(/\s+(Region|viloyati|область)$/i, '')
    .replace(/^Republic of\s+/i, '')
    .replace(/^Республика\s+/i, '')
    .replace(/\s+Respublikasi$/i, '');
}

function loadInitialLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && SUPPORTED_LANGS.includes(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_LANG;
}

function saveLang(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore storage errors
  }
}

function uiText(key) {
  return TRANSLATIONS[state.lang]?.[key] ?? TRANSLATIONS.uz[key] ?? key;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderResilientImage(src, alt, fallbackTitle) {
  const safeSrc = escapeHtml(src);
  const safeAlt = escapeHtml(alt);
  const safeFallback = escapeHtml(fallbackTitle || alt);
  return `<img src="${safeSrc}" alt="${safeAlt}" referrerpolicy="no-referrer" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><div class="img-fallback-box" style="display:none;">${safeFallback}</div>`;
}

/* ==========================================================================
   Bootstrap & Fetch External/Local JSON & GeoJSON
   ========================================================================== */

async function init() {
  setupStaticEvents();
  setupScrollObserver();
  applyLanguage(state.lang, false);

  try {
    const [dataRes, adm1Res, adm2Res] = await Promise.all([
      fetch('/data/uzbekistan-data.json'),
      fetch('/data/uzb-adm1.geojson'),
      fetch('/data/uzb-adm2.geojson')
    ]);

    if (!dataRes.ok || !adm1Res.ok || !adm2Res.ok) {
      throw new Error('Failed to load geographic or statistical datasets.');
    }

    state.data = await dataRes.json();
    state.adm1Geo = await adm1Res.json();
    state.adm2Geo = await adm2Res.json();

    populateRegionSelects();
    initMap();
    renderAllDynamicSections();
    startHeroGalleryRotation();
  } catch (err) {
    console.error(err);
    const loadingEl = document.getElementById('mapLoadingOverlay');
    if (loadingEl) {
      loadingEl.textContent = 'Unable to load map dataset.';
    }
  }
}

/* ==========================================================================
   Language Switching (UZ Default, RU, EN)
   ========================================================================== */

function applyLanguage(lang, shouldRenderDynamic = true) {
  state.lang = SUPPORTED_LANGS.includes(lang) ? lang : DEFAULT_LANG;
  saveLang(state.lang);
  document.documentElement.lang = state.lang;

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    const active = btn.dataset.lang === state.lang;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (!key) return;
    const val = uiText(key);
    if (typeof val === 'string') {
      el.textContent = val;
    }
  });

  const searchInput = document.getElementById('globalSearchInput');
  if (searchInput) {
    searchInput.placeholder = uiText('searchPlaceholder');
  }

  renderAboutPillars();

  if (shouldRenderDynamic && state.data) {
    populateRegionSelects();
    renderAllDynamicSections();
    refreshMapLabelsAndLayers();
  }
}

function renderAboutPillars() {
  const container = document.getElementById('aboutPillars');
  if (!container) return;
  const pillars = TRANSLATIONS[state.lang]?.aboutPillars || [];
  container.innerHTML = pillars
    .map(
      (p) => `
      <article class="pillar-card">
        <h3>${escapeHtml(p.title)}</h3>
        <p>${escapeHtml(p.text)}</p>
      </article>
    `
    )
    .join('');
}

function populateRegionSelects() {
  if (!state.data) return;
  const regions = state.data.regions;
  const targets = [
    { id: 'regionFilterSelect', defaultLabel: uiText('filterAllRegions') },
    { id: 'cityRegionFilter', defaultLabel: uiText('filterAllRegions') },
    { id: 'contactRegionSelect', defaultLabel: uiText('filterAllRegions') }
  ];

  for (const t of targets) {
    const sel = document.getElementById(t.id);
    if (!sel) continue;
    const prev = sel.value || 'all';
    sel.innerHTML = `<option value="all">${escapeHtml(t.defaultLabel)}</option>`;
    for (const r of regions) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = tVal(r.name, state.lang);
      sel.appendChild(opt);
    }
    if ([...sel.options].some((o) => o.value === prev)) {
      sel.value = prev;
    }
  }
}

function renderAllDynamicSections() {
  renderMapRegionStrip();
  renderInfoPanel();
  renderKarakalpakstanSection();
  renderAttractionsGrid();
  renderRegionsGrid();
  renderCitiesGrid();
  renderStatsChart();
}

/* ==========================================================================
   Hero Showcase Rotation
   ========================================================================== */

function startHeroGalleryRotation() {
  const slides = [
    {
      url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8c/RegistanSquare_Samarkand.jpg/1280px-RegistanSquare_Samarkand.jpg',
      name: 'Registan Square, Samarkand',
      source: 'https://commons.wikimedia.org/wiki/File:RegistanSquare_Samarkand.jpg'
    },
    {
      url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/39/Kalon-Ensemble_Buchara.jpg/1280px-Kalon-Ensemble_Buchara.jpg',
      name: 'Poi Kalyan Ensemble, Bukhara',
      source: 'https://commons.wikimedia.org/wiki/File:Kalon-Ensemble_Buchara.jpg'
    },
    {
      url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c3/Islam_Khodja_Madrasa_01.jpg/1280px-Islam_Khodja_Madrasa_01.jpg',
      name: 'Itchan Kala, Khiva',
      source: 'https://commons.wikimedia.org/wiki/File:Islam_Khodja_Madrasa_01.jpg'
    }
  ];

  const img = document.getElementById('heroBgImage');
  const nameEl = document.getElementById('heroPhotoName');
  const sourceEl = document.getElementById('heroPhotoSource');
  if (!img || !nameEl || !sourceEl) return;

  setInterval(() => {
    state.heroSlideIndex = (state.heroSlideIndex + 1) % slides.length;
    const s = slides[state.heroSlideIndex];
    img.style.opacity = '0.35';
    setTimeout(() => {
      img.src = s.url;
      img.alt = s.name;
      nameEl.textContent = s.name;
      sourceEl.href = s.source;
      img.style.opacity = '1';
    }, 320);
  }, 7500);
}

/* ==========================================================================
   Interactive Leaflet.js Map (GeoJSON ADM1 + ADM2 + Markers)
   ========================================================================== */

function initMap() {
  const loadingOverlay = document.getElementById('mapLoadingOverlay');
  if (typeof window.L === 'undefined') {
    if (loadingOverlay) loadingOverlay.textContent = 'Leaflet failed to initialize.';
    return;
  }

  window.L.Icon.Default.imagePath = '/vendor/images/';

  map = window.L.map('uzbekistanMap', {
    center: [41.35, 64.5],
    zoom: 5,
    minZoom: 4,
    maxZoom: 14,
    zoomControl: false,
    scrollWheelZoom: true
  });

  // Clean keyless Esri World Light Gray Base layer
  window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri · geoBoundaries',
    maxZoom: 16
  }).addTo(map);

  buildRegionsLayer();
  buildDistrictsLayer();
  buildMarkersLayer();
  buildLabelsLayer();

  map.on('zoomend', () => {
    if (state.showLabels) buildLabelsLayer();
  });

  if (regionsGeoLayer && regionsGeoLayer.getBounds().isValid()) {
    map.fitBounds(regionsGeoLayer.getBounds(), { padding: [18, 18] });
  }

  if (loadingOverlay) {
    loadingOverlay.hidden = true;
  }
}

function getRegionByIso(iso) {
  return state.data?.regions.find((r) => r.iso === iso) || null;
}

function getRegionById(id) {
  return state.data?.regions.find((r) => r.id === id) || null;
}

function styleRegionFeature(feature) {
  const region = getRegionByIso(feature.properties.shapeISO);
  const isSelected = region && region.id === state.selectedRegionId;
  const fill = region ? region.color : '#64748b';
  return {
    color: isSelected ? '#171a1f' : '#ffffff',
    weight: isSelected ? 2.5 : 1.4,
    opacity: 1,
    fillColor: fill,
    fillOpacity: isSelected ? 0.62 : state.selectedRegionId ? 0.24 : 0.48
  };
}

function buildRegionsLayer() {
  if (!map || !state.adm1Geo) return;
  if (regionsGeoLayer) map.removeLayer(regionsGeoLayer);
  regionLayerById.clear();

  regionsGeoLayer = window.L.geoJSON(state.adm1Geo, {
    style: styleRegionFeature,
    onEachFeature: (feature, layer) => {
      const region = getRegionByIso(feature.properties.shapeISO);
      if (region) {
        regionLayerById.set(region.id, layer);
      }

      const labelText = region ? tVal(region.name, state.lang) : feature.properties.shapeName;
      layer.bindTooltip(labelText, {
        sticky: true,
        direction: 'auto',
        className: 'uz-region-tooltip'
      });

      layer.on({
        mouseover: (e) => {
          const target = e.target;
          target.setStyle({ weight: 2.6, fillOpacity: 0.68 });
        },
        mouseout: () => {
          regionsGeoLayer.resetStyle();
        },
        click: () => {
          if (region) {
            selectRegion(region.id);
          }
        }
      });
    }
  });

  if (state.showRegionsLayer) {
    regionsGeoLayer.addTo(map);
  }
}

function buildDistrictsLayer() {
  if (!map || !state.adm2Geo) return;
  if (districtsGeoLayer) map.removeLayer(districtsGeoLayer);
  districtLayersByGeoName.clear();

  const selectedRegion = getRegionById(state.selectedRegionId);

  const filteredFeatures = selectedRegion
    ? state.adm2Geo.features.filter((f) => f.properties.parentISO === selectedRegion.iso)
    : state.adm2Geo.features;

  districtsGeoLayer = window.L.geoJSON(
    { type: 'FeatureCollection', features: filteredFeatures },
    {
      style: (feature) => {
        const parentRegion = getRegionByIso(feature.properties.parentISO);
        const activeDist =
          state.selectedDistrictId &&
          parentRegion?.districts.some(
            (d) => d.id === state.selectedDistrictId && d.geoName === feature.properties.shapeName
          );
        return {
          color: activeDist ? '#b78628' : '#1e293b',
          weight: activeDist ? 2.5 : 1,
          dashArray: activeDist ? null : '3 3',
          fillColor: activeDist ? '#b78628' : parentRegion?.color || '#0e8a8a',
          fillOpacity: activeDist ? 0.52 : 0.16
        };
      },
      onEachFeature: (feature, layer) => {
        const key = `${feature.properties.parentISO}::${feature.properties.shapeName}`;
        districtLayersByGeoName.set(key, layer);

        const parentRegion = getRegionByIso(feature.properties.parentISO);
        const matchedDistrict = parentRegion?.districts.find(
          (d) => d.geoName.toLowerCase() === String(feature.properties.shapeName).toLowerCase()
        );
        const title = matchedDistrict
          ? tVal(matchedDistrict.name, state.lang)
          : feature.properties.shapeName;

        layer.bindTooltip(title, {
          sticky: true,
          className: 'uz-region-tooltip'
        });

        layer.on('click', () => {
          if (parentRegion && matchedDistrict) {
            selectDistrict(parentRegion.id, matchedDistrict.id, false);
          } else if (parentRegion) {
            selectRegion(parentRegion.id);
          }
        });
      }
    }
  );

  if (state.showDistrictsLayer) {
    districtsGeoLayer.addTo(map);
  }
}

function buildMarkersLayer() {
  if (!map || !state.data) return;
  if (markersLayer) map.removeLayer(markersLayer);

  markersLayer = window.L.layerGroup();

  // Cities markers
  for (const city of state.data.cities) {
    const icon = window.L.divIcon({
      className: 'uz-city-marker-wrap',
      html: '<div class="uz-city-marker"></div>',
      iconSize: [12, 12],
      iconAnchor: [6, 6]
    });
    const marker = window.L.marker(city.coords, { icon });
    marker.bindTooltip(tVal(city.name, state.lang), {
      direction: 'top',
      offset: [0, -6],
      className: 'uz-region-tooltip'
    });
    marker.on('click', () => openCityModal(city.id));
    markersLayer.addLayer(marker);
  }

  // Tourist Attraction markers
  for (const attr of state.data.attractions) {
    const icon = window.L.divIcon({
      className: 'uz-attraction-marker-wrap',
      html: '<div class="uz-attraction-marker"></div>',
      iconSize: [14, 14],
      iconAnchor: [7, 7]
    });
    const marker = window.L.marker(attr.coords, { icon });
    marker.bindTooltip(tVal(attr.name, state.lang), {
      direction: 'top',
      offset: [0, -8],
      className: 'uz-region-tooltip'
    });
    marker.on('click', () => openAttractionModal(attr.id));
    markersLayer.addLayer(marker);
  }

  if (state.showMarkersLayer) {
    markersLayer.addTo(map);
  }
}

function buildLabelsLayer() {
  if (!map || !state.data) return;
  if (labelsLayer) map.removeLayer(labelsLayer);

  if (!state.showLabels) return;

  labelsLayer = window.L.layerGroup();
  const zoom = map.getZoom();

  for (const region of state.data.regions) {
    const isSelected = region.id === state.selectedRegionId;
    const pos = zoom <= 6 ? MAP_LABEL_ANCHORS[region.id] || region.coords : region.coords;
    const text = zoom >= 7 || isSelected ? tVal(region.name, state.lang) : getShortRegionLabel(region);
    const icon = window.L.divIcon({
      className: 'uz-map-label-wrap',
      html: `<span class="uz-map-label ${isSelected ? 'is-selected' : ''}">${escapeHtml(text)}</span>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    const marker = window.L.marker(pos, { icon, interactive: false, keyboard: false });
    labelsLayer.addLayer(marker);
  }

  labelsLayer.addTo(map);
}

function refreshMapLabelsAndLayers() {
  buildRegionsLayer();
  buildDistrictsLayer();
  buildMarkersLayer();
  buildLabelsLayer();
}

function selectRegion(regionId, scrollToMap = false) {
  const region = getRegionById(regionId);
  if (!region) return;

  state.selectedRegionId = region.id;
  state.selectedDistrictId = null;
  state.activePanelTab = 'overview';
  state.showDistrictsLayer = true;
  updateLayerToggleButtons();

  refreshMapLabelsAndLayers();

  const layer = regionLayerById.get(region.id);
  if (map && layer && layer.getBounds().isValid()) {
    map.flyToBounds(layer.getBounds(), { padding: [26, 26], duration: 0.75 });
  } else if (map) {
    map.flyTo(region.coords, region.zoom || 7, { duration: 0.75 });
  }

  renderMapRegionStrip();
  renderInfoPanel();

  if (scrollToMap) {
    document.getElementById('map')?.scrollIntoView({ behavior: 'smooth' });
  }
}

function selectDistrict(regionId, districtId, shouldZoom = true) {
  const region = getRegionById(regionId);
  const district = region?.districts.find((d) => d.id === districtId);
  if (!region || !district) return;

  state.selectedRegionId = region.id;
  state.selectedDistrictId = district.id;
  state.showDistrictsLayer = true;
  updateLayerToggleButtons();

  refreshMapLabelsAndLayers();

  if (shouldZoom && map) {
    const key = `${region.iso}::${district.geoName}`;
    const dLayer = districtLayersByGeoName.get(key);
    if (dLayer && dLayer.getBounds().isValid()) {
      map.flyToBounds(dLayer.getBounds(), { padding: [40, 40], duration: 0.7 });
    } else {
      map.flyTo(district.coords || region.coords, 10, { duration: 0.7 });
    }
  }

  renderMapRegionStrip();
  renderInfoPanel();
}

function resetMapView() {
  state.selectedRegionId = null;
  state.selectedDistrictId = null;
  state.showDistrictsLayer = false;
  updateLayerToggleButtons();

  refreshMapLabelsAndLayers();
  if (map && regionsGeoLayer && regionsGeoLayer.getBounds().isValid()) {
    map.flyToBounds(regionsGeoLayer.getBounds(), { padding: [18, 18], duration: 0.65 });
  }
  renderMapRegionStrip();
  renderInfoPanel();
}

function updateLayerToggleButtons() {
  const mapBtns = [
    ['toggleRegionsLayer', state.showRegionsLayer],
    ['toggleDistrictsLayer', state.showDistrictsLayer],
    ['toggleMarkersLayer', state.showMarkersLayer],
    ['toggleLabelsLayer', state.showLabels]
  ];
  for (const [id, active] of mapBtns) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }
}

function renderMapRegionStrip() {
  const strip = document.getElementById('mapRegionStrip');
  if (!strip || !state.data) return;

  strip.innerHTML = state.data.regions
    .map((r) => {
      const active = r.id === state.selectedRegionId;
      return `
        <button type="button" class="region-chip-btn ${active ? 'is-active' : ''}" data-region-jump="${r.id}">
          <span class="region-swatch" style="background:${r.color};"></span>
          <span>${escapeHtml(tVal(r.name, state.lang))}</span>
        </button>
      `;
    })
    .join('');

  strip.querySelectorAll('[data-region-jump]').forEach((btn) => {
    btn.addEventListener('click', () => selectRegion(btn.dataset.regionJump));
  });
}

/* ==========================================================================
   Map Side Information Panel (National / Region / District)
   ========================================================================== */

function renderInfoPanel() {
  const panel = document.getElementById('mapInfoPanel');
  if (!panel || !state.data) return;

  const unavailable = uiText('dataUnavailable');

  // 1. District Detail View
  if (state.selectedRegionId && state.selectedDistrictId) {
    const region = getRegionById(state.selectedRegionId);
    const district = region?.districts.find((d) => d.id === state.selectedDistrictId);
    if (region && district) {
      panel.innerHTML = `
        <div class="panel-breadcrumb">
          <button type="button" class="panel-back-btn" id="panelBackToRegionBtn">← ${escapeHtml(uiText('panelBackRegion'))}</button>
          <span>${escapeHtml(tVal(region.name, state.lang))}</span>
        </div>
        <h3 class="panel-title">${escapeHtml(tVal(district.name, state.lang))}</h3>
        <div class="panel-stat-grid">
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('panelDistrictCenter'))}</span>
            <strong class="panel-stat-val">${escapeHtml(tVal(district.center, state.lang))}</strong>
          </div>
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('panelPopulation'))}</span>
            <strong class="panel-stat-val tabular-nums">${escapeHtml(formatPopulationWithYear(district.population, district.populationYear, state.lang, unavailable))}</strong>
          </div>
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('panelArea'))}</span>
            <strong class="panel-stat-val tabular-nums">${escapeHtml(formatAreaKm2(district.areaKm2, state.lang, unavailable))}</strong>
          </div>
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('attrLocation'))}</span>
            <strong class="panel-stat-val tabular-nums">${district.coords[0].toFixed(2)}°N, ${district.coords[1].toFixed(2)}°E</strong>
          </div>
        </div>
        <div class="panel-block">
          <h4>${escapeHtml(uiText('panelDistrictInfo'))}</h4>
          <p>${escapeHtml(tVal(district.info, state.lang))}</p>
        </div>
        <div class="panel-block">
          <h4>${escapeHtml(uiText('panelDistrictAttractions'))}</h4>
          <p>${escapeHtml(tVal(district.attractions, state.lang))}</p>
        </div>
        <div class="panel-block">
          <button type="button" class="btn-primary" id="highlightDistrictMapBtn">${escapeHtml(uiText('panelDistrictShowMap'))}</button>
        </div>
      `;

      document.getElementById('panelBackToRegionBtn')?.addEventListener('click', () => {
        state.selectedDistrictId = null;
        state.activePanelTab = 'districts';
        renderInfoPanel();
      });
      document.getElementById('highlightDistrictMapBtn')?.addEventListener('click', () => {
        selectDistrict(region.id, district.id, true);
      });
      return;
    }
  }

  // 2. Region Detail View
  if (state.selectedRegionId) {
    const region = getRegionById(state.selectedRegionId);
    if (region) {
      const regionCities = state.data.cities.filter((c) => c.regionId === region.id);
      const monuments = tVal(region.monuments, state.lang) || [];
      const destinations = tVal(region.destinations, state.lang) || [];
      const facts = tVal(region.facts, state.lang) || [];

      let tabBody = '';
      if (state.activePanelTab === 'overview') {
        tabBody = `
          <div class="panel-block">
            <h4>${escapeHtml(uiText('panelGallery'))}</h4>
            <div class="panel-gallery">
              ${region.photos
                .map(
                  (p) => `
                  <figure class="panel-photo-card" style="margin:0;">
                    ${renderResilientImage(p.url, tVal(p.caption, state.lang), tVal(region.name, state.lang))}
                    <figcaption class="panel-photo-cap">
                      ${escapeHtml(tVal(p.caption, state.lang))} ·
                      <a href="${escapeHtml(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.credit)}</a>
                    </figcaption>
                  </figure>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="panel-block">
            <h4>${escapeHtml(uiText('panelMonuments'))}</h4>
            <ul class="panel-list">${monuments.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul>
          </div>
          <div class="panel-block">
            <h4>${escapeHtml(uiText('panelDestinations'))}</h4>
            <ul class="panel-list">${destinations.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>
          </div>
          <div class="panel-block">
            <h4>${escapeHtml(uiText('panelCulture'))}</h4>
            <p>${escapeHtml(tVal(region.culture, state.lang))}</p>
          </div>
          <div class="panel-block">
            <h4>${escapeHtml(uiText('panelClimate'))}</h4>
            <p>${escapeHtml(tVal(region.climate, state.lang))}</p>
          </div>
          <div class="panel-block">
            <h4>${escapeHtml(uiText('panelFacts'))}</h4>
            <ul class="panel-list">${facts.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
          </div>
        `;
      } else if (state.activePanelTab === 'cities') {
        tabBody = `
          <div class="panel-sublist">
            ${
              regionCities.length
                ? regionCities
                    .map(
                      (c) => `
                  <button type="button" class="panel-subitem-btn" data-open-city="${c.id}">
                    <div>
                      <div class="panel-subitem-title">${escapeHtml(tVal(c.name, state.lang))}</div>
                      <div class="panel-subitem-meta tabular-nums">${escapeHtml(formatPopulationWithYear(c.population, c.populationYear, state.lang, unavailable))}</div>
                    </div>
                    <span class="btn-link">${escapeHtml(uiText('attrReadMore'))} →</span>
                  </button>
                `
                    )
                    .join('')
                : `<p class="panel-lead">${escapeHtml(unavailable)}</p>`
            }
          </div>
        `;
      } else {
        tabBody = `
          <div class="panel-sublist">
            ${region.districts
              .map(
                (d) => `
              <button type="button" class="panel-subitem-btn" data-open-district="${d.id}">
                <div>
                  <div class="panel-subitem-title">${escapeHtml(tVal(d.name, state.lang))}</div>
                  <div class="panel-subitem-meta">${escapeHtml(uiText('panelDistrictCenter'))}: ${escapeHtml(tVal(d.center, state.lang))}</div>
                </div>
                <span class="btn-link">${escapeHtml(uiText('attrReadMore'))} →</span>
              </button>
            `
              )
              .join('')}
          </div>
        `;
      }

      panel.innerHTML = `
        <div class="panel-breadcrumb">
          <button type="button" class="panel-back-btn" id="panelResetNationalBtn">← ${escapeHtml(uiText('panelBackNational'))}</button>
          <span>${escapeHtml(region.iso)}</span>
        </div>
        <h3 class="panel-title">${escapeHtml(tVal(region.name, state.lang))}</h3>
        <div class="panel-stat-grid">
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('panelCenter'))}</span>
            <strong class="panel-stat-val">${escapeHtml(tVal(region.capital, state.lang))}</strong>
          </div>
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('panelDistrictsCount'))}</span>
            <strong class="panel-stat-val tabular-nums">${region.districts.length}</strong>
          </div>
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('panelPopulation'))}</span>
            <strong class="panel-stat-val tabular-nums">${escapeHtml(formatPopulationWithYear(region.population, region.populationYear, state.lang, unavailable))}</strong>
          </div>
          <div class="panel-stat-box">
            <span class="panel-stat-label">${escapeHtml(uiText('panelArea'))}</span>
            <strong class="panel-stat-val tabular-nums">${escapeHtml(formatAreaKm2(region.areaKm2, state.lang, unavailable))}</strong>
          </div>
        </div>
        <p class="panel-source-line">${escapeHtml(uiText('panelSource'))}: ${escapeHtml(region.statSource)}</p>

        <div class="panel-tabs" role="tablist">
          <button type="button" class="panel-tab-btn ${state.activePanelTab === 'overview' ? 'is-active' : ''}" data-panel-tab="overview">${escapeHtml(uiText('panelTabOverview'))}</button>
          <button type="button" class="panel-tab-btn ${state.activePanelTab === 'cities' ? 'is-active' : ''}" data-panel-tab="cities">${escapeHtml(uiText('panelTabCities'))} (${regionCities.length})</button>
          <button type="button" class="panel-tab-btn ${state.activePanelTab === 'districts' ? 'is-active' : ''}" data-panel-tab="districts">${escapeHtml(uiText('panelTabDistricts'))} (${region.districts.length})</button>
        </div>

        ${tabBody}
      `;

      document.getElementById('panelResetNationalBtn')?.addEventListener('click', resetMapView);
      panel.querySelectorAll('[data-panel-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activePanelTab = btn.dataset.panelTab;
          renderInfoPanel();
        });
      });
      panel.querySelectorAll('[data-open-city]').forEach((btn) => {
        btn.addEventListener('click', () => openCityModal(btn.dataset.openCity));
      });
      panel.querySelectorAll('[data-open-district]').forEach((btn) => {
        btn.addEventListener('click', () => selectDistrict(region.id, btn.dataset.openDistrict, true));
      });
      return;
    }
  }

  // 3. Default National Overview Panel
  panel.innerHTML = `
    <p class="section-kicker" style="margin:0;">${escapeHtml(uiText('panelEmptyKicker'))}</p>
    <h3 class="panel-title">${escapeHtml(uiText('panelEmptyTitle'))}</h3>
    <p class="panel-lead">${escapeHtml(uiText('panelEmptyLead'))}</p>
    <div class="panel-stat-grid">
      <div class="panel-stat-box">
        <span class="panel-stat-label">${escapeHtml(uiText('statRegionsLabel'))}</span>
        <strong class="panel-stat-val tabular-nums">14</strong>
      </div>
      <div class="panel-stat-box">
        <span class="panel-stat-label">${escapeHtml(uiText('panelPopulation'))}</span>
        <strong class="panel-stat-val tabular-nums">${escapeHtml(formatPopulationWithYear(state.data.meta.totalPopulation, state.data.meta.populationYear, state.lang, unavailable))}</strong>
      </div>
      <div class="panel-stat-box">
        <span class="panel-stat-label">${escapeHtml(uiText('panelArea'))}</span>
        <strong class="panel-stat-val tabular-nums">${escapeHtml(formatAreaKm2(state.data.meta.totalAreaKm2, state.lang, unavailable))}</strong>
      </div>
      <div class="panel-stat-box">
        <span class="panel-stat-label">${escapeHtml(uiText('panelDistrictsCount'))}</span>
        <strong class="panel-stat-val tabular-nums">${state.data.regions.reduce((s, r) => s + r.districts.length, 0)}</strong>
      </div>
    </div>
    <p class="panel-source-line">${escapeHtml(state.data.meta.statSource)}</p>
    <div class="panel-block">
      <h4>${escapeHtml(uiText('panelQuickPick'))}</h4>
      <div class="panel-sublist">
        ${state.data.regions
          .map(
            (r) => `
          <button type="button" class="panel-subitem-btn" data-quick-region="${r.id}">
            <div>
              <div class="panel-subitem-title">${escapeHtml(tVal(r.name, state.lang))}</div>
              <div class="panel-subitem-meta">${escapeHtml(tVal(r.capital, state.lang))} · ${r.districts.length} ${escapeHtml(uiText('panelDistrictsCount').toLowerCase())}</div>
            </div>
            <span class="region-swatch" style="background:${r.color};width:12px;height:12px;"></span>
          </button>
        `
          )
          .join('')}
      </div>
    </div>
  `;

  panel.querySelectorAll('[data-quick-region]').forEach((btn) => {
    btn.addEventListener('click', () => selectRegion(btn.dataset.quickRegion));
  });
}

/* ==========================================================================
   Republic of Karakalpakstan Section
   ========================================================================== */

function renderKarakalpakstanSection() {
  const kk = getRegionById('karakalpakstan');
  if (!kk) return;

  const unavailable = uiText('dataUnavailable');
  const proseEl = document.getElementById('kkProse');
  const capEl = document.getElementById('kkCapitalVal');
  const popEl = document.getElementById('kkPopVal');
  const areaEl = document.getElementById('kkAreaVal');
  const distCountEl = document.getElementById('kkDistrictCountVal');
  const cultureEl = document.getElementById('kkCultureText');
  const galleryEl = document.getElementById('kkGalleryGrid');
  const distGridEl = document.getElementById('kkDistrictsGrid');

  if (proseEl) proseEl.textContent = (tVal(kk.facts, state.lang) || []).join(' ');
  if (capEl) capEl.textContent = tVal(kk.capital, state.lang);
  if (popEl) popEl.textContent = formatPopulationWithYear(kk.population, kk.populationYear, state.lang, unavailable);
  if (areaEl) areaEl.textContent = formatAreaKm2(kk.areaKm2, state.lang, unavailable);
  if (distCountEl) distCountEl.textContent = String(kk.districts.length);
  if (cultureEl) cultureEl.textContent = tVal(kk.culture, state.lang);

  if (galleryEl) {
    galleryEl.innerHTML = kk.photos
      .map(
        (p) => `
      <figure class="kk-photo-tile" style="margin:0;">
        ${renderResilientImage(p.url, tVal(p.caption, state.lang), 'Karakalpakstan')}
        <figcaption class="kk-photo-meta">
          <div>${escapeHtml(tVal(p.caption, state.lang))}</div>
          <a href="${escapeHtml(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.credit)}</a>
        </figcaption>
      </figure>
    `
      )
      .join('');
  }

  if (distGridEl) {
    const nukusCity = state.data.cities.find((c) => c.id === 'nukus-city');
    const nukusCard = nukusCity
      ? `
        <button type="button" class="panel-subitem-btn" id="kkNukusCardBtn">
          <div>
            <div class="panel-subitem-title">${escapeHtml(tVal(nukusCity.name, state.lang))}</div>
            <div class="panel-subitem-meta">${escapeHtml(formatPopulationWithYear(nukusCity.population, nukusCity.populationYear, state.lang, unavailable))}</div>
          </div>
          <span class="btn-link">→</span>
        </button>
      `
      : '';

    const distCards = kk.districts
      .map(
        (d) => `
        <button type="button" class="panel-subitem-btn" data-kk-dist="${d.id}">
          <div>
            <div class="panel-subitem-title">${escapeHtml(tVal(d.name, state.lang))}</div>
            <div class="panel-subitem-meta">${escapeHtml(tVal(d.center, state.lang))}</div>
          </div>
          <span class="btn-link">→</span>
        </button>
      `
      )
      .join('');

    distGridEl.innerHTML = nukusCard + distCards;

    document.getElementById('kkNukusCardBtn')?.addEventListener('click', () => openCityModal('nukus-city'));
    distGridEl.querySelectorAll('[data-kk-dist]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectDistrict('karakalpakstan', btn.dataset.kkDist, true);
        document.getElementById('map')?.scrollIntoView({ behavior: 'smooth' });
      });
    });
  }
}

/* ==========================================================================
   Tourist Attractions, Regions Directory, Cities Explorer & Chart.js
   ========================================================================== */

function renderAttractionsGrid() {
  const grid = document.getElementById('attractionsGrid');
  if (!grid || !state.data) return;

  const list = filterAttractions(state.data.attractions, 'all', state.attractionCategory);
  grid.innerHTML = list
    .map((a) => {
      const photo = a.photos[0];
      return `
      <article class="editorial-card">
        <div class="card-media">
          ${renderResilientImage(photo.url, tVal(a.name, state.lang), tVal(a.name, state.lang))}
        </div>
        <div class="card-body">
          <div class="card-meta-line">${escapeHtml(tVal(a.city, state.lang))} · ${escapeHtml(tVal(a.regionName, state.lang))}</div>
          <h3 class="card-title">${escapeHtml(tVal(a.name, state.lang))}</h3>
          <p class="card-desc">${escapeHtml(tVal(a.description, state.lang))}</p>
          <div class="card-actions">
            <button type="button" class="btn-link" data-attr-modal="${a.id}">${escapeHtml(uiText('attrReadMore'))} →</button>
            <button type="button" class="btn-link" data-attr-map="${a.id}">${escapeHtml(uiText('attrShowOnMap'))}</button>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  grid.querySelectorAll('[data-attr-modal]').forEach((btn) => {
    btn.addEventListener('click', () => openAttractionModal(btn.dataset.attrModal));
  });
  grid.querySelectorAll('[data-attr-map]').forEach((btn) => {
    btn.addEventListener('click', () => flyToAttraction(btn.dataset.attrMap));
  });
}

function renderRegionsGrid() {
  const grid = document.getElementById('regionsGrid');
  if (!grid || !state.data) return;

  const unavailable = uiText('dataUnavailable');
  grid.innerHTML = state.data.regions
    .map((r) => {
      const photo = r.photos[0];
      return `
      <article class="editorial-card">
        <div class="card-media">
          ${renderResilientImage(photo.url, tVal(r.name, state.lang), tVal(r.name, state.lang))}
        </div>
        <div class="card-body">
          <div class="card-meta-line">${escapeHtml(tVal(r.capital, state.lang))} · ${r.districts.length} ${escapeHtml(uiText('panelDistrictsCount').toLowerCase())}</div>
          <h3 class="card-title">${escapeHtml(tVal(r.name, state.lang))}</h3>
          <div class="card-stat-row tabular-nums">
            <span>${escapeHtml(uiText('panelPopulation'))}: <strong>${escapeHtml(formatPopulationWithYear(r.population, r.populationYear, state.lang, unavailable))}</strong></span>
            <span>${escapeHtml(uiText('panelArea'))}: <strong>${escapeHtml(formatAreaKm2(r.areaKm2, state.lang, unavailable))}</strong></span>
          </div>
          <div class="card-actions">
            <button type="button" class="btn-link" data-region-card="${r.id}">${escapeHtml(uiText('attrShowOnMap'))} →</button>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  grid.querySelectorAll('[data-region-card]').forEach((btn) => {
    btn.addEventListener('click', () => selectRegion(btn.dataset.regionCard, true));
  });
}

function renderCitiesGrid() {
  const grid = document.getElementById('citiesGrid');
  if (!grid || !state.data) return;

  const unavailable = uiText('dataUnavailable');
  const filtered =
    state.cityRegionFilter === 'all'
      ? state.data.cities
      : state.data.cities.filter((c) => c.regionId === state.cityRegionFilter);

  grid.innerHTML = filtered
    .map((c) => {
      const photo = c.photos[0];
      return `
      <article class="editorial-card">
        <div class="card-media">
          ${renderResilientImage(photo.url, tVal(c.name, state.lang), tVal(c.name, state.lang))}
        </div>
        <div class="card-body">
          <div class="card-meta-line">${escapeHtml(tVal(c.regionName, state.lang))}</div>
          <h3 class="card-title">${escapeHtml(tVal(c.name, state.lang))}</h3>
          <p class="card-desc">${escapeHtml(tVal(c.description, state.lang))}</p>
          <div class="card-stat-row tabular-nums">
            <span>${escapeHtml(formatPopulationWithYear(c.population, c.populationYear, state.lang, unavailable))}</span>
            <span>·</span>
            <span>${escapeHtml(formatAreaKm2(c.areaKm2, state.lang, unavailable))}</span>
          </div>
          <div class="card-actions">
            <button type="button" class="btn-link" data-city-modal="${c.id}">${escapeHtml(uiText('attrReadMore'))} →</button>
            <button type="button" class="btn-link" data-city-map="${c.id}">${escapeHtml(uiText('attrShowOnMap'))}</button>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  grid.querySelectorAll('[data-city-modal]').forEach((btn) => {
    btn.addEventListener('click', () => openCityModal(btn.dataset.cityModal));
  });
  grid.querySelectorAll('[data-city-map]').forEach((btn) => {
    btn.addEventListener('click', () => flyToCity(btn.dataset.cityMap));
  });
}

function renderStatsChart() {
  const canvas = document.getElementById('uzbekistanStatsChart');
  if (!canvas || typeof window.Chart === 'undefined' || !state.data) return;

  const sorted = [...state.data.regions].sort((a, b) =>
    state.chartMode === 'population' ? b.population - a.population : b.areaKm2 - a.areaKm2
  );

  const labels = sorted.map((r) => tVal(r.name, state.lang));
  const values = sorted.map((r) =>
    state.chartMode === 'population' ? Math.round(r.population / 1000) : r.areaKm2
  );
  const colors = sorted.map((r) => r.color);

  if (statsChart) {
    statsChart.destroy();
  }

  statsChart = new window.Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: state.chartMode === 'population' ? uiText('statsModePop') : uiText('statsModeArea'),
          data: values,
          backgroundColor: colors,
          borderRadius: 5
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const val = formatStatNumber(ctx.parsed.y, state.lang);
              return state.chartMode === 'population' ? `${val}k` : `${val} km²`;
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            font: { family: "'IBM Plex Mono', monospace", size: 11 }
          }
        },
        x: {
          ticks: {
            font: { family: "'Plus Jakarta Sans', sans-serif", size: 11 },
            maxRotation: 35,
            minRotation: 20
          }
        }
      }
    }
  });
}

/* ==========================================================================
   City & Attraction Detail Modal (<dialog>)
   ========================================================================== */

function openCityModal(cityId) {
  const city = state.data?.cities.find((c) => c.id === cityId);
  const dialog = document.getElementById('detailModal');
  const kickerEl = document.getElementById('modalKicker');
  const bodyEl = document.getElementById('modalBody');
  if (!city || !dialog || !bodyEl || !kickerEl) return;

  const unavailable = uiText('dataUnavailable');
  kickerEl.textContent = tVal(city.regionName, state.lang);

  const photos = city.photos || [];
  const first = photos[0];

  bodyEl.innerHTML = `
    <h2 class="modal-title" id="modalTitle">${escapeHtml(tVal(city.name, state.lang))}</h2>
    <p class="panel-lead">${escapeHtml(tVal(city.description, state.lang))}</p>

    <div class="modal-gallery-main" id="modalMainMedia">
      ${renderResilientImage(first.url, tVal(first.caption, state.lang), tVal(city.name, state.lang))}
      <div class="modal-gallery-caption">
        <span id="modalCaptionText">${escapeHtml(tVal(first.caption, state.lang))}</span>
        <a id="modalCreditLink" href="${escapeHtml(first.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(first.credit)}</a>
      </div>
    </div>

    ${
      photos.length > 1
        ? `<div class="modal-thumbs">${photos
            .map(
              (p, idx) => `
          <button type="button" class="modal-thumb-btn ${idx === 0 ? 'is-active' : ''}" data-thumb-idx="${idx}" aria-label="View photo ${idx + 1}">
            ${renderResilientImage(p.url, tVal(p.caption, state.lang), '')}
          </button>
        `
            )
            .join('')}</div>`
        : ''
    }

    <div class="modal-stats-row">
      <div class="panel-stat-box">
        <span class="panel-stat-label">${escapeHtml(uiText('panelPopulation'))}</span>
        <strong class="panel-stat-val tabular-nums">${escapeHtml(formatPopulationWithYear(city.population, city.populationYear, state.lang, unavailable))}</strong>
      </div>
      <div class="panel-stat-box">
        <span class="panel-stat-label">${escapeHtml(uiText('panelArea'))}</span>
        <strong class="panel-stat-val tabular-nums">${escapeHtml(formatAreaKm2(city.areaKm2, state.lang, unavailable))}</strong>
      </div>
      <div class="panel-stat-box">
        <span class="panel-stat-label">${escapeHtml(uiText('panelSource'))}</span>
        <strong class="panel-stat-val" style="font-size:0.78rem;">${escapeHtml(city.statSource)}</strong>
      </div>
    </div>

    <div class="modal-sections-grid">
      <div class="panel-block">
        <h4>${escapeHtml(uiText('cityAttractions'))}</h4>
        <ul class="panel-list">${(tVal(city.attractions, state.lang) || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
      </div>
      <div class="panel-block">
        <h4>${escapeHtml(uiText('cityHistorical'))}</h4>
        <ul class="panel-list">${(tVal(city.historical, state.lang) || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
      </div>
      <div class="panel-block">
        <h4>${escapeHtml(uiText('cityMuseums'))}</h4>
        <ul class="panel-list">${(tVal(city.museums, state.lang) || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
      </div>
      <div class="panel-block">
        <h4>${escapeHtml(uiText('cityHotels'))}</h4>
        <ul class="panel-list">${(tVal(city.hotels, state.lang) || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
      </div>
    </div>

    <div class="panel-block">
      <h4>${escapeHtml(uiText('cityTraditions'))}</h4>
      <p>${escapeHtml(tVal(city.traditions, state.lang))}</p>
    </div>

    <div class="panel-block">
      <h4>${escapeHtml(uiText('panelFacts'))}</h4>
      <ul class="panel-list">${(tVal(city.facts, state.lang) || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
    </div>

    <div>
      <button type="button" class="btn-primary" id="modalFlyCityBtn">${escapeHtml(uiText('attrShowOnMap'))}</button>
    </div>
  `;

  attachModalGalleryHandlers(photos);
  document.getElementById('modalFlyCityBtn')?.addEventListener('click', () => {
    dialog.close();
    flyToCity(city.id);
  });

  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
}

function openAttractionModal(attrId) {
  const attr = state.data?.attractions.find((a) => a.id === attrId);
  const dialog = document.getElementById('detailModal');
  const kickerEl = document.getElementById('modalKicker');
  const bodyEl = document.getElementById('modalBody');
  if (!attr || !dialog || !bodyEl || !kickerEl) return;

  kickerEl.textContent = `${tVal(attr.city, state.lang)} · ${tVal(attr.regionName, state.lang)}`;
  const photos = attr.photos || [];
  const first = photos[0];

  bodyEl.innerHTML = `
    <h2 class="modal-title" id="modalTitle">${escapeHtml(tVal(attr.name, state.lang))}</h2>
    <p class="panel-lead">${escapeHtml(tVal(attr.description, state.lang))}</p>

    <div class="modal-gallery-main" id="modalMainMedia">
      ${renderResilientImage(first.url, tVal(first.caption, state.lang), tVal(attr.name, state.lang))}
      <div class="modal-gallery-caption">
        <span id="modalCaptionText">${escapeHtml(tVal(first.caption, state.lang))}</span>
        <a id="modalCreditLink" href="${escapeHtml(first.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(first.credit)}</a>
      </div>
    </div>

    ${
      photos.length > 1
        ? `<div class="modal-thumbs">${photos
            .map(
              (p, idx) => `
          <button type="button" class="modal-thumb-btn ${idx === 0 ? 'is-active' : ''}" data-thumb-idx="${idx}" aria-label="View photo ${idx + 1}">
            ${renderResilientImage(p.url, tVal(p.caption, state.lang), '')}
          </button>
        `
            )
            .join('')}</div>`
        : ''
    }

    <div class="panel-block">
      <h4>${escapeHtml(uiText('attrHistory'))}</h4>
      <p>${escapeHtml(tVal(attr.history, state.lang))}</p>
    </div>

    <div class="panel-block">
      <h4>${escapeHtml(uiText('attrFacts'))}</h4>
      <ul class="panel-list">${(tVal(attr.facts, state.lang) || []).map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
    </div>

    <div>
      <button type="button" class="btn-primary" id="modalFlyAttrBtn">${escapeHtml(uiText('attrShowOnMap'))}</button>
    </div>
  `;

  attachModalGalleryHandlers(photos);
  document.getElementById('modalFlyAttrBtn')?.addEventListener('click', () => {
    dialog.close();
    flyToAttraction(attr.id);
  });

  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
}

function attachModalGalleryHandlers(photos) {
  const mainMedia = document.getElementById('modalMainMedia');
  const thumbs = document.querySelectorAll('.modal-thumb-btn');
  if (!mainMedia || !thumbs.length) return;

  thumbs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.thumbIdx);
      const photo = photos[idx];
      if (!photo) return;
      thumbs.forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      const img = mainMedia.querySelector('img');
      const cap = document.getElementById('modalCaptionText');
      const link = document.getElementById('modalCreditLink');
      if (img) {
        img.style.display = 'block';
        img.src = photo.url;
        img.alt = tVal(photo.caption, state.lang);
      }
      if (cap) cap.textContent = tVal(photo.caption, state.lang);
      if (link) {
        link.href = photo.sourceUrl;
        link.textContent = photo.credit;
      }
    });
  });
}

function flyToCity(cityId) {
  const city = state.data?.cities.find((c) => c.id === cityId);
  if (!city) return;
  selectRegion(city.regionId, true);
  if (map) {
    map.flyTo(city.coords, 11, { duration: 0.75 });
  }
}

function flyToAttraction(attrId) {
  const attr = state.data?.attractions.find((a) => a.id === attrId);
  if (!attr) return;
  selectRegion(attr.regionId, true);
  if (map) {
    map.flyTo(attr.coords, 12, { duration: 0.75 });
  }
}

/* ==========================================================================
   Search, Filter, Form Validation & UI Listeners
   ========================================================================== */

function setupStaticEvents() {
  // Language switcher
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyLanguage(btn.dataset.lang));
  });

  // Mobile menu toggle
  const menuBtn = document.getElementById('mobileMenuBtn');
  const drawer = document.getElementById('mobileDrawer');
  if (menuBtn && drawer) {
    menuBtn.addEventListener('click', () => {
      const open = drawer.hidden;
      drawer.hidden = !open;
      menuBtn.setAttribute('aria-expanded', String(open));
    });
    drawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        drawer.hidden = true;
        menuBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Map Controls
  document.getElementById('toggleRegionsLayer')?.addEventListener('click', () => {
    state.showRegionsLayer = !state.showRegionsLayer;
    updateLayerToggleButtons();
    if (regionsGeoLayer && map) {
      state.showRegionsLayer ? regionsGeoLayer.addTo(map) : map.removeLayer(regionsGeoLayer);
    }
  });

  document.getElementById('toggleDistrictsLayer')?.addEventListener('click', () => {
    state.showDistrictsLayer = !state.showDistrictsLayer;
    updateLayerToggleButtons();
    if (districtsGeoLayer && map) {
      state.showDistrictsLayer ? districtsGeoLayer.addTo(map) : map.removeLayer(districtsGeoLayer);
    }
  });

  document.getElementById('toggleMarkersLayer')?.addEventListener('click', () => {
    state.showMarkersLayer = !state.showMarkersLayer;
    updateLayerToggleButtons();
    if (markersLayer && map) {
      state.showMarkersLayer ? markersLayer.addTo(map) : map.removeLayer(markersLayer);
    }
  });

  document.getElementById('toggleLabelsLayer')?.addEventListener('click', () => {
    state.showLabels = !state.showLabels;
    updateLayerToggleButtons();
    buildLabelsLayer();
  });

  document.getElementById('mapZoomInBtn')?.addEventListener('click', () => map?.zoomIn());
  document.getElementById('mapZoomOutBtn')?.addEventListener('click', () => map?.zoomOut());
  document.getElementById('mapResetBtn')?.addEventListener('click', resetMapView);

  // Karakalpakstan explore button
  document.getElementById('kkExploreMapBtn')?.addEventListener('click', () => {
    selectRegion('karakalpakstan', true);
  });

  // Search & Filters
  const searchInput = document.getElementById('globalSearchInput');
  const clearBtn = document.getElementById('clearSearchBtn');
  const regionSelect = document.getElementById('regionFilterSelect');
  const typeSelect = document.getElementById('typeFilterSelect');
  const dropdown = document.getElementById('searchResultsDropdown');

  const updateSearchDropdown = () => {
    if (!state.data || !searchInput || !dropdown) return;
    const q = searchInput.value.trim();
    if (clearBtn) clearBtn.hidden = q.length === 0;

    if (q.length === 0 && regionSelect?.value === 'all' && typeSelect?.value === 'all') {
      dropdown.hidden = true;
      return;
    }

    const results = searchLocations(state.data, q, {
      regionId: regionSelect?.value || 'all',
      type: typeSelect?.value || 'all'
    }).slice(0, 18);

    if (!results.length) {
      dropdown.innerHTML = `<div class="search-empty">${escapeHtml(uiText('searchNoResults'))}</div>`;
      dropdown.hidden = false;
      return;
    }

    const typeLabels = {
      region: uiText('filterTypeRegion'),
      city: uiText('filterTypeCity'),
      district: uiText('filterTypeDistrict'),
      attraction: uiText('filterTypeAttraction')
    };

    dropdown.innerHTML = results
      .map(
        (res, idx) => `
      <button type="button" class="search-result-item" role="option" data-search-idx="${idx}">
        <div>
          <div class="search-result-title">${escapeHtml(tVal(res.name, state.lang))}</div>
          <div class="search-result-sub">${escapeHtml(tVal(res.subtitle, state.lang))}</div>
        </div>
        <span class="search-result-kind">${escapeHtml(typeLabels[res.type] || res.type)}</span>
      </button>
    `
      )
      .join('');

    dropdown.hidden = false;
    dropdown.querySelectorAll('[data-search-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = results[Number(btn.dataset.searchIdx)];
        if (!picked) return;
        dropdown.hidden = true;
        if (picked.type === 'region') {
          selectRegion(picked.id, true);
        } else if (picked.type === 'district') {
          selectDistrict(picked.regionId, picked.id, true);
          document.getElementById('map')?.scrollIntoView({ behavior: 'smooth' });
        } else if (picked.type === 'city') {
          flyToCity(picked.id);
          openCityModal(picked.id);
        } else if (picked.type === 'attraction') {
          flyToAttraction(picked.id);
          openAttractionModal(picked.id);
        }
      });
    });
  };

  searchInput?.addEventListener('input', updateSearchDropdown);
  searchInput?.addEventListener('focus', updateSearchDropdown);
  regionSelect?.addEventListener('change', () => {
    if (regionSelect.value !== 'all' && !searchInput?.value.trim()) {
      selectRegion(regionSelect.value);
    }
    updateSearchDropdown();
  });
  typeSelect?.addEventListener('change', updateSearchDropdown);
  clearBtn?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    if (clearBtn) clearBtn.hidden = true;
    if (dropdown) dropdown.hidden = true;
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-toolbar') && dropdown) {
      dropdown.hidden = true;
    }
  });

  // Attraction Category Tabs
  document.querySelectorAll('#attractionCategoryTabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#attractionCategoryTabs .tab-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.attractionCategory = btn.dataset.cat;
      renderAttractionsGrid();
    });
  });

  // City region filter
  document.getElementById('cityRegionFilter')?.addEventListener('change', (e) => {
    state.cityRegionFilter = e.target.value;
    renderCitiesGrid();
  });

  // Chart mode buttons
  document.getElementById('chartModePopBtn')?.addEventListener('click', () => {
    state.chartMode = 'population';
    document.getElementById('chartModePopBtn')?.classList.add('is-active');
    document.getElementById('chartModeAreaBtn')?.classList.remove('is-active');
    renderStatsChart();
  });

  document.getElementById('chartModeAreaBtn')?.addEventListener('click', () => {
    state.chartMode = 'area';
    document.getElementById('chartModeAreaBtn')?.classList.add('is-active');
    document.getElementById('chartModePopBtn')?.classList.remove('is-active');
    renderStatsChart();
  });

  // Modal Close
  const dialog = document.getElementById('detailModal');
  document.getElementById('modalCloseBtn')?.addEventListener('click', () => dialog?.close());
  dialog?.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  // Contact Form
  const contactForm = document.getElementById('contactForm');
  contactForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('contactNameInput');
    const emailInput = document.getElementById('contactEmailInput');
    const msgInput = document.getElementById('contactMessageInput');
    const nameErr = document.getElementById('contactNameError');
    const emailErr = document.getElementById('contactEmailError');
    const msgErr = document.getElementById('contactMessageError');
    const successEl = document.getElementById('contactSuccessMsg');

    const check = validateContactForm({
      name: nameInput?.value,
      email: emailInput?.value,
      message: msgInput?.value
    });

    if (nameErr) nameErr.textContent = check.errors.name ? uiText('contactErrName') : '';
    if (emailErr) emailErr.textContent = check.errors.email ? uiText('contactErrEmail') : '';
    if (msgErr) msgErr.textContent = check.errors.message ? uiText('contactErrMsg') : '';

    if (!check.valid) {
      if (successEl) successEl.hidden = true;
      return;
    }

    contactForm.reset();
    if (successEl) successEl.hidden = false;
  });
}

function setupScrollObserver() {
  const targets = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) {
    targets.forEach((el) => el.classList.add('is-visible'));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.08, rootMargin: '0px 0px -30px 0px' }
  );

  targets.forEach((el) => observer.observe(el));
}

document.addEventListener('DOMContentLoaded', init);
