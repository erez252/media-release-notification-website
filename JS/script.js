/* ─────────────────────────────────────────────────────────────
   Watchlist Manager
   Vanilla JS — no frameworks
───────────────────────────────────────────────────────────── */

const API          = 'https://media-release-notification.vercel.app/api';
const POSTER_BASE  = 'https://image.tmdb.org/t/p/w342';
const IGDB_BASE    = 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/';

// Global session state — password is kept only in memory
let currentPassword = '';
let watchlistData   = [];  // raw data from the last /get-data call

// ─────────────────────────────────────────────────────────────
// DOM refs
// ─────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const overlay         = $('password-overlay');
const app             = $('app');
const passwordInput   = $('access-password');
const submitBtn       = $('submit-password');
const authError       = $('auth-error');

const searchInput     = $('search-input');
const searchBtn       = $('search-btn');
const searchSection   = $('search-results-section');
const closeSearchBtn  = $('close-search-btn');
const searchClearBtn  = $('search-clear-btn');
const searchError     = $('search-error');
const moviesWrap      = $('movies-results-wrap');
const tvWrap          = $('tv-results-wrap');
const gamesWrap       = $('games-results-wrap');
const moviesResults   = $('movies-results');
const tvResults       = $('tv-results');
const gamesResults    = $('games-results');
const noSearchResults = $('no-search-results');

const watchlistGrid   = $('watchlist-grid');
const watchlistCount  = $('watchlist-count');
const watchlistError  = $('watchlist-error');
const watchlistLoading= $('watchlist-loading');
const watchlistEmpty  = $('watchlist-empty');
const filterEmpty     = $('filter-empty');

const logoutBtn       = $('logout-btn');
const refreshBtn      = $('refresh-btn');
const genreFilter     = $('genre-filter');
const sortSelect      = $('sort-select');

// Detail overlay
const detailOverlay   = $('detail-overlay');
const detailPanel     = $('detail-panel');
const detailLoading   = $('detail-loading');
const detailError     = $('detail-error');
const detailContent   = $('detail-content');
const detailCloseBtn  = $('detail-close-btn');

// Episode detail overlay
const episodeOverlay  = $('episode-overlay');
const episodePanel    = $('episode-panel');
const episodeContent  = $('episode-content');
const episodeCloseBtn = $('episode-close-btn');

// Back to top
const backToTopBtn    = $('back-to-top');

// Watchlist bulk select
const selectBtn       = $('watchlist-select-btn');
const clearPinsBtn    = $('clear-pins-btn');
const bulkBar         = $('bulk-bar');
const bulkCount       = $('bulk-count');
const bulkNotifOn     = $('bulk-notif-on');
const bulkNotifOff    = $('bulk-notif-off');
const bulkRemoveBtn   = $('bulk-remove');
const bulkCancelBtn   = $('bulk-cancel');
const bulkStatus      = $('bulk-status');
const bulkStatusText  = $('bulk-status-text');

// Calendar day drawer
const calDayDrawer         = $('cal-day-drawer');
const calDayDrawerBackdrop = $('cal-day-drawer-backdrop');
const calDayDrawerClose    = $('cal-day-drawer-close');
const calDayDrawerTitle    = $('cal-day-drawer-title');
const calDayDrawerSub      = $('cal-day-drawer-sub');
const calDayDrawerList     = $('cal-day-drawer-list');

// Global media-type filter (multi-select). Empty set = every type.
const activeTypes = new Set(); // subset of { 'movie', 'tv', 'game' }
let lastSearchResults = null; // { movies: [], tvShows: [], games: [] } — cached from last API call

// Watchlist bulk-select state
let selectMode = false;          // multi-select mode on the watchlist
const selectedKeys = new Set();  // `${mediaType}:${id}` for every selected card
const BULK_STEP_DELAY = 500;     // ms between requests — the backend has no bulk endpoint

/** Does a media_type pass the current type filter? */
function matchesActiveTypes(mediaType) {
  return activeTypes.size === 0 || activeTypes.has(mediaType);
}

/** Current free-text query from the single search/filter input. */
function currentQuery() {
  return searchInput.value.trim().toLowerCase();
}

/** Sync the type-pill UI with activeTypes ("All" is active when nothing is picked). */
function syncTypePills() {
  document.querySelectorAll('.search-type-pills .pill').forEach(btn => {
    const t  = btn.dataset.type;
    const on = t === 'all' ? activeTypes.size === 0 : activeTypes.has(t);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

/** Re-render the list views (watchlist, calendar, recommendations) with the current filters. */
function refreshListViews() {
  applyFiltersAndSort();
  if (calendarLoaded) renderCalendar();
  if (recsLoaded) renderRecommendations();
  if (discoverReady) renderDiscover();
}

/** Apply the type filter to every rendered view. */
function applyTypeFilterEverywhere() {
  syncTypePills();
  if (lastSearchResults) {
    renderSearchResults(lastSearchResults.movies, lastSearchResults.tvShows, lastSearchResults.games);
  }
  refreshListViews();
  onDiscoverTypesChanged();
}

document.querySelectorAll('.search-type-pills .pill').forEach(btn => {
  btn.addEventListener('click', () => {
    const t = btn.dataset.type;
    if (t === 'all') {
      activeTypes.clear();
    } else if (activeTypes.has(t)) {
      activeTypes.delete(t);
    } else {
      activeTypes.add(t);
    }
    applyTypeFilterEverywhere();
    refreshHistoryIfActive();
  });
});

// ─────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────
function formatAirs(airs) {
  if (!airs?.day || !airs?.time || !airs?.timezone) return null;

  try {
    const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const targetDay = days.indexOf(airs.day);

    if (targetDay === -1 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(airs.time)) return null;

    // Get the current date in the original timezone
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: airs.timezone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'long'
    }).formatToParts(now);

    const getPart = type => parts.find(p => p.type === type)?.value;

    const year = Number(getPart('year'));
    const month = Number(getPart('month'));
    const day = Number(getPart('day'));
    const currentDay = days.indexOf(getPart('weekday'));

    // Find the next occurrence of the airing day
    let daysUntil = (targetDay - currentDay + 7) % 7;

    const [hours, minutes] = airs.time.split(':').map(Number);

    // Find the actual airing date in the source timezone
    const sourceDate = new Date(Date.UTC(year, month - 1, day + daysUntil, hours, minutes));

    // Adjust for the source timezone
    const getOffset = date => {
      const formatted = new Intl.DateTimeFormat('en-US', {
        timeZone: airs.timezone,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        hourCycle: 'h23'
      }).formatToParts(date);

      const values = Object.fromEntries(formatted.map(p => [p.type, p.value]));

      return Date.UTC(
        Number(values.year), Number(values.month) - 1, Number(values.day),
        Number(values.hour), Number(values.minute)
      ) - date.getTime();
    };

    let timestamp = sourceDate.getTime() - getOffset(sourceDate);
    timestamp -= getOffset(new Date(timestamp)) - getOffset(sourceDate);

    const converted = new Date(timestamp);

    return new Intl.DateTimeFormat('en-US', {
      timeZone: userTimezone,
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).format(converted).replace(',', ' at');

  } catch {
    return null;
  }
}
/** Show/hide the built-in loading spinner inside a button */
function setBtnLoading(btn, loading) {
  const text    = btn.querySelector('.btn-text');
  const spinner = btn.querySelector('.btn-spinner');
  btn.disabled  = loading;
  if (text)    text.classList.toggle('hidden', loading);
  if (spinner) spinner.classList.toggle('hidden', !loading);
}

/** Toggle a section's visibility */
function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }

/** Safely set an error message and make it visible */
function showError(el, msg) {
  el.textContent = msg;
  show(el);
}

function clearError(el) {
  el.textContent = '';
  hide(el);
}

/** Create a poster <img> or placeholder. Pass mediaType='game' for IGDB URL. */
function makePoster(posterPath, title, classes, mediaType) {
  if (posterPath) {
    const img = document.createElement('img');
    img.src   = mediaType === 'game'
      ? `${IGDB_BASE}${posterPath}.webp`
      : `${POSTER_BASE}${posterPath}`;
    img.alt   = title;
    img.className = classes.img;
    img.loading = 'lazy';
    img.onerror = () => {
      // replace with placeholder on load error
      const ph = makePosterPlaceholder(classes.placeholder);
      img.replaceWith(ph);
    };
    return img;
  }
  return makePosterPlaceholder(classes.placeholder);
}

function makePosterPlaceholder(className) {
  const div = document.createElement('div');
  div.className = className;
  div.textContent = 'No image';
  return div;
}

/** Map a status string to a CSS class suffix for the status dot */
function statusClass(status) {
  if (!status) return '';
  const s = status.toLowerCase();
  if (s.includes('return') || s.includes('ongoing') || s.includes('airing')) return 'status-active';
  if (s.includes('ended')  || s.includes('canceled') || s.includes('cancelled')) return 'status-ended';
  if (s.includes('released')) return 'status-released';
  return '';
}

/** Generic API call with JSON body */
async function apiPost(endpoint, body) {
  const res = await fetch(`${API}${endpoint}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  });
  // Attempt to parse JSON even for error responses (they carry messages)
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  return { ok: res.ok, status: res.status, data };
}

/** API call that authenticates with a Bearer token instead of a password body */
async function apiAuthPost(endpoint, body) {
  const res = await fetch(`${API}${endpoint}`, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${currentPassword}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  return { ok: res.ok, status: res.status, data };
}

/** API call that authenticates with a Bearer token using the DELETE method */
async function apiAuthDelete(endpoint) {
  const res = await fetch(`${API}${endpoint}`, {
    method:  'DELETE',
    headers: { 'Authorization': `Bearer ${currentPassword}` },
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  return { ok: res.ok, status: res.status, data };
}

// ─────────────────────────────────────────────────────────────
// Auth
// ─────────────────────────────────────────────────────────────

// Password is cached in localStorage so the site auto-logs-in on return visits.
// (Personal project — intentionally persisted, unlike the original Kiro spec.)
const SAVED_PASSWORD_KEY = 'watchlist.savedPassword';

async function handleLogin() {
  clearError(authError);
  const pwd = passwordInput.value.trim();
  if (!pwd) {
    showError(authError, 'Please enter a password.');
    return;
  }

  setBtnLoading(submitBtn, true);

  const { ok, status, data } = await apiPost('/get-data', { password: pwd });

  setBtnLoading(submitBtn, false);

  if (status === 401 || !ok) {
    try { localStorage.removeItem(SAVED_PASSWORD_KEY); } catch (_) { /* storage unavailable */ }
    showError(authError, 'Incorrect password. Please try again.');
    return;
  }

  // Success — store password and boot the app
  currentPassword = pwd;
  watchlistData   = Array.isArray(data) ? data : [];
  try { localStorage.setItem(SAVED_PASSWORD_KEY, pwd); } catch (_) { /* storage unavailable */ }

  hide(overlay);
  show(app);
  populateGenreFilter();
  applyFiltersAndSort();
  syncBackToTop();
  // A shared link like #movie/550 opens straight into that detail
  applyInitialDetailHash();
}

function handleLogout() {
  currentPassword = '';
  watchlistData   = [];
  passwordInput.value = '';
  try { localStorage.removeItem(SAVED_PASSWORD_KEY); } catch (_) { /* storage unavailable */ }
  clearError(authError);
  hide(app);
  show(overlay);
  clearSearchUI();
  watchlistGrid.innerHTML = '';
  // Reset filter/sort controls
  searchInput.value  = '';
  genreFilter.innerHTML = '<option value="all">All Genres</option>';
  sortSelect.value   = 'newest';
  // Reset media-type pills (global filter)
  activeTypes.clear();
  lastSearchResults = null;
  syncTypePills();
  // Reset calendar view
  calendarData   = [];
  calendarLoaded = false;
  calendarView   = defaultCalendarView();
  calMonthCursor = startOfMonth(new Date());
  calGridView.innerHTML = '';
  calListView.innerHTML = '';
  calTbaRow.innerHTML   = '';
  hide(calTbaWrap);
  hide(calendarEmpty);
  hide(calendarLoading);
  clearError(calendarError);
  syncCalViewPills();
  // Reset recommendations view
  recsData   = [];
  recsLoaded = false;
  recSort    = 'score';
  recommendationsGrid.innerHTML = '';
  hide(recommendationsGrid);
  hide(recommendationsEmpty);
  hide(recommendationsLoading);
  clearError(recommendationsError);
  recSortSelect.value = 'score';
  // Reset discover view
  DISC_TYPES.forEach(t => { discPaging[t] = { page: 1, exhausted: false }; });
  discItems     = [];
  discRendered  = 0;
  discCategory  = 'popular';
  discGenre     = 'all';
  discSort      = '';
  discEx        = { reality: true, talk: true, news: true };
  discoverReady = false;
  discoverBusy  = false;
  discoverGrid.innerHTML = '';
  discoverCount.textContent = '0';
  discYearInput.value = '';
  discExReality.checked = true;
  discExTalk.checked    = true;
  discExNews.checked    = true;
  hide(discoverGrid);
  hide(discoverEmpty);
  hide(discoverFooter);
  hide(discoverEnd);
  hide(discoverLoading);
  clearError(discoverError);
  // Reset news view
  newsItems        = [];
  newsRendered     = 0;
  newsOffset       = 0;
  newsHasMore      = false;
  newsQuery        = '';
  newsSource       = '';
  newsReady        = false;
  newsBusy         = false;
  newsSourcesBuilt = false;
  newsFeed.innerHTML = '';
  newsCount.textContent = '0';
  newsSearchIn.value = '';
  newsSourceSel.innerHTML = '<option value="">All Sources</option>';
  hide(newsFeed);
  hide(newsEmpty);
  hide(newsFooter);
  hide(newsEnd);
  hide(newsLoading);
  hide(newsUpdated);
  showNewsStatus('');
  setBtnLoading(newsMakeBtn, false);
  clearError(newsError);
  // Reset history view
  historyItems      = [];
  historyRendered   = 0;
  historyCursor     = null;
  historyHasMore    = false;
  historyTotal      = 0;
  historyQuery      = '';
  historyEventType  = 'all';
  historyMediaType  = 'all';
  historySort       = 'newest';
  historyReady      = false;
  historyBusy       = false;
  historyTypesBuilt = false;
  historyList.innerHTML = '';
  historyCount.textContent = '0';
  historyEventSel.innerHTML = '<option value="all">All Events</option>';
  historySortSel.value  = 'newest';
  historyLoadedKey  = null;
  hide(historyList);
  hide(historyEmpty);
  hide(historyFooter);
  hide(historyEnd);
  hide(historyLoading);
  clearError(historyError);
  // Reset bulk-select mode
  selectMode = false;
  selectedKeys.clear();
  bulkBar.classList.add('hidden');
  hide(bulkStatus);
  document.body.classList.remove('bulk-open');
  selectBtn.classList.remove('btn-ghost--active');
  selectBtn.setAttribute('aria-pressed', 'false');
  selectBtn.querySelector('.btn-text').textContent = 'Select';
  // Reset calendar day drawer + URL
  closeDayDrawer();
  closeDetailOverlay(true);
  closeWatchlistMenu();
  backToTopBtn.classList.add('hidden');
  switchView('watchlist');
}

// Allow Enter key on password field
passwordInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') handleLogin();
});
submitBtn.addEventListener('click', handleLogin);
logoutBtn.addEventListener('click', handleLogout);

// ─────────────────────────────────────────────────────────────
// Watchlist rendering
// ─────────────────────────────────────────────────────────────

function renderWatchlist(data) {
  watchlistGrid.innerHTML = '';
  clearError(watchlistError);
  hide(watchlistEmpty);
  hide(filterEmpty);

  if (!data || data.length === 0) {
    show(watchlistEmpty);
    watchlistCount.textContent = '0';
    return;
  }

  watchlistCount.textContent = data.length;

  data.forEach((item, index) => {
    const card = buildWatchCard(item);
    // Stagger animation
    card.style.animationDelay = `${index * 30}ms`;
    watchlistGrid.appendChild(card);
  });
}

/** Open the detail overlay for a watchlist item, routed by its media type. */
function openDetailForItem(item) {
  if (item.media_type === 'movie')     openDetailOverlay(item.id, 'movie');
  else if (item.media_type === 'game') openDetailOverlay(item.id, 'game');
  else                                 openDetailOverlay(item.id, 'tv', item.tvmaze_id);
}

function buildWatchCard(item) {
  const isMovie = item.media_type === 'movie';
  const genres  = (item.genres || []).slice(0, 3).map(g => g.name);

  const card = document.createElement('div');
  card.className  = 'watch-card';
  if (item.pinned === true) card.classList.add('watch-card--pinned');
  card.dataset.id = item.id;
  card.dataset.type = item.media_type;
  card.setAttribute('role', 'listitem');

  // Poster
  const posterWrap = document.createElement('div');
  posterWrap.className = 'watch-card-poster-wrap';

  const poster = makePoster(item.poster_path, item.title, {
    img:         'watch-card-poster',
    placeholder: 'watch-card-poster-placeholder',
  }, item.media_type);
  posterWrap.appendChild(poster);

  // Type badge
  const badge = document.createElement('span');
  const badgeCls  = item.media_type === 'movie' ? 'type-badge-movie'
                  : item.media_type === 'game'  ? 'type-badge-game'
                  : 'type-badge-tv';
  const badgeText = item.media_type === 'movie' ? 'Movie'
                  : item.media_type === 'game'  ? 'Game'
                  : 'TV';
  badge.className  = `type-badge ${badgeCls}`;
  badge.textContent = badgeText;
  posterWrap.appendChild(badge);

  // Right-side badge: Digital (movies only) / Upcoming
  const rightBadge = (() => {
    if (item.media_type === 'movie') {
      if (item.digital === true) return { label: 'Digital', cls: 'digital-badge' };
      if (item.release_date && new Date(item.release_date) > new Date()) return { label: 'Upcoming', cls: 'upcoming-badge' };
    } else if (item.media_type === 'game') {
      if (item.release_date && new Date(item.release_date) > new Date()) return { label: 'Upcoming', cls: 'upcoming-badge' };
    } else {
      // TV show
      const upcomingStatuses = ['planned', 'in production', 'pilot'];
      if (item.status && upcomingStatuses.includes(item.status.toLowerCase())) return { label: 'Upcoming', cls: 'upcoming-badge' };
    }
    return null;
  })();

  if (rightBadge) {
    const badgeEl = document.createElement('span');
    badgeEl.className = rightBadge.cls;
    badgeEl.textContent = rightBadge.label;
    posterWrap.appendChild(badgeEl);
  }

  card.appendChild(posterWrap);

  // Body
  const body = document.createElement('div');
  body.className = 'watch-card-body';

  const title = document.createElement('div');
  title.className   = 'watch-card-title';
  title.textContent = item.title;
  body.appendChild(title);

  // Year + runtime on one line: "2026 · 2h 25m"
  const dateStr = (item.media_type === 'movie' || item.media_type === 'game')
    ? item.release_date
    : item.first_air_date;
  const yearStr = dateStr ? dateStr.slice(0, 4) : null;
  const hasRuntime = typeof item.runtime === 'number' && item.runtime > 0;
  if (yearStr || hasRuntime) {
    const meta = document.createElement('div');
    meta.className = 'watch-card-meta';
    const parts = [];
    if (yearStr) parts.push(yearStr);
    if (hasRuntime) {
      const h = Math.floor(item.runtime / 60);
      const m = item.runtime % 60;
      parts.push(h > 0 ? `${h}h ${m}m` : `${m}m`);
    }
    meta.textContent = parts.join(' · ');
    body.appendChild(meta);
  }

  if (item.status) {
    const statusWrap = document.createElement('div');
    statusWrap.className = `watch-card-status ${statusClass(item.status)}`;

    const dot = document.createElement('span');
    dot.className = 'watch-card-status-dot';
    dot.setAttribute('aria-hidden', 'true');

    statusWrap.appendChild(dot);
    statusWrap.appendChild(document.createTextNode(item.status));
    body.appendChild(statusWrap);
  }

  if (genres.length) {
    const genreWrap = document.createElement('div');
    genreWrap.className = 'watch-card-genres';
    genres.forEach(g => {
      const tag = document.createElement('span');
      tag.className   = 'genre-tag';
      tag.textContent = g;
      genreWrap.appendChild(tag);
    });
    body.appendChild(genreWrap);
  }

  card.appendChild(body);

  // Footer with notification toggle + trash remove
  const footer = document.createElement('div');
  footer.className = 'watch-card-footer';

  const errorEl = document.createElement('div');
  errorEl.className = 'remove-error-msg hidden';
  footer.appendChild(errorEl);

  const btnRow = document.createElement('div');
  btnRow.className = 'watch-card-btn-row';

  // Pin toggle — pinned titles rank first under the "Dynamic" sort
  const pinBtn = document.createElement('button');
  pinBtn.className = 'btn btn-pin';
  pinBtn.dataset.title = item.title;
  pinBtn.addEventListener('click', () => {
    const next = !pinBtn.classList.contains('btn-pin--on');
    handleTogglePinned(item.id, item.media_type, next, pinBtn, errorEl);
  });
  updatePinBtn(pinBtn, item.pinned === true);
  btnRow.appendChild(pinBtn);

  // Notification toggle button
  const notifBtn = document.createElement('button');
  notifBtn.className = `btn btn-notif ${item.notifications ? 'btn-notif-on' : 'btn-notif-off'}`;
  notifBtn.setAttribute('aria-label', `${item.notifications ? 'Disable' : 'Enable'} notifications for ${item.title}`);
  notifBtn.innerHTML = item.notifications
    ? `<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9z" fill="currentColor"/><path d="M13.73 21a2 2 0 01-3.46 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`
    : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0M3 3l18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  notifBtn.addEventListener('click', () => handleToggleNotification(item.id, item.media_type, notifBtn, errorEl));
  btnRow.appendChild(notifBtn);

  // Trash remove button
  const removeBtn = document.createElement('button');
  removeBtn.className = 'btn btn-trash';
  removeBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><polyline points="3 6 5 6 21 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  removeBtn.setAttribute('aria-label', `Remove ${item.title} from watchlist`);
  let removeConfirmTimer = null;
  removeBtn.addEventListener('click', () => {
    if (removeBtn.dataset.confirming === 'true') {
      // Second click — confirm removal
      clearTimeout(removeConfirmTimer);
      delete removeBtn.dataset.confirming;
      removeBtn.classList.remove('btn-trash--confirming');
      removeBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><polyline points="3 6 5 6 21 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      handleRemove(item.id, item.media_type, card, removeBtn, errorEl);
    } else {
      // First click — enter confirming state
      removeBtn.dataset.confirming = 'true';
      removeBtn.classList.add('btn-trash--confirming');
      removeBtn.textContent = '✕ Sure?';
      // Auto-revert after 3 seconds
      removeConfirmTimer = setTimeout(() => {
        delete removeBtn.dataset.confirming;
        removeBtn.classList.remove('btn-trash--confirming');
        removeBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><polyline points="3 6 5 6 21 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      }, 3000);
    }
  });
  btnRow.appendChild(removeBtn);

  footer.appendChild(btnRow);

  // Footer controls must never bubble up to the card's "open info" click
  footer.addEventListener('click', e => e.stopPropagation());

  card.appendChild(footer);

  // Whole card opens the detail page (replaces the old footer info button)
  card.tabIndex = 0;
  card.addEventListener('click', e => {
    if (selectMode) return;                    // select mode toggles the checkbox instead
    if (e.target.closest('button, a')) return; // let the footer controls act
    openDetailForItem(item);
  });
  card.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target !== card) return;             // ignore keys aimed at inner buttons
    e.preventDefault();
    openDetailForItem(item);
  });

  // Bulk-select affordances (rendered only while select mode is on)
  if (selectMode) {
    card.classList.add('watch-card--selecting');
    if (selectedKeys.has(itemKey(item.id, item.media_type))) {
      card.classList.add('watch-card--selected');
    }

    const check = document.createElement('span');
    check.className   = 'watch-card-check';
    check.textContent = '✓';
    check.setAttribute('aria-hidden', 'true');
    posterWrap.appendChild(check);

    card.addEventListener('click', () => toggleSelection(card, item));
  }

  return card;
}

// ─────────────────────────────────────────────────────────────
// Remove item
// ─────────────────────────────────────────────────────────────

async function handleRemove(movieId, movieType, cardEl, btn, errorEl) {
  clearError(errorEl);
  setBtnLoading(btn, true);

  const { ok, status, data } = await apiPost('/remove', {
    password:  currentPassword,
    movieId:   String(movieId),
    movieType: movieType,
  });

  if (!ok) {
    setBtnLoading(btn, false);
    const msg =
      status === 401 ? 'Session expired. Please re-login.' :
      status === 422 ? (data?.message || 'Item does not exist.') :
      status === 400 ? 'Bad request — missing parameters.' :
      'Something went wrong. Please try again.';
    showError(errorEl, msg);
    return false;
  }

  const commit = () => {
    watchlistData = watchlistData.filter(
      i => !(String(i.id) === String(movieId) && i.media_type === movieType)
    );
    populateGenreFilter();
    applyFiltersAndSort();
  };

  // No card to animate (e.g. removed from the detail overlay)
  if (!cardEl) {
    commit();
    return true;
  }

  // Animate card out then remove from DOM
  cardEl.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
  cardEl.style.opacity    = '0';
  cardEl.style.transform  = 'scale(0.93)';
  setTimeout(commit, 250);
  return true;
}

// ─────────────────────────────────────────────────────────────
// Toggle notifications
// ─────────────────────────────────────────────────────────────

function updateNotifBtn(btn, enabled) {
  btn.className = `btn btn-notif ${enabled ? 'btn-notif-on' : 'btn-notif-off'}`;
  btn.setAttribute('aria-label', enabled ? btn.getAttribute('aria-label').replace('Enable', 'Disable') : btn.getAttribute('aria-label').replace('Disable', 'Enable'));
  btn.innerHTML = enabled
    ? `<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9z" fill="currentColor"/><path d="M13.73 21a2 2 0 01-3.46 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`
    : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0M3 3l18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

async function handleToggleNotification(movieId, movieType, btn, errorEl) {
  clearError(errorEl);

  // Read current state from button class, flip it
  const currentlyOn = btn.classList.contains('btn-notif-on');
  const newState    = !currentlyOn;

  btn.disabled = true;

  const { ok, status, data } = await apiPost('/toggle/notification', {
    password:             currentPassword,
    movieId:              String(movieId),
    movieType:            movieType,
    notifications_enabled: newState,
  });

  btn.disabled = false;

  if (!ok || data?.success === 'false') {
    showError(errorEl, 'Could not update notifications. Please try again.');
    return;
  }

  // Use notification_status from response as source of truth
  const confirmed = data?.notification_status === true;
  updateNotifBtn(btn, confirmed);

  // Update in-memory data
  const item = watchlistData.find(i => String(i.id) === String(movieId) && i.media_type === movieType);
  if (item) item.notifications = confirmed;
}

// ─────────────────────────────────────────────────────────────
// Pin / unpin — feeds the "Dynamic" sort
// ─────────────────────────────────────────────────────────────

const PIN_ICON_PATH = 'M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z';

/** Reflect a pin state on its toggle button (and dim/highlight the card) */
function updatePinBtn(btn, pinned) {
  const title = btn.dataset.title || 'this title';
  btn.classList.toggle('btn-pin--on', pinned);
  btn.setAttribute('aria-label', `${pinned ? 'Unpin' : 'Pin'} ${title}`);
  btn.innerHTML = pinned
    ? `<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="${PIN_ICON_PATH}" fill="currentColor"/></svg>`
    : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${PIN_ICON_PATH}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
  const card = btn.closest('.watch-card');
  if (card) card.classList.toggle('watch-card--pinned', pinned);
}

async function handleTogglePinned(mediaId, mediaType, pinned, btn, errorEl) {
  clearError(errorEl);
  btn.disabled = true;

  const { ok, status, data } = await apiAuthPost(`/toggle/pinned/${pinned ? 'on' : 'off'}`, {
    mediaId:   String(mediaId),
    mediaType: mediaType,
  });

  btn.disabled = false;

  if (!ok || data?.success === false) {
    showError(errorEl, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not update pin. Please try again.');
    return;
  }

  // Trust the server's confirmed state; fall back to what we asked for
  const confirmed = typeof data?.pinned_status === 'boolean' ? data.pinned_status : pinned;

  const item = watchlistData.find(i => String(i.id) === String(mediaId) && i.media_type === mediaType);
  if (item) item.pinned = confirmed;

  updatePinBtn(btn, confirmed);

  // Dynamic sort ranks pinned items first — re-sort so the card snaps into place
  if (sortSelect.value === 'dynamic') applyFiltersAndSort();
}

async function handleClearPins(btn, errorEl) {
  clearError(errorEl);
  setBtnLoading(btn, true);

  const { ok, status, data } = await apiAuthPost('/toggle/pinned/clear');

  setBtnLoading(btn, false);

  if (!ok || data?.success === false) {
    showError(errorEl, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not clear pins. Please try again.');
    return;
  }

  watchlistData.forEach(i => { i.pinned = false; });
  applyFiltersAndSort();
}

// ─────────────────────────────────────────────────────────────
// Client-side filtering, sorting, genre population
// ─────────────────────────────────────────────────────────────

/** Populate the genre dropdown from watchlistData, filtered by the active type selection */
function populateGenreFilter() {
  const current = genreFilter.value;

  // Only collect genres from items that pass the global type filter
  const genres = new Set();
  watchlistData.forEach(item => {
    if (!matchesActiveTypes(item.media_type)) return;
    (item.genres || []).forEach(g => genres.add(g.name));
  });

  // Rebuild options, keep "All Genres" first
  genreFilter.innerHTML = '<option value="all">All Genres</option>';
  [...genres].sort().forEach(name => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    genreFilter.appendChild(opt);
  });

  // Restore previous selection if still valid, otherwise reset to 'all'
  if ([...genreFilter.options].some(o => o.value === current)) {
    genreFilter.value = current;
  } else {
    genreFilter.value = 'all';
  }
}

/** Apply all active filters + sort and re-render */
function applyFiltersAndSort() {
  const q     = currentQuery();
  const genre = genreFilter.value;      // 'all' | genre name string
  const sort  = sortSelect.value;       // 'newest' | 'oldest'

  // Helper: get a comparable release date string for an item ('' if missing)
  const getDate = item =>
    (item.media_type === 'movie' || item.media_type === 'game')
      ? (item.release_date ?? '')
      : (item.first_air_date ?? '');

  // Start from master data, apply sort
  let items = [...watchlistData];
  if (sort === 'newest') {
    items.sort((a, b) => {
      const da = a.added_date ?? '';
      const db = b.added_date ?? '';
      return db.localeCompare(da); // newest added_date first
    });
  } else if (sort === 'oldest') {
    items.sort((a, b) => {
      const da = a.added_date ?? '';
      const db = b.added_date ?? '';
      return da.localeCompare(db); // oldest added_date first
    });
  } else if (sort === 'release-desc') {
    items.sort((a, b) => {
      const da = getDate(a), db = getDate(b);
      if (!da && !db) return 0;
      if (!da) return 1;   // missing dates go to the bottom
      if (!db) return -1;
      return db.localeCompare(da);
    });
  } else if (sort === 'release-asc') {
    items.sort((a, b) => {
      const da = getDate(a), db = getDate(b);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return da.localeCompare(db);
    });
  } else if (sort === 'popularity-desc') {
    items.sort((a, b) => {
      const popA = a.popularity ?? 0;
      const popB = b.popularity ?? 0;
      return popB - popA; // highest popularity first
    });
  } else if (sort === 'popularity-asc') {
    items.sort((a, b) => {
      const popA = a.popularity ?? 0;
      const popB = b.popularity ?? 0;
      return popA - popB; // lowest popularity first
    });
  } else if (sort === 'latest') {
    items.sort((a, b) => {
      const da = a.last_air_date ?? (a.digital ? (a.digital_release || a.release_date || '') : '');
      const db = b.last_air_date ?? (b.digital ? (b.digital_release || b.release_date || '') : '');
    
      if (!da) return 1;
      if (!db) return -1;
      return db.localeCompare(da);
    });
  } else if (sort === 'dynamic') {
    const todayStr = new Date().toISOString().split('T')[0];
    const todayTime = new Date(todayStr).getTime();
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;

    // Helper to find any release/air date falling within ±3 days of today
    const getActiveWindowDate = (item) => {
      const candidates = [
        item.next_air_date,
        item.last_air_date,
        item.digital ? (item.digital_release || item.release_date) : item.release_date
      ].filter(Boolean);

      for (const dStr of candidates) {
        const dTime = new Date(dStr).getTime();
        if (dTime >= todayTime - threeDaysMs && dTime <= todayTime + threeDaysMs) {
          return dStr;
        }
      }
      return null;
    };

    items.sort((a, b) => {
      // Priority 0: pinned items always come first
      const pinA = a.pinned === true;
      const pinB = b.pinned === true;
      if (pinA !== pinB) return pinA ? -1 : 1;

      const dateA = getActiveWindowDate(a);
      const dateB = getActiveWindowDate(b);

      const inWindowA = dateA !== null;
      const inWindowB = dateB !== null;

      // Priority 1: Items releasing/airing within ±3 days come first
      if (inWindowA && !inWindowB) return -1;
      if (!inWindowA && inWindowB) return 1;

      // Sub-sort: If both are in the ±3 day window, order them chronologically
      if (inWindowA && inWindowB) {
        return dateA.localeCompare(dateB);
      }

      // Priority 2: Standard fallback by newest added_date
      const addedA = a.added_date ?? '';
      const addedB = b.added_date ?? '';

      if (!addedA) return 1;
      if (!addedB) return -1;
      return addedB.localeCompare(addedA);
    });
  }

  // Apply filters
  items = items.filter(item => {
    if (!matchesActiveTypes(item.media_type)) return false;
    if (genre !== 'all' && !(item.genres || []).some(g => g.name === genre)) return false;
    if (q && !item.title.toLowerCase().includes(q)) return false;
    return true;
  });

  renderWatchlist(items);
}

// Wire up the remaining filter/sort controls (type is handled by the global pills)
genreFilter.addEventListener('change', applyFiltersAndSort);
sortSelect.addEventListener('change', applyFiltersAndSort);

// ─────────────────────────────────────────────────────────────
// TMDB Search
// ─────────────────────────────────────────────────────────────

async function handleSearch() {
  const query = searchInput.value.trim();
  if (!query) return;

  // Scroll to top so user sees results immediately
  window.scrollTo({ top: 0, behavior: 'smooth' });

  clearSearchUI();
  clearError(searchError);
  show(searchSection);
  setBtnLoading(searchBtn, true);

  const { ok, status, data } = await apiPost('/tmdb/search', {
    password:  currentPassword,
    movieName: query,
  });

  setBtnLoading(searchBtn, false);

  if (!ok) {
    const msg =
      status === 401 ? 'Session expired. Please re-login.' :
      status === 400 ? 'Please enter a valid search term.' :
      status === 502 ? 'Could not reach TMDB. Please try again.' :
      'Something went wrong. Please try again.';
    showError(searchError, msg);
    return;
  }

  const movies  = data?.movie_results ?? [];
  const tvShows = data?.tv_results    ?? [];
  const games   = data?.game_results  ?? [];

  if (!movies.length && !tvShows.length && !games.length) {
    lastSearchResults = null;
    show(noSearchResults);
    return;
  }

  lastSearchResults = { movies, tvShows, games };
  renderSearchResults(movies, tvShows, games);
}

/** Render search results respecting the active media-type pills. Called after fetch and on pill change. */
function renderSearchResults(movies, tvShows, games = []) {
  // Clear previous results but keep the panel visible
  hide(noSearchResults);
  hide(moviesWrap);
  hide(tvWrap);
  hide(gamesWrap);
  moviesResults.innerHTML = '';
  tvResults.innerHTML     = '';
  gamesResults.innerHTML  = '';

  const showMovies = matchesActiveTypes('movie');
  const showTV     = matchesActiveTypes('tv');
  const showGames  = matchesActiveTypes('game');

  if (movies.length && showMovies) {
    movies.forEach(m => moviesResults.appendChild(buildResultCard(m)));
    show(moviesWrap);
  }

  if (tvShows.length && showTV) {
    tvShows.forEach(t => tvResults.appendChild(buildResultCard(t)));
    show(tvWrap);
  }

  if (games.length && showGames) {
    games.forEach(g => gamesResults.appendChild(buildResultCard(g)));
    show(gamesWrap);
  }

  const nothingVisible =
    (!movies.length  || !showMovies) &&
    (!tvShows.length || !showTV)     &&
    (!games.length   || !showGames);
  if (nothingVisible) show(noSearchResults);
}

function clearSearchUI() {
  hide(searchSection);
  hide(noSearchResults);
  hide(moviesWrap);
  hide(tvWrap);
  hide(gamesWrap);
  moviesResults.innerHTML = '';
  tvResults.innerHTML     = '';
  gamesResults.innerHTML  = '';
  clearError(searchError);
}

function buildResultCard(item) {
  const isMovie = item.media_type === 'movie';
  const isGame  = item.media_type === 'game';
  // games and movies use `title`; TV shows use `name`
  const title   = (isMovie || isGame) ? item.title : item.name;
  // games and movies use `release_date`; TV shows use `first_air_date`
  const date    = (isMovie || isGame) ? item.release_date : item.first_air_date;
  const year    = date ? date.slice(0, 4) : '—';
  const rawVote = isGame ? item.vote_average / 10 : item.vote_average;
  const vote    = rawVote ? rawVote.toFixed(1) : null;

  const card = document.createElement('div');
  card.className = 'result-card';

  // Pass mediaType so IGDB URL is used for games
  const poster = makePoster(item.poster_path, title, {
    img:         'result-poster',
    placeholder: 'result-poster-placeholder',
  }, item.media_type);
  card.appendChild(poster);

  const info = document.createElement('div');
  info.className = 'result-info';

  const titleEl = document.createElement('div');
  titleEl.className   = 'result-title';
  titleEl.textContent = title;
  info.appendChild(titleEl);

  const meta = document.createElement('div');
  meta.className = 'result-meta';
  meta.textContent = year;
  if (vote) {
    const voteEl = document.createElement('span');
    voteEl.className   = 'result-vote';
    voteEl.textContent = `★ ${vote}`;
    meta.appendChild(voteEl);
  }
  info.appendChild(meta);

  const footer = document.createElement('div');
  footer.className = 'result-footer';

  // More info button for movies, TV and games
  if (item.media_type === 'movie' || item.media_type === 'tv' || item.media_type === 'game') {
    const infoBtn = document.createElement('button');
    infoBtn.className = 'btn btn-info-icon';
    infoBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/><path d="M12 16v-4M12 8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
    infoBtn.setAttribute('aria-label', `More info about ${title}`);
    infoBtn.addEventListener('click', () => openDetailOverlay(item.id, item.media_type));
    footer.appendChild(infoBtn);
  }

  const addBtn = document.createElement('button');
  addBtn.className = 'btn btn-add';
  addBtn.innerHTML = `<span class="btn-text">+ Add</span><span class="btn-spinner spinner hidden" aria-hidden="true"></span>`;
  addBtn.setAttribute('aria-label', `Add ${title} to watchlist`);

  const feedbackEl = document.createElement('div');

  addBtn.addEventListener('click', () =>
    handleAdd(item.id, item.media_type, addBtn, feedbackEl)
  );

  footer.appendChild(addBtn);
  footer.appendChild(feedbackEl);
  info.appendChild(footer);
  card.appendChild(info);

  return card;
}

// ─────────────────────────────────────────────────────────────
// Add item
// ─────────────────────────────────────────────────────────────

async function handleAdd(mediaId, mediaType, btn, feedbackEl) {
  feedbackEl.textContent = '';
  feedbackEl.className   = '';
  setBtnLoading(btn, true);

  const { ok, status, data } = await apiPost('/add', {
    password:  currentPassword,
    mediaId:   String(mediaId),
    mediaType: mediaType,
  });

  setBtnLoading(btn, false);

  if (!ok) {
    const msg =
      status === 401 ? 'Session expired. Please re-login.' :
      status === 422 ? 'Already in your watchlist.' :
      status === 404 ? 'Title not found on TMDB.' :
      status === 400 ? 'Bad request — missing parameters.' :
      status === 500 ? 'Server error. Please try again.' :
      'Something went wrong. Please try again.';
    feedbackEl.className   = 'add-error-msg';
    feedbackEl.textContent = msg;
    return false;
  }

  // Success: disable button and refresh watchlist
  btn.disabled = true;
  btn.querySelector('.btn-text').textContent = '✓ Added';
  feedbackEl.className   = 'add-success-msg';
  feedbackEl.textContent = 'Added to watchlist!';

  // Flag the card right away (Discover / Recommendations) so the tag matches
  // the new state without waiting for a re-render.
  const recCard = btn.closest('.rec-card');
  if (recCard && !recCard.querySelector('.rec-inlist-badge')) {
    recCard.querySelector('.rec-card-poster-wrap')?.appendChild(makeInListBadge());
  }

  // Refresh the watchlist before returning so watchlistData already holds the
  // new item — callers rely on it to read the real notification state.
  await refreshWatchlist();
  return true;
}

// ─────────────────────────────────────────────────────────────
// Refresh watchlist (after add)
// ─────────────────────────────────────────────────────────────

async function refreshWatchlist() {
  show(watchlistLoading);

  const { ok, data } = await apiPost('/get-data', { password: currentPassword });

  hide(watchlistLoading);

  if (!ok) {
    // Don't block the user, just silently fail the refresh
    showError(watchlistError, 'Could not refresh watchlist. Please reload the page.');
    return false;
  }

  watchlistData = Array.isArray(data) ? data : [];
  populateGenreFilter();
  applyFiltersAndSort();
  return true;
}

// ─────────────────────────────────────────────────────────────
// Movie detail overlay
// ─────────────────────────────────────────────────────────────

const TMDB_LOGO_BASE    = 'https://image.tmdb.org/t/p/w92';
const TMDB_BACKDROP_BASE = 'https://image.tmdb.org/t/p/w1280';
const TMDB_POSTER_DETAIL = 'https://image.tmdb.org/t/p/w342';

// ── URL hash sync — #movie/550 · #tv/1399 · #game/1942 ───────
// Keeps the open detail in the URL so the browser Back button closes it
// and any detail can be linked to / restored on reload.
const DETAIL_HASH_RE = /^#(movie|tv|game)\/(.+)$/;
let openDetail = null; // { id, type } of the overlay currently on screen

function detailHash(id, type) {
  return `#${type}/${encodeURIComponent(String(id))}`;
}

function parseDetailHash() {
  const m = DETAIL_HASH_RE.exec(location.hash || '');
  return m ? { type: m[1], id: decodeURIComponent(m[2]) } : null;
}

function openDetailOverlay(id, type = 'movie', tvmazeId = null, fromHash = false) {
  // Reset state
  detailContent.innerHTML = '';
  hide(detailContent);
  hide(detailError);
  show(detailLoading);
  show(detailOverlay);
  document.body.style.overflow = 'hidden';
  detailPanel.scrollTop = 0;
  hide(backToTopBtn);

  openDetail = { id: String(id), type };
  // Push the hash so Back closes the overlay (skipped when we came *from* the hash)
  if (!fromHash) {
    const h = detailHash(id, type);
    if (location.hash !== h) location.hash = h;
  }

  // The cached watchlist entry usually already carries the Wikidata id —
  // passing it along saves the backend a lookup.
  const cached    = watchlistData.find(i => String(i.id) === String(id) && i.media_type === type);
  const wikiDataId = cached?.wikidata_id || null;

  if (type === 'tv') {
    fetchTVDetail(id, tvmazeId, wikiDataId);
  } else if (type === 'game') {
    fetchGameDetail(id);
  } else {
    fetchMovieDetail(id, wikiDataId);
  }
}

function closeDetailOverlay(fromHash = false) {
  hide(detailOverlay);
  document.body.style.overflow = '';
  // Remove any iframes to stop video playback
  detailContent.querySelectorAll('iframe').forEach(f => f.remove());
  openDetail = null;

  // Drop the hash without adding a history entry (replaceState fires no hashchange)
  if (!fromHash && location.hash) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* ignore */ }
  }

  syncBackToTop();
}

window.addEventListener('hashchange', () => {
  const target = parseDetailHash();
  if (!target) {
    if (openDetail) closeDetailOverlay(true);
    return;
  }
  if (openDetail && openDetail.id === target.id && openDetail.type === target.type) return;
  openDetailOverlay(target.id, target.type, null, true);
});

detailCloseBtn.addEventListener('click', () => closeDetailOverlay());
detailOverlay.addEventListener('click', e => {
  if (e.target === detailOverlay) closeDetailOverlay();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!episodeOverlay.classList.contains('hidden')) { closeEpisodeOverlay(); return; }
  if (!detailOverlay.classList.contains('hidden')) { closeDetailOverlay(); return; }
  if (!calDayDrawer.classList.contains('hidden')) closeDayDrawer();
});

// ─────────────────────────────────────────────────────────────
// Episode detail overlay — full info + external links
// ─────────────────────────────────────────────────────────────

function closeEpisodeOverlay() {
  hide(episodeOverlay);
  // Keep the page locked while the title detail overlay is still open
  if (detailOverlay.classList.contains('hidden')) document.body.style.overflow = '';
}

/** External episode links — Trakt/TVmaze (ep.url), TMDB, IMDb and TVDB. */
function buildEpisodeLinkList(ep, showId, season) {
  const list = [];
  if (ep.url) {
    const host = /trakt\.tv/i.test(ep.url) ? 'Trakt'
               : /tvmaze\.com/i.test(ep.url) ? 'TVmaze'
               : 'Episode';
    list.push({ label: host, url: httpsUrl(ep.url) });
  }
  if (showId && ep.number !== undefined && ep.number !== null) {
    list.push({ label: 'TMDB', url: `https://www.themoviedb.org/tv/${showId}/season/${season}/episode/${ep.number}` });
  }
  if (ep.imdb_id) list.push({ label: 'IMDb', url: `https://www.imdb.com/title/${ep.imdb_id}` });
  if (ep.tvdb_id) list.push({ label: 'TVDB', url: `https://www.thetvdb.com/?tab=episode&id=${ep.tvdb_id}` });
  return list;
}

/** Open a lightweight overlay with the full details for a single episode. */
function openEpisodeOverlay(ep, opts) {
  const { season, showId, fallbackImg, fmtStamp, blurred } = opts || {};

  episodeContent.innerHTML = '';

  // Head — episode code + type badge
  const head = document.createElement('div');
  head.className = 'ep-overlay-head';

  const code = document.createElement('span');
  code.className = 'ep-overlay-code';
  code.textContent = `S${String(ep.season ?? season ?? '?').padStart(2,'0')}E${String(ep.number ?? '?').padStart(2,'0')}`;
  head.appendChild(code);

  if (ep.type) {
    const type = document.createElement('span');
    type.className = 'ep-overlay-type';
    type.textContent = titleCaseWords(ep.type);
    head.appendChild(type);
  }
  episodeContent.appendChild(head);

  const name = document.createElement('h2');
  name.className = 'ep-overlay-name';
  name.textContent = ep.name || 'Episode';
  episodeContent.appendChild(name);

  // Image
  const media = document.createElement('div');
  media.className = 'ep-overlay-media';
  const imgSrc = ep.image?.original || ep.image?.medium || null;
  if (imgSrc) {
    const img = document.createElement('img');
    img.className = 'ep-overlay-img';
    img.src = imgSrc;
    img.alt = ep.name || 'Episode';
    img.loading = 'lazy';
    img.onerror = () => { media.replaceChildren(makeThumbnailPlaceholder(fallbackImg)); };
    media.appendChild(img);
  } else {
    media.appendChild(makeThumbnailPlaceholder(fallbackImg));
  }
  // Inherit the card thumbnail's spoiler state — reveal on tap
  if (blurred) {
    media.classList.add('ep-overlay-media--spoiler');
    media.addEventListener('click', () => media.classList.remove('ep-overlay-media--spoiler'));
  }
  episodeContent.appendChild(media);

  // Facts — air date / air time / runtime / rating
  const facts = [];
  if (ep.airstamp)      facts.push({ label: 'Air date', value: (fmtStamp ? fmtStamp(ep.airstamp) : ep.airstamp) });
  else if (ep.airdate)  facts.push({ label: 'Air date', value: fmtEpisodeDate(ep.airdate) });
  if (ep.airtime)       facts.push({ label: 'Air time', value: ep.airtime });
  if (ep.runtime)       facts.push({ label: 'Runtime',  value: `${ep.runtime} min` });
  if (ep.rating?.average) facts.push({ label: 'Rating', value: `★ ${fmtRating(ep.rating.average)}` });
  if (facts.length) {
    const grid = document.createElement('div');
    grid.className = 'ep-overlay-facts';
    facts.forEach(f => {
      const item = document.createElement('div');
      item.className = 'ep-overlay-fact';

      const label = document.createElement('span');
      label.className = 'ep-overlay-fact-label';
      label.textContent = f.label;

      const value = document.createElement('span');
      value.className = 'ep-overlay-fact-value';
      value.textContent = f.value;

      item.appendChild(label);
      item.appendChild(value);
      grid.appendChild(item);
    });
    episodeContent.appendChild(grid);
  }

  // Summary — shown in full, the episode was opened on purpose
  if (ep.summary) {
    const summary = document.createElement('p');
    summary.className = 'ep-overlay-summary';
    summary.textContent = stripHtml(ep.summary);
    episodeContent.appendChild(summary);
  }

  // External links
  const links = buildEpisodeLinkList(ep, showId, season);
  if (links.length) {
    const row = document.createElement('div');
    row.className = 'ep-overlay-links';
    links.forEach(l => {
      const a = document.createElement('a');
      a.className = 'detail-ext-link';
      a.href = l.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = l.label;
      row.appendChild(a);
    });
    episodeContent.appendChild(row);
  }

  show(episodeOverlay);
  document.body.style.overflow = 'hidden';
  episodePanel.scrollTop = 0;
}

episodeCloseBtn.addEventListener('click', closeEpisodeOverlay);
episodeOverlay.addEventListener('click', e => {
  if (!e.target.closest('.episode-panel')) closeEpisodeOverlay();
});

// ─────────────────────────────────────────────────────────────
// Detail overlay — watchlist actions (Add / Notifications / Remove)
// ─────────────────────────────────────────────────────────────

const TRASH_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><polyline points="3 6 5 6 21 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const NOTIF_SVG = {
  on:  `<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9z" fill="currentColor"/><path d="M13.73 21a2 2 0 01-3.46 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`,
  off: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0M3 3l18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

/** Drop the action row into the detail headline (called by every detail builder). */
function insertDetailActions(id, mediaType) {
  const headline = detailContent.querySelector('.detail-headline');
  if (!headline) return;
  headline.appendChild(buildDetailActions(id, mediaType));
}

function buildDetailActions(id, mediaType) {
  const row = document.createElement('div');
  row.className    = 'detail-actions';
  row.dataset.id   = String(id);
  row.dataset.type = mediaType;
  renderDetailActions(row);
  return row;
}

/**
 * Draw the row to match the item's watchlist state:
 * saved → notifications toggle + remove, not saved → add.
 * Pass forceInList to skip the lookup right after an add/remove.
 */
function renderDetailActions(row, forceInList) {
  const id        = row.dataset.id;
  const mediaType = row.dataset.type;
  const saved     = forceInList !== undefined ? forceInList : isInWatchlist(id, mediaType);

  row.innerHTML = '';

  const errorEl = document.createElement('div');
  errorEl.className = 'remove-error-msg hidden';

  if (!saved) {
    const addBtn = document.createElement('button');
    addBtn.className = 'btn btn-add';
    addBtn.innerHTML = `<span class="btn-text">+ Add to Watchlist</span><span class="btn-spinner spinner hidden" aria-hidden="true"></span>`;
    addBtn.addEventListener('click', async () => {
      if (await handleAdd(id, mediaType, addBtn, errorEl)) renderDetailActions(row, true);
    });
    row.appendChild(addBtn);
    row.appendChild(errorEl);
    return;
  }

  // Match on id AND media_type — the same id can exist as a different type.
  const item = watchlistData.find(i => String(i.id) === String(id) && i.media_type === mediaType);
  // Newly added titles start with notifications on; fall back to that when the
  // refreshed list has not landed yet instead of showing the bell as off.
  const notifOn = item ? !!item.notifications : true;

  const btnRow = document.createElement('div');
  btnRow.className = 'watch-card-btn-row';

  // Pin toggle — pinned titles rank first under the "Dynamic" sort
  const pinBtn = document.createElement('button');
  pinBtn.className = 'btn btn-pin';
  pinBtn.dataset.title = item ? item.title : '';
  pinBtn.addEventListener('click', () => {
    const next = !pinBtn.classList.contains('btn-pin--on');
    handleTogglePinned(id, mediaType, next, pinBtn, errorEl);
  });
  updatePinBtn(pinBtn, !!(item && item.pinned === true));
  btnRow.appendChild(pinBtn);

  const notifBtn = document.createElement('button');
  notifBtn.className = `btn btn-notif ${notifOn ? 'btn-notif-on' : 'btn-notif-off'}`;
  notifBtn.setAttribute('aria-label', `${notifOn ? 'Disable' : 'Enable'} notifications`);
  notifBtn.innerHTML = notifOn ? NOTIF_SVG.on : NOTIF_SVG.off;
  notifBtn.addEventListener('click', () => handleToggleNotification(id, mediaType, notifBtn, errorEl));
  btnRow.appendChild(notifBtn);

  const removeBtn = document.createElement('button');
  removeBtn.className = 'btn btn-trash';
  removeBtn.innerHTML = TRASH_SVG;
  removeBtn.setAttribute('aria-label', 'Remove from watchlist');
  let confirmTimer = null;
  removeBtn.addEventListener('click', async () => {
    if (removeBtn.dataset.confirming === 'true') {
      // Second click — confirm removal
      clearTimeout(confirmTimer);
      delete removeBtn.dataset.confirming;
      removeBtn.classList.remove('btn-trash--confirming');
      removeBtn.innerHTML = TRASH_SVG;
      if (await handleRemove(id, mediaType, null, removeBtn, errorEl)) renderDetailActions(row, false);
      return;
    }
    // First click — enter confirming state
    removeBtn.dataset.confirming = 'true';
    removeBtn.classList.add('btn-trash--confirming');
    removeBtn.textContent = '✕ Sure?';
    confirmTimer = setTimeout(() => {
      delete removeBtn.dataset.confirming;
      removeBtn.classList.remove('btn-trash--confirming');
      removeBtn.innerHTML = TRASH_SVG;
    }, 3000);
  });
  btnRow.appendChild(removeBtn);

  row.appendChild(btnRow);
  row.appendChild(errorEl);
}

async function fetchMovieDetail(movieId, wikiDataId) {
  const { ok, status, data } = await apiPost('/info/movie', {
    password:   currentPassword,
    movieId:    String(movieId),
    wikiDataId: wikiDataId || undefined,
  });

  hide(detailLoading);

  if (!ok || data?.success === false) {
    showError(detailError, data?.message || 'Could not load movie details. Please try again.');
    return;
  }

  buildDetailContent(data);
  insertDetailActions(movieId, 'movie');
  show(detailContent);
}

function fmt(n) {
  // Format large numbers with commas
  if (!n || n === 0) return null;
  return n.toLocaleString('en-US');
}

function buildDetailContent(d) {
  detailContent.innerHTML = '';

  // Intl helpers for language/country code → full name
  const langNames    = new Intl.DisplayNames(['en'], { type: 'language' });
  const regionNames  = new Intl.DisplayNames(['en'], { type: 'region' });
  const fullLang     = country => { try { return langNames.of(country); } catch { return country.toUpperCase(); } };
  const fullRegion   = code    => { try { return regionNames.of(code); } catch { return code; } };
  // Format a YYYY-MM-DD string into the user's local date format
  const fmtDate = str => {
    if (!str) return null;
    try {
      // Parse as local date (append T00:00:00 to avoid UTC shift)
      return new Date(`${str}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch { return str; }
  };

  // ── Hero media band (always rendered) ─────────────────────
  detailContent.appendChild(buildDetailHeroMedia(d));

  // ── Hero section (poster + headline info) ─────────────────
  const hero = document.createElement('div');
  hero.className = 'detail-hero';

  // Poster
  const posterWrap = document.createElement('div');
  posterWrap.className = 'detail-poster-wrap';
  if (d.poster_path) {
    const img = document.createElement('img');
    img.src = `${TMDB_POSTER_DETAIL}${d.poster_path}`;
    img.alt = d.title;
    img.className = 'detail-poster';
    img.loading = 'eager';
    posterWrap.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'detail-poster-placeholder';
    ph.textContent = 'No image';
    posterWrap.appendChild(ph);
  }
  hero.appendChild(posterWrap);

  // Headline info
  const headline = document.createElement('div');
  headline.className = 'detail-headline';

  const titleEl = document.createElement('h2');
  titleEl.className = 'detail-title';
  titleEl.textContent = d.title;
  headline.appendChild(titleEl);

  if (d.tagline) {
    const tagEl = document.createElement('p');
    tagEl.className = 'detail-tagline';
    tagEl.textContent = `"${d.tagline}"`;
    headline.appendChild(tagEl);
  }

  // Genres
  if (d.genres?.length) {
    const genreWrap = document.createElement('div');
    genreWrap.className = 'detail-genres';
    d.genres.forEach(g => {
      const tag = document.createElement('span');
      tag.className = 'genre-tag';
      tag.textContent = g.name;
      genreWrap.appendChild(tag);
    });
    headline.appendChild(genreWrap);
  }

  // External links — Official Site, IMDb, TMDB
  const linksRow = document.createElement('div');
  linksRow.className = 'detail-links';
  if (d.imdb_id) {
    const a = document.createElement('a');
    a.href = `https://www.imdb.com/title/${d.imdb_id}/parentalguide/`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Parents guide';
    linksRow.appendChild(a);
  }
  if (d.id) {
    const a = document.createElement('a');
    a.href = `https://www.themoviedb.org/movie/${d.id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'TMDB';
    linksRow.appendChild(a);
  }
  if (d.homepage) {
    const a = document.createElement('a');
    a.href = d.homepage; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Official Site';
    linksRow.appendChild(a);
  }
  if (d.trakt) {
    const a = document.createElement('a');
    a.href = d.trakt; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Trakt';
    linksRow.appendChild(a);
  }
  if (d.imdb_id) {
    const a = document.createElement('a');
    a.href = `https://www.imdb.com/title/${d.imdb_id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'IMDb';
    linksRow.appendChild(a);
  }
  if (d.wikidata_id) {
    const a = document.createElement('a');
    a.href = `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/${d.wikidata_id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Wikipedia';
    linksRow.appendChild(a);
  }
  if (d.disney_plus) {
    const a = document.createElement('a');
    a.href = d.disney_plus; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Disney+';
    linksRow.appendChild(a);
  }
  if (d.netflix) {
    const a = document.createElement('a');
    a.href = d.netflix; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Netflix';
    linksRow.appendChild(a);
  }
  if (d.stremio_link) {
    const a = document.createElement('a');
    a.href = d.stremio_link; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Stremio';
    linksRow.appendChild(a);
  }
  if (linksRow.children.length) headline.appendChild(linksRow);

  hero.appendChild(headline);
  detailContent.appendChild(hero);

  // ── Body ──────────────────────────────────────────────────
  const body = document.createElement('div');
  body.className = 'detail-body';

  // Facts — grouped soft cards, anchored by the digital release call-out
  const factsWrap = document.createElement('div');
  factsWrap.className = 'detail-facts';

  if (d.digital) {
    factsWrap.appendChild(buildAnchorCard({
      icon: '✓', tone: 'ok',
      label: 'Digital Release', badge: 'Available', badgeTone: 'ok',
      title: 'Available digitally',
    }));
  } else {
    const raw = d.expected_on_digital;
    const expDate = raw && raw !== 'Unknown(?)' ? new Date(`${raw}T00:00:00`) : null;

    const relDate = d.release_date ? new Date(`${d.release_date}T00:00:00`) : null;
    const validRel = relDate && !isNaN(relDate);
    const todayMid = new Date(); todayMid.setHours(0, 0, 0, 0);
    const released = validRel && relDate <= todayMid;

    // Only a still-upcoming date earns a countdown; a stale one falls through to the state below
    if (expDate && !isNaN(expDate) && expDate >= todayMid) {
      factsWrap.appendChild(buildAnchorCard({
        icon: '⏳', tone: 'pending',
        label: 'Digital Release',
        badge: relativeDayLabel(expDate), badgeTone: 'pending',
        title: 'Expected on digital',
        sub: `${fmtDate(raw) ?? raw}, ${expDate.toLocaleDateString('en-US', { weekday: 'long' })}`,
      }));
    } else if (released) {
      factsWrap.appendChild(buildAnchorCard({
        icon: '⏳', tone: 'pending',
        label: 'Digital Release', badge: 'Pending', badgeTone: 'pending',
        title: 'Not on digital yet',
        sub: `Released ${fmtDate(d.release_date)} — no digital release yet`,
      }));
    } else if (validRel) {
      factsWrap.appendChild(buildAnchorCard({
        icon: '⏳', tone: 'pending',
        label: 'Digital Release',
        badge: relativeDayLabel(relDate), badgeTone: 'pending',
        title: 'Not out yet',
        sub: `In cinemas ${fmtDate(d.release_date)}`,
      }));
    } else if (raw) {
      // A digital release is expected but the date is still unknown
      factsWrap.appendChild(buildAnchorCard({
        icon: '⏳', tone: 'pending',
        label: 'Digital Release', badge: 'TBA', badgeTone: 'pending',
        title: 'Expected on digital',
      }));
    }
  }

  const movieSourceFacts = [
    { label: 'Universe',  value: buildWikiValue(d.universe?.name, d.universe?.wiki_id || d.universe?.wikidata_id) },
    { label: 'Franchise', value: (d.main_franchises?.[0]?.name)
        ? buildWikiValue(d.main_franchises[0].name, d.main_franchises[0].wiki_id || d.main_franchises[0].wikidata_id)
        : (d.franchises?.[0]?.name)
        ? buildWikiValue(d.franchises[0].name, d.franchises[0].wiki_id)
        : null},
    { label: 'Based On',  value: buildWikiArrayLinks(d.based_on)},
    { label: 'Collection',  value: d.belongs_to_collection? buildExternalFactLink(d.belongs_to_collection?.name, `https://www.themoviedb.org/collection/${d.belongs_to_collection?.id}`) : ""},
    { label: 'Set In',        value: buildWikiArrayLinks(d.set_in_periods), wide: true },
    { label: 'Story Set In (time)',        value: buildWikiArrayLinks(d.time_indexes), wide: true },
    { label: 'Story Set In (countries)',        value: buildWikiArrayLinks(d.narrative_countries), wide: true },
    { label: 'Story Set In',        value: buildWikiArrayLinks(d.narrative_locations), wide: true },
  ];

  [
    buildFactCard('Release & Status', [
      { label: 'Status',        value: d.status },
      { label: 'Release Date',  value: fmtDate(d.release_date) },
      { label: 'Runtime',       value: fmtRuntimeMins(d.runtime) },
      { label: 'Age Rating',    value: d.age_rating },
      { label: 'Aspect Ratio',  value: d.aspect_ratios?.length ? d.aspect_ratios.map(a => a.name).join(', ') : null },
      { label: 'Film Formats',        value: buildWikiArrayLinks(d.film_formats)},
      { label: 'Colors',        value: buildWikiText(d.colors)},
      { label: 'Popularity',    value: Number(d.popularity).toFixed(4) },
    ]),
    buildFactCard('Budget & Revenue', [
      { label: 'Budget',  value: d.budget  > 0 ? `$${fmt(d.budget)}`  : null },
      { label: 'Revenue', value: d.revenue > 0 ? `$${fmt(d.revenue)}` : null },
    ]),
    buildFactCard('Production & Origin', [
      { label: 'Studio',    value: d.production_companies?.[0]?.name },
      { label: 'Country',   value: d.origin_country?.length ? d.origin_country.map(fullRegion).join(', ') : null },
      { label: 'Language',  value: d.original_language ? fullLang(d.original_language) : null },
      { label: 'Filmed In (countries)', value: buildWikiArrayLinks(d.filming_countries), wide: true },
      { label: 'Filmed In', value: buildWikiArrayLinks(d.filming_locations), wide: true },
    ]),
    buildFactCard('Universe & Source', movieSourceFacts),
    buildFactCard('Setting & Context', [
      { label: 'Story Setting', value: buildWikiArrayLinks(d.set_in_environments), wide: true },
      { label: 'Story Events', value: buildWikiArrayLinks(d.set_during_recurring_event), wide: true },
    ]),
    buildFactCard('Credits Scenes', [
      d.during_credits !== undefined ? { label: 'During Credits', value: buildCreditsValue(d.during_credits) } : null,
      d.after_credits  !== undefined ? { label: 'After Credits',  value: buildCreditsValue(d.after_credits)  } : null,
    ]),
  ].forEach(card => { if (card) factsWrap.appendChild(card); });

  if (factsWrap.children.length) body.appendChild(factsWrap);

  // Overview
  if (d.overview) {
    const sec = detailSection('Overview');
    sec.appendChild(buildSpoilerText(d.overview, 'detail-overview'));
    body.appendChild(sec);
  }
  
  // Ratings — external scores (Metacritic, Rotten Tomatoes, …) + Sentiments + Awards
  const scoresSec = buildScoresSection(d);
  if (scoresSec) body.appendChild(scoresSec);

  // Series & Franchises — grouped together right after ratings
  const sagaSec = buildSeriesFranchiseSection(d);
  if (sagaSec) body.appendChild(sagaSec);



  // Trailers / teasers — scrollable row
  const videosSec = buildVideosSection(d);
  if (videosSec) body.appendChild(videosSec);

  // Directors + Cast
  const castSec = buildCastDirectorsSection(d);
  if (castSec) body.appendChild(castSec);

  // Watch providers
  if (d.watch_providers && Object.keys(d.watch_providers).length) {
    const sec = detailSection('Where to Watch', buildJustWatchCredit());
    const countries = Object.keys(d.watch_providers);
    const sorted = ['US', ...countries.filter(c => c !== 'US')];
    sorted.forEach(cc => {
      const pData = d.watch_providers[cc];
      if (!pData) return;
      const countryBlock = document.createElement('div');
      countryBlock.className = 'detail-provider-country';
      const countryLabel = document.createElement('div');
      countryLabel.className = 'detail-provider-label';
      countryLabel.textContent = fullRegion(cc);
      countryBlock.appendChild(countryLabel);

      ['flatrate', 'rent', 'buy'].forEach(type => {
        if (!pData[type]?.length) return;
        const typeLabel = document.createElement('span');
        typeLabel.className = 'detail-provider-type';
        typeLabel.textContent = type === 'flatrate' ? 'Stream' : type.charAt(0).toUpperCase() + type.slice(1);
        countryBlock.appendChild(typeLabel);

        const logoRow = document.createElement('div');
        logoRow.className = 'detail-provider-logos';
        const sortedProviders = [...pData[type]].sort((a,b) => (a.display_priority||0) - (b.display_priority||0));
        sortedProviders.forEach(p => {
          const a = document.createElement('a');
          a.href = pData.link || '#'; a.target = '_blank'; a.rel = 'noopener noreferrer';
          a.title = p.provider_name;
          if (p.logo_path) {
            const img = document.createElement('img');
            img.src = `${TMDB_LOGO_BASE}${p.logo_path}`;
            img.alt = p.provider_name;
            img.className = 'detail-provider-logo';
            img.loading = 'lazy';
            a.appendChild(img);
          } else {
            a.textContent = p.provider_name;
            a.className += ' detail-provider-text';
          }
          logoRow.appendChild(a);
        });
        countryBlock.appendChild(logoRow);
      });
      sec.appendChild(countryBlock);
    });
    body.appendChild(sec);
  }

  // Keywords
  if (d.keywords?.length) {
    const sec = detailSection('Keywords');
    const wrap = document.createElement('div');
    wrap.className = 'detail-keywords';
    d.keywords.forEach(k => {
      const tag = document.createElement('span');
      tag.className = 'detail-keyword-tag';
      tag.textContent = k.name;
      wrap.appendChild(tag);
    });
    sec.appendChild(wrap);
    body.appendChild(sec);
  }

  detailContent.appendChild(body);
}

/** Build a directors + cast section and return it. Used by both movie and TV detail. */
function buildCastDirectorsSection(d) {
  const hasDirectors = d.directors?.length > 0;
  const hasCast      = d.cast?.length > 0;
  if (!hasDirectors && !hasCast) return null;

  const sec = detailSection(hasDirectors ? 'Directors & Cast' : 'Cast');

  /** Cast/director card — links to the person's TMDB page when we have an id. */
  const makePersonCard = member => {
    const card = document.createElement(member.id ? 'a' : 'div');
    card.className = 'detail-cast-card';
    if (member.id) {
      card.href = `https://www.themoviedb.org/person/${member.id}`;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
      card.classList.add('detail-cast-card--linked');
    }
    return card;
  };

  if (hasDirectors) {
    const dirLabel = document.createElement('div');
    dirLabel.className = 'detail-section-sub-label';
    dirLabel.textContent = 'Directed by';
    sec.appendChild(dirLabel);

    const dirRow = document.createElement('div');
    dirRow.className = 'detail-cast-row';
    d.directors.forEach(member => {
      const card = makePersonCard(member);
      if (member.profile_path) {
        const img = document.createElement('img');
        img.src = `${TMDB_PROFILE_BASE}${member.profile_path}`;
        img.alt = member.name;
        img.className = 'detail-cast-photo';
        img.loading = 'lazy';
        img.onerror = () => {
          const ph = document.createElement('div');
          ph.className = 'detail-cast-photo-placeholder';
          ph.textContent = member.name.charAt(0);
          img.replaceWith(ph);
        };
        card.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'detail-cast-photo-placeholder';
        ph.textContent = member.name.charAt(0);
        card.appendChild(ph);
      }
      const name = document.createElement('div');
      name.className = 'detail-cast-name';
      name.textContent = member.name;
      card.appendChild(name);
      dirRow.appendChild(card);
    });
    sec.appendChild(dirRow);
  }

  if (hasCast) {
    if (hasDirectors) {
      const castLabel = document.createElement('div');
      castLabel.className = 'detail-section-sub-label';
      castLabel.textContent = 'Cast';
      sec.appendChild(castLabel);
    }
    const castRow = document.createElement('div');
    castRow.className = 'detail-cast-row';
    d.cast.forEach(member => {
      const card = makePersonCard(member);
      if (member.profile_path) {
        const img = document.createElement('img');
        img.src = `${TMDB_PROFILE_BASE}${member.profile_path}`;
        img.alt = member.name;
        img.className = 'detail-cast-photo';
        img.loading = 'lazy';
        img.onerror = () => {
          const ph = document.createElement('div');
          ph.className = 'detail-cast-photo-placeholder';
          ph.textContent = member.name.charAt(0);
          img.replaceWith(ph);
        };
        card.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'detail-cast-photo-placeholder';
        ph.textContent = member.name.charAt(0);
        card.appendChild(ph);
      }
      const name = document.createElement('div');
      name.className = 'detail-cast-name';
      name.textContent = member.name;
      card.appendChild(name);
      if (member.character) {
        const char = document.createElement('div');
        char.className = 'detail-cast-char';
        char.textContent = member.character;
        card.appendChild(char);
      }
      castRow.appendChild(card);
    });
    sec.appendChild(castRow);
  }

  return sec;
}

/** Build a trailers/teasers scrollable row section */
function buildVideosSection(d) {
  const videos = d.trailers?.length ? d.trailers : (d.teasers?.length ? d.teasers : []);
  if (!videos.length) return null;

  const label = d.trailers?.length ? 'Trailers' : 'Teasers';
  const sec = detailSection(label);

  const row = document.createElement('div');
  row.className = 'detail-video-row';

  videos.forEach(v => {
    const card = document.createElement('div');
    card.className = 'detail-video-card';

    const iframeWrap = document.createElement('div');
    iframeWrap.className = 'detail-video-card-embed';
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube.com/embed/${v.key}?rel=0`;
    iframe.title = v.name;
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.loading = 'lazy';
    iframeWrap.appendChild(iframe);
    card.appendChild(iframeWrap);

    const meta = document.createElement('div');
    meta.className = 'detail-video-card-meta';

    const namEl = document.createElement('div');
    namEl.className = 'detail-video-card-name';
    namEl.textContent = v.name;
    meta.appendChild(namEl);

    const badges = document.createElement('div');
    badges.className = 'detail-video-card-badges';
    if (v.official) {
      const b = document.createElement('span');
      b.className = 'detail-video-badge detail-video-badge-official';
      b.textContent = 'Official';
      badges.appendChild(b);
    }
    if (v.iso_639_1 && v.iso_639_1 !== 'en') {
      const b = document.createElement('span');
      b.className = 'detail-video-badge';
      b.textContent = v.iso_639_1.toUpperCase();
      badges.appendChild(b);
    }
    if (badges.children.length) meta.appendChild(badges);

    card.appendChild(meta);
    row.appendChild(card);
  });

  sec.appendChild(row);
  return sec;
}

/** Helper: create a section with a heading and a collapse toggle sitting opposite it. */
function detailSection(title, titleSuffix) {
  const sec = document.createElement('div');
  sec.className = 'detail-section';

  const head = document.createElement('div');
  head.className = 'detail-section-head';

  const h = document.createElement('h3');
  h.className = 'detail-section-title';
  h.textContent = title;
  if (titleSuffix) h.appendChild(titleSuffix);
  head.appendChild(h);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'detail-section-toggle';
  toggle.setAttribute('aria-expanded', 'true');
  toggle.setAttribute('aria-label', `Collapse ${title}`);
  toggle.textContent = '▴';
  toggle.addEventListener('click', () => {
    const collapsed = sec.classList.toggle('detail-section--collapsed');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${title}`);
    toggle.textContent = collapsed ? '▾' : '▴';
  });
  head.appendChild(toggle);

  sec.appendChild(head);
  return sec;
}

/** Blurred container that reveals on click. Append content to the returned `body`. */
function buildSpoilerBlock(extraClass) {
  const wrap = document.createElement('div');
  wrap.className = 'detail-spoiler' + (extraClass ? ` ${extraClass}` : '');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'button');

  const body = document.createElement('div');
  body.className = 'detail-spoiler-text';
  wrap.appendChild(body);

  const hint = document.createElement('span');
  hint.className = 'detail-spoiler-hint';
  hint.textContent = 'Tap to reveal';
  wrap.appendChild(hint);

  const reveal = () => wrap.classList.add('detail-spoiler--revealed');
  wrap.addEventListener('click', reveal);
  wrap.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reveal(); }
  });

  return { wrap, body };
}

/** A text block that stays blurred until clicked — a light spoiler guard. */
function buildSpoilerText(text, extraClass) {
  const { wrap, body } = buildSpoilerBlock(extraClass);
  body.textContent = text;
  return wrap;
}

/** Reveal every spoiler block inside a container (used by "Show all summaries"). */
function revealAllSpoilers(container) {
  container.querySelectorAll('.detail-spoiler').forEach(el => el.classList.add('detail-spoiler--revealed'));
  // Episode thumbnails share the same spoiler guard
  container.querySelectorAll('.detail-ep-thumb-wrap--spoiler').forEach(el => el.classList.remove('detail-ep-thumb-wrap--spoiler'));
}

/** Small "via JustWatch" suffix that sits inside the "Where to Watch" section title. */
function buildJustWatchCredit() {
  const span = document.createElement('span');
  span.className = 'detail-section-title-credit';
  span.appendChild(document.createTextNode('via '));

  const a = document.createElement('a');
  a.href = 'https://www.justwatch.com';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = 'JustWatch';
  span.appendChild(a);

  return span;
}

// ─────────────────────────────────────────────────────────────
// Detail — Wikidata enrichment (movies + TV)
//   ratings · previous/following · franchises · universe · based on
// ─────────────────────────────────────────────────────────────

/** Wikipedia article for a Wikidata item id (e.g. "Q126092795"). */
function wikiGoUrl(wikiId) {
  return `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/${encodeURIComponent(wikiId)}`;
}

/** The TMDB target of an entry, or null when it can't be opened in-app. */
function tmdbTargetOf(obj) {
  if (!obj || obj.id === undefined || obj.id === null || obj.id === '') return null;
  const type = obj.media_type;
  if (type !== 'movie' && type !== 'tv' && type !== 'game') return null;
  return { id: String(obj.id), type };
}

/**
 * Anchor for a related entry: opens the in-app detail overlay (through the
 * existing #movie/123 deep link) when a TMDB id exists, otherwise links to
 * the Wikidata page. A plain <span> when there is neither.
 */
function buildEntityLink(obj, className) {
  const target = tmdbTargetOf(obj);
  const wikiId = obj?.wiki_id || obj?.wikidata_id || null;

  let el;
  if (target) {
    el = document.createElement('a');
    el.href = detailHash(target.id, target.type);
  } else if (wikiId) {
    el = document.createElement('a');
    el.href = wikiGoUrl(wikiId);
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
  } else {
    el = document.createElement('span');
  }

  el.className = className;
  return el;
}

/**
 * Upgrades a plain-http image/asset URL to https. The page is served over
 * https, so a http:// logo would be dropped by the browser as mixed content.
 */
function httpsUrl(url) {
  return typeof url === 'string' ? url.replace(/^http:\/\//i, 'https://') : url;
}

/** "67/100", "8.5/10" and "96%" all become a 0–100 number (null if unparsable). */
function scoreToPercent(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const clamp = n => Math.max(0, Math.min(100, n));

  if (str.includes('%')) {
    const n = parseFloat(str);
    return Number.isFinite(n) ? clamp(n) : null;
  }

  const frac = str.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/);
  if (frac) {
    const num = parseFloat(frac[1].replace(',', '.'));
    const den = parseFloat(frac[2].replace(',', '.'));
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return clamp((num / den) * 100);
  }
  return null;
}

/** Trakt ratings come back as long floats (e.g. 7.113743305206299) — keep one decimal. */
function fmtRating(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(1) : String(v ?? '');
}

/** Format a plain "YYYY-MM-DD" date (day/month/year), used by the episode overlay. */
function fmtEpisodeDate(str) {
  if (!str) return '';
  try { return new Date(`${str}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  catch { return str; }
}

/** Ratings — external score cards plus a blurred "Sentiments" block. */
function buildScoresSection(d) {
  const scores = (d.scores || []).filter(s => s && (s.score || s.source));
  const sentiments = buildSentimentsBlock(d);
  if (!scores.length && !sentiments) return null;

  const sec = detailSection('Ratings');

  // Combined average — every source normalised to a score out of 10
  const avgParts = scores.map(s => scoreToPercent(s.score)).filter(v => v !== null);
  if (avgParts.length) {
    const avg = avgParts.reduce((a, b) => a + b, 0) / avgParts.length;
    const summary = document.createElement('div');
    summary.className = 'detail-score-avg';

    const label = document.createElement('span');
    label.className = 'detail-score-avg-label';
    label.textContent = 'Average';
    summary.appendChild(label);

    const value = document.createElement('span');
    value.className = 'detail-score-avg-value';
    value.textContent = `${(avg / 10).toFixed(1)}/10`;
    summary.appendChild(value);

    const note = document.createElement('span');
    note.className = 'detail-score-avg-note';
    note.textContent = `across ${avgParts.length} source${avgParts.length === 1 ? '' : 's'}`;
    summary.appendChild(note);

    sec.appendChild(summary);
  }

  const row = document.createElement('div');
  row.className = 'detail-score-row';

  scores.forEach(s => {
    // A source with a "link" opens it in a new tab when the card is clicked
    const card = document.createElement(s.link ? 'a' : 'div');
    card.className = 'detail-score-card';
    if (s.link) {
      card.href = s.link;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
      card.classList.add('detail-score-card--linked');
      card.title = `Open ${s.source || 'source'}`;
    }

    const head = document.createElement('div');
    head.className = 'detail-score-head';

    const addSourceName = () => {
      if (!s.source) return;
      const name = document.createElement('span');
      name.className = 'detail-score-source';
      name.textContent = s.source;
      head.appendChild(name);
    };

    if (s.source_logo) {
      const logo = document.createElement('img');
      logo.className = 'detail-score-logo';
      logo.src = httpsUrl(s.source_logo);
      logo.alt = s.source || '';
      logo.loading = 'lazy';
      // A broken logo shouldn't leave the card without any source name
      logo.addEventListener('error', () => { logo.remove(); addSourceName(); });
      head.appendChild(logo);
    } else {
      addSourceName();
    }
    card.appendChild(head);

    if (s.score) {
      const value = document.createElement('span');
      value.className = 'detail-score-value';
      value.textContent = s.score;
      card.appendChild(value);

      const pct = scoreToPercent(s.score);
      if (pct !== null) {
        const bar  = document.createElement('div');
        bar.className = 'detail-score-bar';
        const fill = document.createElement('div');
        fill.className = 'detail-score-bar-fill';
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        card.appendChild(bar);
      }
    }

    if (s.score_method) {
      const method = document.createElement('span');
      method.className = 'detail-score-method';
      method.textContent = s.score_method;
      card.appendChild(method);
    }

    if (s.review_count) {
      const count = document.createElement('span');
      count.className = 'detail-score-count';
      const unit  = s.review_count_unit || 'review';
      const label = s.review_count === 1 || /s$/.test(unit) ? unit : `${unit}s`;
      count.textContent = `${fmt(s.review_count) || s.review_count} ${label}`;
      card.appendChild(count);
    } else if (s.review_count_unit) {
      // No count to show, but the source still tells us the unit
      const unit = document.createElement('span');
      unit.className = 'detail-score-count';
      const text = String(s.review_count_unit);
      unit.textContent = text.charAt(0).toUpperCase() + text.slice(1);
      card.appendChild(unit);
    }

    row.appendChild(card);
  });

  sec.appendChild(row);

  // Sentiments live inside Ratings, blurred until the viewer opts in
  if (sentiments) {
    const sub = document.createElement('div');
    sub.className = 'detail-section-sub-label';
    sub.textContent = 'Sentiments';
    sec.appendChild(sub);
    sec.appendChild(sentiments);
  }

  // Awards & Nominations — subsection inside Ratings
  const received  = (d.awards_received || []).filter(a => a && a.name);
  const nominated = (d.nominated_for   || []).filter(a => a && a.name);
  if (received.length || nominated.length) {
    const awardsLabel = document.createElement('div');
    awardsLabel.className = 'detail-section-sub-label';
    awardsLabel.textContent = 'Awards & Nominations';
    sec.appendChild(awardsLabel);

    const grid = document.createElement('div');
    grid.className = 'detail-awards-grid';

    const buildGroup = (items, groupTitle, icon) => {
      if (!items.length) return;
      const col = document.createElement('div');
      col.className = 'detail-awards-col';
      const h = document.createElement('div');
      h.className = 'detail-awards-col-title';
      h.textContent = `${icon} ${groupTitle}`;
      col.appendChild(h);
      items.forEach(a => {
        const row = document.createElement('div');
        row.className = 'detail-award-row';
        const name = a.wiki_id
          ? buildExternalFactLink(a.name, wikiGoUrl(a.wiki_id))
          : document.createElement('span');
        if (!a.wiki_id) name.textContent = a.name;
        name.className = (name.className ? name.className + ' ' : '') + 'detail-award-name';
        row.appendChild(name);
        if (a.year) {
          const year = document.createElement('span');
          year.className = 'detail-award-year';
          year.textContent = a.year;
          row.appendChild(year);
        }
        col.appendChild(row);
      });
      grid.appendChild(col);
    };

    buildGroup(received,  'Won',       '🏆');
    buildGroup(nominated, 'Nominated', '🎖️');
    sec.appendChild(grid);
  }

  return sec;
}

/** Good/bad reviewer phrases as a blurred spoiler block (used inside Ratings). */
function buildSentimentsBlock(d) {
  const s = d.sentiments;
  if (!s || typeof s !== 'object') return null;

  const group = (list, tone, title) => {
    const items = (Array.isArray(list) ? list : [])
      .map(x => (typeof x === 'string' ? x : x?.sentiment))
      .filter(Boolean);
    if (!items.length) return null;

    const wrap = document.createElement('div');
    wrap.className = `detail-sentiment-group detail-sentiment-group--${tone}`;

    const label = document.createElement('div');
    label.className = 'detail-sentiment-label';
    label.textContent = title;
    wrap.appendChild(label);

    const chips = document.createElement('div');
    chips.className = 'detail-sentiment-chips';
    items.forEach(text => {
      const chip = document.createElement('span');
      chip.className = `detail-sentiment-chip detail-sentiment-chip--${tone}`;
      chip.textContent = text;
      chips.appendChild(chip);
    });
    wrap.appendChild(chips);
    return wrap;
  };

  const good = group(s.good, 'good', 'Good');
  const bad  = group(s.bad,  'bad',  'Bad');
  if (!good && !bad) return null;

  const { wrap, body } = buildSpoilerBlock('detail-sentiments');
  if (good) body.appendChild(good);
  if (bad)  body.appendChild(bad);
  return wrap;
}

/** A single previous/following poster card. */
function buildNavTile(obj, label) {
  const tile = buildEntityLink(obj, 'detail-nav-tile');
  if (tmdbTargetOf(obj)) tile.classList.add('detail-nav-tile--linked');

  // Poster wrap (2:3 aspect ratio)
  const posterWrap = document.createElement('div');
  posterWrap.className = 'detail-nav-poster-wrap';

  if (obj.poster_path) {
    const img = document.createElement('img');
    img.src = `https://image.tmdb.org/t/p/w185${obj.poster_path}`;
    img.alt = obj.name || '';
    img.className = 'detail-nav-poster';
    img.loading = 'lazy';
    img.onerror = () => {
      img.replaceWith(makePosterPlaceholder('detail-nav-poster-placeholder'));
    };
    posterWrap.appendChild(img);
  } else {
    posterWrap.appendChild(makePosterPlaceholder('detail-nav-poster-placeholder'));
  }

  // Previous / Following pill overlaid on the poster
  const tag = document.createElement('span');
  tag.className = 'detail-nav-tag';
  tag.textContent = label;
  posterWrap.appendChild(tag);

  tile.appendChild(posterWrap);

  // Title below the poster
  const name = document.createElement('span');
  name.className = 'detail-nav-name';
  name.textContent = obj.name || 'Untitled';
  tile.appendChild(name);

  return tile;
}

/** A previous + following pair, or null when neither is present. */
function buildNavPair(prev, next) {
  const tiles = [];
  if (prev?.name) tiles.push(buildNavTile(prev, 'Previous'));
  if (next?.name) tiles.push(buildNavTile(next, 'Next'));
  if (!tiles.length) return null;

  const row = document.createElement('div');
  row.className = 'detail-nav-row';
  tiles.forEach(t => row.appendChild(t));
  return row;
}

/**
 * Combined section for Series, Universe and Franchises.
 * Placed high up (under Ratings) so everything related to the media's
 * place in a saga is together.
 */
function buildSeriesFranchiseSection(d) {
  // Universe is now in the quick facts strip — skip it from the banner
  const seenNames = new Set();
  if (d.universe?.name) seenNames.add(d.universe.name.toLowerCase());

  // Work out if there is a main previous/next pair on the top-level object
  const hasMainPair = !!(d.previous?.name || d.following?.name);

  // Collect main_franchises. If a main pair exists, the first main franchise
  // name becomes the heading for that pair instead of appearing in the banner.
  const mf = d.main_franchises;
  const mfList = Array.isArray(mf) ? mf : (mf ? [mf] : []);
  let mainPairLabel = null;
  const banner = [];

  mfList.forEach(item => {
    if (!item?.name) return;
    const key = item.name.toLowerCase();
    if (seenNames.has(key)) return;
    seenNames.add(key);
    if (hasMainPair && !mainPairLabel) {
      mainPairLabel = { name: item.name, obj: item };
    } 
    // else {
    //   banner.push({ ...item, label: 'Main franchise:' });
    // }
  });

  const mainSeriesPair = buildNavPair(d.previous, d.following);
  const franchises = (d.franchises || []).filter(f => {
    if (!f || (!f.name && !f.wiki_id)) return false;
    if (!f.previous && !f.following && f.name && seenNames.has(f.name.toLowerCase())) return false;
    return true;
  });

  // Spin-offs — same entry shape as "based on": a wiki item, or a movie / tv /
  // game that opens in-app (movie & tv also carry a poster_path)
  const spinOffs = (d.spin_offs || []).filter(s => s && (s.name || s.wiki_id));

  if (!banner.length && !mainSeriesPair && !franchises.length && !spinOffs.length) return null;

  const sec = detailSection('Series & Franchises');

  // Section-level collapse is handled by the shared header toggle
  const sagaBody = document.createElement('div');
  sagaBody.className = 'detail-saga-body';
  sec.appendChild(sagaBody);

  // Text banner (main franchise with no pair)
  if (banner.length) {
    const row = document.createElement('div');
    row.className = 'detail-universe-row';
    banner.forEach(u => {
      const span = document.createElement('span');
      span.className = 'detail-universe-item';
      const labelEl = document.createElement('span');
      labelEl.className = 'detail-universe-label';
      labelEl.textContent = `${u.label} `;
      span.appendChild(labelEl);
      const link = buildEntityLink(u, 'detail-universe-link');
      link.textContent = u.name;
      span.appendChild(link);
      row.appendChild(span);
    });
    sagaBody.appendChild(row);
  }

  // Main pair — wrapped in a franchise block, with main franchise name as heading if available
  if (mainSeriesPair) {
    const block = document.createElement('div');
    block.className = 'detail-franchise';
    if (mainPairLabel) {
      const head = document.createElement('div');
      head.className = 'detail-franchise-head';
      const nameEl = buildEntityLink(mainPairLabel.obj, 'detail-franchise-name');
      nameEl.textContent = mainPairLabel.name;
      head.appendChild(nameEl);
      block.appendChild(head);
    }
    block.appendChild(mainSeriesPair);
    sagaBody.appendChild(block);
  }

  // Spin-offs — its own headed sub-section, like the franchise blocks
  if (spinOffs.length) {
    const block = document.createElement('div');
    block.className = 'detail-franchise';

    const head = document.createElement('div');
    head.className = 'detail-franchise-head';
    const headName = document.createElement('span');
    headName.className = 'detail-franchise-name';
    headName.textContent = 'Spin-offs';
    head.appendChild(headName);
    block.appendChild(head);

    const row = document.createElement('div');
    row.className = 'detail-nav-row';
    spinOffs.forEach(s => row.appendChild(buildNavTile(s, 'Spin-off')));
    block.appendChild(row);

    sagaBody.appendChild(block);
  }

  // Additional franchise blocks
  franchises.forEach(f => {
    const block = document.createElement('div');
    block.className = 'detail-franchise';
    const head = document.createElement('div');
    head.className = 'detail-franchise-head';
    const nameEl = buildEntityLink(f, 'detail-franchise-name');
    nameEl.textContent = f.name || 'Franchise';
    head.appendChild(nameEl);
    block.appendChild(head);
    const pair = buildNavPair(f.previous, f.following);
    if (pair) block.appendChild(pair);
    sagaBody.appendChild(block);
  });

  return sec;
}

// ─────────────────────────────────────────────────────────────
// Detail — fact cards (grouped quick facts)
// ─────────────────────────────────────────────────────────────

/**
 * Minutes → "2h 30m (150 min)". Sub-hour durations stay concise ("45m"),
 * so a zero-hour prefix is never shown.
 */
function fmtRuntimeMins(mins) {
  if (typeof mins !== 'number' || !isFinite(mins) || mins <= 0) return null;
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m}m`;
  return `${m ? `${h}h ${m}m` : `${h}h`} (${total.toLocaleString('en-US')} min)`;
}

/** "Today" / "Tomorrow" / "In 5 days" / "3 days ago" — compared by local calendar day,
    never by raw millisecond distance (a release later today is still "Today"). */
function relativeDayLabel(date) {
  const now    = new Date();
  const today  = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days   = Math.round((target - today) / 86400000);
  if (days === 0)  return 'Today';
  if (days === 1)  return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 1 ? `In ${days} days` : `${-days} days ago`;
}

/** Title-case a raw episode type ("mid season finale" → "Mid Season Finale", "season_premiere" → "Season Premiere"). */
function titleCaseWords(str) {
  return String(str)
    .split(/[\s_]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** "★ 7.9" — the vote count is set apart in its own muted span. */
function buildScoreValue(voteAverage, voteCount) {
  if (!voteAverage) return null;

  const wrap = document.createElement('span');
  wrap.className = 'detail-score-value';

  const score = document.createElement('span');
  score.className = 'detail-score-value-num';
  score.textContent = `★ ${Number(voteAverage).toFixed(1)}`;
  wrap.appendChild(score);

  if (voteCount) {
    const votes = document.createElement('span');
    votes.className = 'detail-score-value-votes';
    votes.textContent = `${Number(voteCount).toLocaleString('en-US')} votes`;
    wrap.appendChild(votes);
  }
  return wrap;
}

/** Credits stinger state: true → Yes, false → No, null/absent → No data. */
function buildCreditsValue(val) {
  const state = val === true ? 'yes' : (val === false ? 'no' : 'unknown');
  const chip = document.createElement('span');
  chip.className = `detail-credits-chip detail-credits-chip--${state}`;
  chip.textContent = state === 'yes' ? 'Yes' : (state === 'no' ? 'No' : 'No data');
  return chip;
}

/** Outbound Wikipedia/Wikidata link with a subtle "opens elsewhere" arrow. */
function buildExternalFactLink(text, href) {
  const a = document.createElement('a');
  a.href   = href;
  a.target = '_blank';
  a.rel    = 'noopener noreferrer';
  a.className = 'detail-fact-link';

  const label = document.createElement('span');
  label.textContent = text;
  a.appendChild(label);

  const arrow = document.createElement('span');
  arrow.className = 'detail-fact-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '↗';
  a.appendChild(arrow);

  return a;
}

/** Universe / franchise / source value — Wikidata link with the arrow. */
function buildWikiValue(name, wikiId) {
  if (!name) return null;
  return wikiId ? buildExternalFactLink(name, wikiGoUrl(wikiId)) : name;
}

/**
 * A horizontal wrapping row of wiki-linked chips for arrays like
 * narrative_locations, filming_locations, set_in_periods, aspect_ratios.
 * Each item: { name, wiki_id }. Returns null when empty.
 */
/**
 * Sorted comma-separated text for location/period arrays.
 * Items are sorted: purely numeric names (years) numerically, everything else alphabetically.
 * Returns a plain string (no DOM), or null when empty.
 */
function buildWikiText(items) {
  const list = (items || []).filter(i => i && i.name);
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => {
    const na = Number(a.name), nb = Number(b.name);
    if (!isNaN(na) && !isNaN(nb)) return na - nb;
    return a.name.localeCompare(b.name);
  });
  return sorted.map(i => i.name).join(' · ');
}

/**
 * Awards section — two columns: Received (trophy) and Nominated.
 * Each entry: { name, wiki_id, year }. Returns null when both arrays are empty.
 */
function buildAwardsSection(d) {
  const received   = (d.awards_received || []).filter(a => a && a.name);
  const nominated  = (d.nominated_for   || []).filter(a => a && a.name);
  if (!received.length && !nominated.length) return null;

  const sec = detailSection('Awards & Nominations');

  const grid = document.createElement('div');
  grid.className = 'detail-awards-grid';

  const buildGroup = (items, groupTitle, icon) => {
    if (!items.length) return;
    const col = document.createElement('div');
    col.className = 'detail-awards-col';

    const h = document.createElement('div');
    h.className = 'detail-awards-col-title';
    h.textContent = `${icon} ${groupTitle}`;
    col.appendChild(h);

    items.forEach(a => {
      const row = document.createElement('div');
      row.className = 'detail-award-row';

      const name = a.wiki_id
        ? buildExternalFactLink(a.name, wikiGoUrl(a.wiki_id))
        : document.createElement('span');
      if (!a.wiki_id) name.textContent = a.name;
      name.className = (name.className ? name.className + ' ' : '') + 'detail-award-name';
      row.appendChild(name);

      if (a.year) {
        const year = document.createElement('span');
        year.className = 'detail-award-year';
        year.textContent = a.year;
        row.appendChild(year);
      }

      col.appendChild(row);
    });

    grid.appendChild(col);
  };

  buildGroup(received,  'Won',       '🏆');
  buildGroup(nominated, 'Nominated', '🎖️');

  sec.appendChild(grid);
  return sec;
}

/** Suffix shown in brackets after a based-on name, per media type. */
const BASED_ON_TYPE_LABELS = { movie: 'movie', tv: 'TV show', game: 'game' };

/**
 * A row of linked source-material names ("Based On").
 * Each entry carries a `media_type`:
 *   · "movie" / "tv" / "game" → opens the in-app detail overlay through its
 *     `id` (TMDB id for movie & tv, IGDB id for game) — no new tab, and the
 *     type is shown in brackets ("The Last of Us (TV show)")
 *   · anything else (e.g. "wiki item") → links out to Wikipedia via wiki_id /
 *     wikidata_id, and plain text when it has neither
 */
function buildWikiArrayLinks(items) {
  const list = (items || []).filter(b => b && b.name);
  if (!list.length) return null;

  const wrap = document.createElement('span');
  wrap.className = 'detail-fact-links';

  list.forEach((b, i) => {
    if (i) {
      const sep = document.createElement('span');
      sep.className = 'detail-fact-sep';
      sep.textContent = '·';
      wrap.appendChild(sep);
    }

    const target = tmdbTargetOf(b);
    const wikiId = b.wiki_id || b.wikidata_id || null;

    if (target) {
      const a = document.createElement('a');
      a.href = detailHash(target.id, target.type);
      a.className = 'detail-fact-link';
      a.textContent = `${b.name} (${BASED_ON_TYPE_LABELS[target.type]})`;
      wrap.appendChild(a);
    } else if (wikiId) {
      wrap.appendChild(buildExternalFactLink(b.name, wikiGoUrl(wikiId)));
    } else {
      const span = document.createElement('span');
      span.textContent = b.name;
      wrap.appendChild(span);
    }
  });

  return wrap;
}

/**
 * Language list value — shows the first couple of languages and hides the rest
 * behind a toggle. English is prioritised when present. `value` is a string
 * when short enough, otherwise a node with the collapsed text + toggle button.
 */
function buildLanguageValue(items) {
  const langs = (items || []).filter(Boolean);
  if (!langs.length) return null;

  // English first, so it always survives the collapse
  const ordered = [...langs];
  const enIdx = ordered.findIndex(l => /^english$/i.test(l));
  if (enIdx > 0) {
    const [en] = ordered.splice(enIdx, 1);
    ordered.unshift(en);
  }

  const VISIBLE = 2;
  if (ordered.length <= VISIBLE) return ordered.join(', ');

  const wrap = document.createElement('span');
  wrap.className = 'detail-langs';

  const text = document.createElement('span');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'detail-langs-toggle';

  let expanded = false;
  const render = () => {
    text.textContent = (expanded ? ordered : ordered.slice(0, VISIBLE)).join(', ');
    toggle.textContent = expanded ? 'Show less' : `+${ordered.length - VISIBLE} more`;
    toggle.setAttribute('aria-expanded', String(expanded));
  };
  render();

  toggle.addEventListener('click', () => { expanded = !expanded; render(); });

  wrap.appendChild(text);
  wrap.appendChild(toggle);
  return wrap;
}

/**
 * A soft card grouping related facts under a short heading.
 * `facts` items: { label, value, wide } — `value` is a string or a DOM node.
 * Returns null when no fact carries data, so empty cards never render.
 */
function buildFactCard(title, facts) {
  const list = (facts || []).filter(f => f && f.value !== null && f.value !== undefined && f.value !== '');
  if (!list.length) return null;

  const card = document.createElement('div');
  card.className = 'detail-factcard';

  if (title) {
    const h = document.createElement('h4');
    h.className = 'detail-factcard-title';
    h.textContent = title;
    card.appendChild(h);
  }

  const grid = document.createElement('div');
  grid.className = 'detail-factcard-grid';

  list.forEach(f => {
    const item = document.createElement('div');
    item.className = 'detail-fact' + (f.wide ? ' detail-fact--wide' : '');

    if (f.label) {
      const label = document.createElement('span');
      label.className = 'detail-fact-label';
      label.textContent = f.label;
      item.appendChild(label);
    }

    const value = document.createElement(typeof f.value === 'string' ? 'span' : 'div');
    value.className = 'detail-fact-value';
    if (typeof f.value === 'string') value.textContent = f.value;
    else value.appendChild(f.value);

    item.appendChild(value);
    grid.appendChild(item);
  });

  card.appendChild(grid);
  return card;
}

/**
 * Highlighted call-out above the fact cards — the next episode (TV) or the
 * digital release (movies). `badge` is the timing/status pill, kept separate
 * from the `tags` row (episode type, etc.). Returns null when there's nothing.
 */
function buildAnchorCard(opts) {
  const card = document.createElement('div');
  card.className = 'detail-anchor' + (opts.tone ? ` detail-anchor--${opts.tone}` : '');

  if (opts.icon) {
    const icon = document.createElement('div');
    icon.className = 'detail-anchor-icon';
    icon.textContent = opts.icon;
    card.appendChild(icon);
  }

  const main = document.createElement('div');
  main.className = 'detail-anchor-main';

  const top = document.createElement('div');
  top.className = 'detail-anchor-top';

  const label = document.createElement('span');
  label.className = 'detail-anchor-label';
  label.textContent = opts.label;
  top.appendChild(label);

  if (opts.badge) {
    const badge = document.createElement('span');
    badge.className = 'detail-anchor-badge' + (opts.badgeTone ? ` detail-anchor-badge--${opts.badgeTone}` : '');
    badge.textContent = opts.badge;
    top.appendChild(badge);
  }
  main.appendChild(top);

  if (opts.title) {
    const title = document.createElement('div');
    title.className = 'detail-anchor-title';
    title.textContent = opts.title;
    main.appendChild(title);
  }

  const tags = (opts.tags || []).filter(Boolean);
  if (opts.sub || tags.length) {
    const sub = document.createElement('div');
    sub.className = 'detail-anchor-sub';

    if (opts.sub) {
      const date = document.createElement('span');
      date.className = 'detail-anchor-date';
      date.textContent = opts.sub;
      sub.appendChild(date);
    }

    tags.forEach(text => {
      const tag = document.createElement('span');
      tag.className = 'detail-anchor-tag';
      tag.textContent = text;
      sub.appendChild(tag);
    });

    main.appendChild(sub);
  }

  card.appendChild(main);
  return card;
}

/**
 * Top media band of the detail panel. Always rendered so the poster/headline
 * keeps its overlap — falls back to the blurred poster, then to a gradient.
 */
function buildDetailHeroMedia(d) {
  const band = document.createElement('div');
  if (d.backdrop_path) {
    band.className = 'detail-hero-backdrop';
    band.style.backgroundImage = `url(${TMDB_BACKDROP_BASE}${d.backdrop_path})`;
  } else if (d.poster_path) {
    band.className = 'detail-hero-backdrop detail-hero-backdrop--poster';
    band.style.backgroundImage = `url(${TMDB_POSTER_DETAIL}${d.poster_path})`;
  } else {
    band.className = 'detail-hero-backdrop detail-hero-backdrop--none';
  }
  return band;
}

// ─────────────────────────────────────────────────────────────
// TV detail overlay
// ─────────────────────────────────────────────────────────────

const TMDB_PROFILE_BASE = 'https://image.tmdb.org/t/p/w185';

async function fetchTVDetail(showId, tvmazeId, wikiDataId) {
  const { ok, data } = await apiPost('/info/tv', {
    password:   currentPassword,
    showId:     String(showId),
    tvmazeid:   tvmazeId ? String(tvmazeId) : undefined,
    wikiDataId: wikiDataId || undefined,
  });

  hide(detailLoading);

  if (!ok || data?.success === false) {
    showError(detailError, data?.message || 'Could not load TV details. Please try again.');
    return;
  }

  buildTVDetailContent(data);
  insertDetailActions(showId, 'tv');
  show(detailContent);
}

/** Strip HTML tags from TVMaze summary strings */
function stripHtml(str) {
  if (!str) return '';
  return str.replace(/<[^>]*>/g, '');
}

/** Determine the default season to show: currently airing or most recent */
function defaultSeason(episodes, status) {
  if (!episodes?.length) return 1;
  const seasons = [...new Set(episodes.map(e => e.season))].sort((a, b) => a - b);
  // If returning/airing, find the season with the most recent future or today episode
  const isActive = status && (status.toLowerCase().includes('return') || status.toLowerCase().includes('airing'));
  if (isActive) {
    const now = Date.now();
    // Find season whose latest episode is closest to now (could be past or upcoming)
    let bestSeason = seasons[seasons.length - 1];
    let bestDiff = Infinity;
    seasons.forEach(s => {
      const eps = episodes.filter(e => e.season === s);
      const latest = eps.reduce((best, e) => {
        const t = e.airstamp ? new Date(e.airstamp).getTime() : 0;
        return t > best ? t : best;
      }, 0);
      const diff = Math.abs(now - latest);
      if (diff < bestDiff) { bestDiff = diff; bestSeason = s; }
    });
    return bestSeason;
  }
  return seasons[seasons.length - 1];
}

function buildTVDetailContent(d) {
  detailContent.innerHTML = '';

  // Intl helpers
  const langNames   = new Intl.DisplayNames(['en'], { type: 'language' });
  const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const fullLang    = c => { try { return langNames.of(c); } catch { return c.toUpperCase(); } };
  const fullRegion  = c => { try { return regionNames.of(c); } catch { return c; } };
  const fmtDate     = str => {
    if (!str) return null;
    try { return new Date(`${str}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' }); }
    catch { return str; }
  };
  const fmtStamp = str => {
    if (!str) return null;
    try {
      const dt = new Date(str);
      if (isNaN(dt)) return str;
      const date = dt.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
      const time = dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      return `${date} ${time}`;
    }
    catch { return str; }
  };

  // ── Hero media band (always rendered) ─────────────────────
  detailContent.appendChild(buildDetailHeroMedia(d));

  // ── Hero ──────────────────────────────────────────────────
  const hero = document.createElement('div');
  hero.className = 'detail-hero';

  const posterWrap = document.createElement('div');
  posterWrap.className = 'detail-poster-wrap';
  if (d.poster_path) {
    const img = document.createElement('img');
    img.src = `${TMDB_POSTER_DETAIL}${d.poster_path}`;
    img.alt = d.title;
    img.className = 'detail-poster';
    img.loading = 'eager';
    posterWrap.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'detail-poster-placeholder';
    ph.textContent = 'No image';
    posterWrap.appendChild(ph);
  }
  hero.appendChild(posterWrap);

  const headline = document.createElement('div');
  headline.className = 'detail-headline';

  const titleEl = document.createElement('h2');
  titleEl.className = 'detail-title';
  titleEl.textContent = d.title;
  headline.appendChild(titleEl);

  if (d.tagline) {
    const tagEl = document.createElement('p');
    tagEl.className = 'detail-tagline';
    tagEl.textContent = `"${d.tagline}"`;
    headline.appendChild(tagEl);
  }

  if (d.genres?.length) {
    const genreWrap = document.createElement('div');
    genreWrap.className = 'detail-genres';
    d.genres.forEach(g => {
      const tag = document.createElement('span');
      tag.className = 'genre-tag';
      tag.textContent = g.name;
      genreWrap.appendChild(tag);
    });
    headline.appendChild(genreWrap);
  }

  // External links
  const linksRow = document.createElement('div');
  linksRow.className = 'detail-links';
  if (d.imdb_id) {
    const a = document.createElement('a');
    a.href = `https://www.imdb.com/title/${d.imdb_id}/parentalguide/`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Parents guide';
    linksRow.appendChild(a);
  }
  if (d.id) {
    const a = document.createElement('a');
    a.href = `https://www.themoviedb.org/tv/${d.id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'TMDB';
    linksRow.appendChild(a);
  }
  if (d.homepage) {
    const a = document.createElement('a');
    a.href = d.homepage; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Official Site';
    linksRow.appendChild(a);
  }
  if (d.trakt) {
    const a = document.createElement('a');
    a.href = d.trakt; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Trakt';
    linksRow.appendChild(a);
  }
  if (d.imdb_id) {
    const a = document.createElement('a');
    a.href = `https://www.imdb.com/title/${d.imdb_id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'IMDb';
    linksRow.appendChild(a);
  }
  if (d.tvdb_id) {
    const a = document.createElement('a');
    a.href = `https://www.thetvdb.com/?tab=series&id=${d.tvdb_id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'TVDB';
    linksRow.appendChild(a);
  }
  if (d.tvmaze_id) {
    const a = document.createElement('a');
    a.href = `https://www.tvmaze.com/shows/${d.tvmaze_id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'TVmaze';
    linksRow.appendChild(a);
  }
  if (d.wikidata_id) {
    const a = document.createElement('a');
    a.href = `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/${d.wikidata_id}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Wikipedia';
    linksRow.appendChild(a);
  }
  if (d.disney_plus) {
    const a = document.createElement('a');
    a.href = d.disney_plus; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Disney+';
    linksRow.appendChild(a);
  }
  if (d.netflix) {
    const a = document.createElement('a');
    a.href = d.netflix; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Netflix';
    linksRow.appendChild(a);
  }
  if (d.stremio_link) {
    const a = document.createElement('a');
    a.href = d.stremio_link; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = 'Stremio';
    linksRow.appendChild(a);
  }
  if (linksRow.children.length) headline.appendChild(linksRow);

  hero.appendChild(headline);
  detailContent.appendChild(hero);

  // ── Body ──────────────────────────────────────────────────
  const body = document.createElement('div');
  body.className = 'detail-body';

  // Facts — grouped soft cards, anchored by the next-episode call-out
  const rtVal = typeof d.runtime === 'number' && d.runtime > 0 ? d.runtime : null;
  const airsStr = formatAirs(d.airs);

  const factsWrap = document.createElement('div');
  factsWrap.className = 'detail-facts';

  // Earliest still-upcoming episode — not just the first one in list order
  const nextEp = (d.episodes || [])
    .filter(e => e.airstamp && new Date(e.airstamp) > new Date())
    .sort((a, b) => new Date(a.airstamp) - new Date(b.airstamp))[0];
  if (nextEp) {
    const epDate    = new Date(nextEp.airstamp);
    const epCode    = `S${String(nextEp.season).padStart(2,'0')}E${String(nextEp.number ?? '?').padStart(2,'0')}`;
    const epDateStr = epDate.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
    const epTimeStr = epDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const epDay     = epDate.toLocaleDateString('en-US', { weekday: 'long' }); // always English
    factsWrap.appendChild(buildAnchorCard({
      icon: '▶', tone: 'next',
      label: 'Next Episode',
      badge: relativeDayLabel(epDate), badgeTone: 'next',
      title: `${epCode}${nextEp.name ? ` — ${nextEp.name}` : ''}`,
      sub: `${epDateStr}, ${epDay} at ${epTimeStr}`,
      tags: nextEp.type ? [titleCaseWords(nextEp.type)] : [],
    }));
  } else if (d.next_air_date) {
    const epDate = new Date(`${d.next_air_date}T00:00:00`);
    factsWrap.appendChild(buildAnchorCard({
      icon: '▶', tone: 'next',
      label: 'Next Episode',
      badge: isNaN(epDate) ? null : relativeDayLabel(epDate), badgeTone: 'next',
      title: 'Airdate announced',
      sub: fmtDate(d.next_air_date),
    }));
  }

  const tvSourceFacts = [
    { label: 'Universe',  value: buildWikiValue(d.universe?.name, d.universe?.wiki_id || d.universe?.wikidata_id) },
    { label: 'Franchise', value: (d.main_franchises?.[0]?.name && !d.previous && !d.following)
        ? buildWikiValue(d.main_franchises[0].name, d.main_franchises[0].wiki_id || d.main_franchises[0].wikidata_id)
        : null },
    { label: 'Based On',  value: buildWikiArrayLinks(d.based_on), wide: true },
    { label: 'Set In',        value: buildWikiArrayLinks(d.set_in_periods), wide: true },
    { label: 'Story Set In (time)',        value: buildWikiArrayLinks(d.time_indexes), wide: true },
    { label: 'Story Set In (countries)',        value: buildWikiArrayLinks(d.narrative_countries), wide: true },
    { label: 'Story Set In',        value: buildWikiArrayLinks(d.narrative_locations), wide: true },
  ];

  [
    buildFactCard('Series Overview', [
      { label: 'Status',        value: d.status },
      { label: 'Ending',        value: d.ending ? buildSpoilerText(d.ending, 'detail-fact-spoiler') : null },
      { label: 'Type',          value: d.type },
      { label: 'Age Rating',    value: d.age_rating },
      { label: 'Aspect Ratio',        value: buildWikiArrayLinks(d.aspect_ratios)},
      { label: 'Film Formats',        value: buildWikiArrayLinks(d.film_formats)},
      { label: 'Colors',        value: buildWikiText(d.colors)},
      { label: 'Popularity',    value: Number(d.popularity).toFixed(4) },
    ]),
    buildFactCard('Runtime & Scale', [
      { label: 'Seasons',       value: d.number_of_seasons  > 0 ? String(d.number_of_seasons)  : null },
      { label: 'Episodes',      value: d.number_of_episodes > 0 ? String(d.number_of_episodes) : null },
      { label: 'Ep. Runtime',   value: fmtRuntimeMins(rtVal) },
      { label: 'Total Runtime', value: fmtRuntimeMins(d.total_runtime) },
    ]),
    buildFactCard('Broadcast', [
      { label: 'First Aired', value: fmtDate(d.release_date) },
      { label: 'Last Aired',  value: fmtDate(d.last_air_date) },
      { label: 'Airs',        value: airsStr },
    ]),
    buildFactCard('Production', [
      { label: 'Studio',    value: d.production_companies?.[0]?.name },
      { label: 'Network',   value: d.network },
      { label: 'Country',   value: d.origin_country?.length ? d.origin_country.map(fullRegion).join(', ') : null },
      { label: 'Language',  value: d.original_language ? fullLang(d.original_language) : null },
      { label: 'Filmed In (countries)', value: buildWikiArrayLinks(d.filming_countries), wide: true },
      { label: 'Filmed In', value: buildWikiArrayLinks(d.filming_locations), wide: true },
      { label: 'Budget',    value: d.budget  > 0 ? `$${(d.budget).toLocaleString('en-US')}`  : null },
      { label: 'Revenue',   value: d.revenue > 0 ? `$${(d.revenue).toLocaleString('en-US')}` : null },
    ]),
    buildFactCard('Universe & Source', tvSourceFacts),
    buildFactCard('Setting & Context', [
      { label: 'Story Setting', value: buildWikiArrayLinks(d.set_in_environments), wide: true },
      { label: 'Story Events', value: buildWikiArrayLinks(d.set_during_recurring_event), wide: true },
    ]),
  ].forEach(card => { if (card) factsWrap.appendChild(card); });

  if (factsWrap.children.length) body.appendChild(factsWrap);

  // Overview
  if (d.overview) {
    const sec = detailSection('Overview');
    sec.appendChild(buildSpoilerText(d.overview, 'detail-overview'));
    body.appendChild(sec);
  }
  
    // Episodes — merged with seasons_data (season cards act as the selector)
  const epSeasons = [...new Set((d.episodes || []).map(e => e.season))].sort((a, b) => a - b);
  const seasonsData = (Array.isArray(d.seasons_data) ? d.seasons_data : [])
    .filter(s => s && s.number !== undefined && s.number !== null);

  if (d.episodes?.length || seasonsData.length) {
    const sec = detailSection('Episodes');

    const seasonByNumber = new Map(seasonsData.map(s => [Number(s.number), s]));
    const seasonNumbers  = seasonsData.length ? seasonsData.map(s => Number(s.number)) : epSeasons;
    const def            = defaultSeason(d.episodes, d.status);
    const activeSeason   = seasonNumbers.includes(def) ? def : seasonNumbers[0];

    // Used as the thumbnail for episodes without their own image
    const epFallback = d.backdrop_path
      ? `${TMDB_BACKDROP_BASE}${d.backdrop_path}`
      : (d.poster_path ? `${TMDB_POSTER_DETAIL}${d.poster_path}` : null);

    // Normalise a possibly protocol-less image url from seasons_data
    const seasonImg = raw => {
      const u = Array.isArray(raw) ? raw[0] : raw;
      if (!u) return null;
      return /^https?:\/\//i.test(u) ? u : `https://${String(u).replace(/^\/+/, '')}`;
    };

    // Season meta — collapsed by default to just the title + rating line
    const seasonMeta = document.createElement('div');
    seasonMeta.className = 'detail-season-meta detail-season-meta--collapsed';
    let seasonMetaOpen = false;
    let spoilersRevealed = false;

    const renderSeasonMeta = season => {
      seasonMeta.innerHTML = '';
      seasonMeta.classList.toggle('detail-season-meta--collapsed', !seasonMetaOpen);
      if (!season) return;

      const head = document.createElement('div');
      head.className = 'detail-season-meta-head';
      head.tabIndex = 0;
      head.setAttribute('role', 'button');

      const titleEl = document.createElement('div');
      titleEl.className = 'detail-season-meta-title';
      titleEl.textContent = season.title
        ? `Season ${season.number} — ${season.title}`
        : `Season ${season.number}`;
      head.appendChild(titleEl);

      if (season.rating !== undefined && season.rating !== null) {
        const rating = document.createElement('span');
        rating.className = 'detail-season-meta-rating';
        rating.textContent = `★ ${fmtRating(season.rating)}`;
        head.appendChild(rating);
      }

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'detail-season-meta-toggle';
      toggle.setAttribute('aria-expanded', String(seasonMetaOpen));
      toggle.setAttribute('aria-label', `${seasonMetaOpen ? 'Collapse' : 'Expand'} season details`);
      toggle.textContent = seasonMetaOpen ? '▴' : '▾';
      head.appendChild(toggle);

      const toggleOpen = () => { seasonMetaOpen = !seasonMetaOpen; renderSeasonMeta(season); };
      head.addEventListener('click', toggleOpen);
      head.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleOpen(); }
      });
      seasonMeta.appendChild(head);

      // Body — hidden while collapsed
      const bodyEl = document.createElement('div');
      bodyEl.className = 'detail-season-meta-body';

      const facts = [];
      if (season.aired_episodes !== undefined && season.aired_episodes !== null) {
        facts.push({
          label: 'Aired',
          value: (season.episode_count !== undefined && season.episode_count !== null)
            ? `${season.aired_episodes}/${season.episode_count} episodes`
            : `${season.aired_episodes} episodes`,
        });
      }
      if (season.first_aired)   facts.push({ label: 'First aired',   value: fmtStamp(season.first_aired) });
      if (season.network)       facts.push({ label: 'Network',       value: season.network });
      if (season.total_runtime) facts.push({ label: 'Total runtime', value: fmtRuntimeMins(season.total_runtime) });
      if (facts.length) {
        const meta = document.createElement('div');
        meta.className = 'detail-season-meta-facts';
        facts.forEach(f => {
          const item = document.createElement('div');
          item.className = 'detail-season-fact';

          const label = document.createElement('span');
          label.className = 'detail-season-fact-label';
          label.textContent = f.label;

          const value = document.createElement('span');
          value.className = 'detail-season-fact-value';
          value.textContent = f.value;

          item.appendChild(label);
          item.appendChild(value);
          meta.appendChild(item);
        });
        bodyEl.appendChild(meta);
      }

      if (season.overview) {
        bodyEl.appendChild(buildSpoilerText(season.overview, 'detail-season-meta-overview'));
      }

      // Platform links for the season
      const ids  = season.ids || {};
      const linkRow = document.createElement('div');
      linkRow.className = 'detail-season-meta-links';
      const addLink = (label, url) => {
        const a = document.createElement('a');
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.className = 'detail-ext-link'; a.textContent = label;
        linkRow.appendChild(a);
      };
      if (d.id)    addLink('TMDB',  `https://www.themoviedb.org/tv/${d.id}/season/${season.number}`);
      if (ids.trakt) addLink('Trakt', `https://trakt.tv/seasons/${ids.trakt}`);
      if (ids.tvdb)  addLink('TVDB',  `https://www.thetvdb.com/?tab=season&id=${ids.tvdb}`);
      if (linkRow.children.length) bodyEl.appendChild(linkRow);

      seasonMeta.appendChild(bodyEl);

      // Keep an already-revealed season summary un-blurred across re-renders
      if (spoilersRevealed) revealAllSpoilers(seasonMeta);
    };

    // "Reveal all spoilers" sits at the very top of the section
    const episodeGrid = document.createElement('div');
    episodeGrid.className = 'detail-episode-grid';
    const seasonCards = [];

    const actions = document.createElement('div');
    actions.className = 'detail-ep-actions';
    const revealAllBtn = document.createElement('button');
    revealAllBtn.type = 'button';
    revealAllBtn.className = 'btn btn-secondary detail-ep-reveal-all';
    revealAllBtn.textContent = 'Reveal all spoilers';
    revealAllBtn.addEventListener('click', () => {
      spoilersRevealed = true;
      revealAllSpoilers(sec);
      seasonCards.forEach(c => c.classList.add('detail-season-card--revealed'));
    });
    actions.appendChild(revealAllBtn);
    sec.appendChild(actions);

    const renderGrid = number => {
      renderEpisodes(episodeGrid, d.episodes || [], number, fmtStamp, epFallback, d.id);
      if (spoilersRevealed) revealAllSpoilers(episodeGrid);
    };
    renderGrid(activeSeason);
    renderSeasonMeta(seasonByNumber.get(activeSeason) || null);

    const selectSeason = number => {
      renderGrid(number);
      renderSeasonMeta(seasonByNumber.get(number) || null);
      seasonCards.forEach(c => c.classList.toggle('detail-season-card--active', Number(c.dataset.season) === number));
    };

    // Season selector — season cards when we have metadata, pills otherwise
    if (seasonsData.length) {
      const cards = document.createElement('div');
      cards.className = 'detail-season-cards';
      seasonNumbers.forEach(num => {
        const s = seasonByNumber.get(num) || {};

        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'detail-season-card' + (num === activeSeason ? ' detail-season-card--active' : '');
        card.dataset.season = num;

        const thumb = seasonImg(s.images?.poster) || seasonImg(s.images?.thumb);
        if (thumb) {
          const img = document.createElement('img');
          img.className = 'detail-season-card-img detail-season-card-img--spoiler';
          img.src = thumb;
          img.alt = `Season ${num}`;
          img.loading = 'lazy';
          img.onerror = () => img.remove();
          // Tapping the poster reveals it and still switches to that season
          img.addEventListener('click', () => {
            card.classList.add('detail-season-card--revealed');
          });
          card.appendChild(img);
        }

        const name = document.createElement('span');
        name.className = 'detail-season-card-name';
        name.textContent = (s.title && s.title !== `Season ${num}`) ? `${num} · ${s.title}` : `Season ${num}`;
        card.appendChild(name);

        if (s.episode_count !== undefined && s.episode_count !== null) {
          const count = document.createElement('span');
          count.className = 'detail-season-card-count';
          count.textContent = `${s.aired_episodes ?? 0}/${s.episode_count}`;
          card.appendChild(count);
        }

        // Selecting only switches the grid — the poster stays blurred until tapped
        card.addEventListener('click', () => selectSeason(num));
        seasonCards.push(card);
        cards.appendChild(card);
      });
      sec.appendChild(cards);
    } else {
      const seasonNav = document.createElement('div');
      seasonNav.className = 'detail-season-nav';
      const seasonLabel = document.createElement('span');
      seasonLabel.className = 'detail-season-label';
      seasonLabel.textContent = 'Season:';
      seasonNav.appendChild(seasonLabel);
      const pillGroup = document.createElement('div');
      pillGroup.className = 'detail-season-pills';
      seasonNumbers.forEach(s => {
        const btn = document.createElement('button');
        btn.className = `pill${s === activeSeason ? ' active' : ''}`;
        btn.textContent = s;
        btn.addEventListener('click', () => {
          pillGroup.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
          btn.classList.add('active');
          selectSeason(s);
        });
        pillGroup.appendChild(btn);
      });
      seasonNav.appendChild(pillGroup);
      sec.appendChild(seasonNav);
    }

    // Order: episode grid, then the (collapsed) season info card below it
    sec.appendChild(episodeGrid);
    sec.appendChild(seasonMeta);

    body.appendChild(sec);
  }

  // Ratings — external scores (Metacritic, Rotten Tomatoes, …) + Sentiments + Awards
  const scoresSec = buildScoresSection(d);
  if (scoresSec) body.appendChild(scoresSec);

  // Series & Franchises — grouped together right after ratings
  const sagaSec = buildSeriesFranchiseSection(d);
  if (sagaSec) body.appendChild(sagaSec);



  // Trailers / teasers — scrollable row
  const tvVideosSec = buildVideosSection(d);
  if (tvVideosSec) body.appendChild(tvVideosSec);

  // Directors + Cast
  const tvCastSec = buildCastDirectorsSection(d);
  if (tvCastSec) body.appendChild(tvCastSec);

  // Watch providers
  if (d.watch_providers && Object.keys(d.watch_providers).length) {
    const sec = detailSection('Where to Watch', buildJustWatchCredit());
    const countries = Object.keys(d.watch_providers);
    const sorted = ['US', ...countries.filter(c => c !== 'US')];
    sorted.forEach(cc => {
      const pData = d.watch_providers[cc];
      if (!pData) return;
      const countryBlock = document.createElement('div');
      countryBlock.className = 'detail-provider-country';
      const countryLabel = document.createElement('div');
      countryLabel.className = 'detail-provider-label';
      countryLabel.textContent = fullRegion(cc);
      countryBlock.appendChild(countryLabel);
      ['flatrate', 'rent', 'buy'].forEach(type => {
        if (!pData[type]?.length) return;
        const typeLabel = document.createElement('span');
        typeLabel.className = 'detail-provider-type';
        typeLabel.textContent = type === 'flatrate' ? 'Stream' : type.charAt(0).toUpperCase() + type.slice(1);
        countryBlock.appendChild(typeLabel);
        const logoRow = document.createElement('div');
        logoRow.className = 'detail-provider-logos';
        [...pData[type]].sort((a,b) => (a.display_priority||0)-(b.display_priority||0)).forEach(p => {
          const a = document.createElement('a');
          a.href = pData.link || '#'; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = p.provider_name;
          if (p.logo_path) {
            const img = document.createElement('img');
            img.src = `${TMDB_LOGO_BASE}${p.logo_path}`; img.alt = p.provider_name;
            img.className = 'detail-provider-logo'; img.loading = 'lazy';
            a.appendChild(img);
          } else { a.textContent = p.provider_name; a.className += ' detail-provider-text'; }
          logoRow.appendChild(a);
        });
        countryBlock.appendChild(logoRow);
      });
      sec.appendChild(countryBlock);
    });
    body.appendChild(sec);
  }



  // Keywords
  if (d.keywords?.length) {
    const sec = detailSection('Keywords');
    const wrap = document.createElement('div');
    wrap.className = 'detail-keywords';
    d.keywords.forEach(k => {
      const tag = document.createElement('span');
      tag.className = 'detail-keyword-tag';
      tag.textContent = k.name;
      wrap.appendChild(tag);
    });
    sec.appendChild(wrap);
    body.appendChild(sec);
  }

  detailContent.appendChild(body);
}

/** Render episode cards for a given season into the container. Pure client-side — no API call. */
function renderEpisodes(container, allEpisodes, season, fmtStamp, fallbackImg, showId) {
  container.innerHTML = '';
  const eps = allEpisodes.filter(e => e.season === season);
  eps.forEach(ep => {
    const card = document.createElement('div');
    card.className = 'detail-episode-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    // Thumbnail — starts blurred (spoiler guard); the first tap just reveals it
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'detail-ep-thumb-wrap detail-ep-thumb-wrap--spoiler';
    if (ep.image?.medium) {
      const img = document.createElement('img');
      img.src = ep.image.medium;
      img.alt = ep.name;
      img.className = 'detail-ep-thumb';
      img.loading = 'lazy';
      img.onerror = () => { img.replaceWith(makeThumbnailPlaceholder(fallbackImg)); };
      thumbWrap.appendChild(img);
    } else {
      thumbWrap.appendChild(makeThumbnailPlaceholder(fallbackImg));
    }
    thumbWrap.addEventListener('click', e => {
      // Blurred → reveal only; already revealed → let the tap open the overlay
      if (thumbWrap.classList.contains('detail-ep-thumb-wrap--spoiler')) {
        e.stopPropagation();
        thumbWrap.classList.remove('detail-ep-thumb-wrap--spoiler');
      }
    });
    card.appendChild(thumbWrap);

    // Info
    const info = document.createElement('div');
    info.className = 'detail-ep-info';

    const epHead = document.createElement('div');
    epHead.className = 'detail-ep-head';

    const epLabel = document.createElement('div');
    epLabel.className = 'detail-ep-label';
    epLabel.textContent = `S${String(ep.season).padStart(2,'0')}E${String(ep.number ?? '?').padStart(2,'0')}`;
    epHead.appendChild(epLabel);

    if (ep.type) {
      const epType = document.createElement('span');
      epType.className = 'detail-ep-type';
      epType.textContent = titleCaseWords(ep.type);
      epHead.appendChild(epType);
    }
    info.appendChild(epHead);

    const epName = document.createElement('div');
    epName.className = 'detail-ep-name';
    epName.textContent = ep.name;
    info.appendChild(epName);

    const epMeta = document.createElement('div');
    epMeta.className = 'detail-ep-meta';
    const metaParts = [];
    if (ep.airstamp) metaParts.push(fmtStamp(ep.airstamp));
    if (ep.runtime)  metaParts.push(`${ep.runtime}m`);
    if (ep.rating?.average) metaParts.push(`★ ${fmtRating(ep.rating.average)}`);
    epMeta.textContent = metaParts.join('  ·  ');
    info.appendChild(epMeta);

    // Summary stays blurred until revealed (per-episode, or all at once)
    if (ep.summary) {
      const summaryEl = buildSpoilerText(stripHtml(ep.summary), 'detail-ep-summary');
      // Revealing the summary shouldn't also open the overlay
      summaryEl.addEventListener('click', e => e.stopPropagation());
      info.appendChild(summaryEl);
    }

    card.appendChild(info);

    // Clicking the card opens the full episode info (details + links)
    const openEp = () => openEpisodeOverlay(ep, {
      season, showId, fallbackImg, fmtStamp,
      blurred: thumbWrap.classList.contains('detail-ep-thumb-wrap--spoiler'),
    });
    card.addEventListener('click', openEp);
    card.addEventListener('keydown', e => {
      if (e.target !== card) return;
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      openEp();
    });

    container.appendChild(card);
  });
}

function makeThumbnailPlaceholder(fallbackImg) {
  const div = document.createElement('div');
  div.className = 'detail-ep-thumb-placeholder';
  if (fallbackImg) {
    div.classList.add('detail-ep-thumb-placeholder--fallback');
    div.style.backgroundImage = `url(${fallbackImg})`;
  }
  return div;
}

// ─────────────────────────────────────────────────────────────
// Game detail overlay (IGDB-backed)
// ─────────────────────────────────────────────────────────────

const IGDB_BACKDROP_BASE = 'https://images.igdb.com/igdb/image/upload/t_1080p/';
const IGDB_LOGO_BASE     = 'https://images.igdb.com/igdb/image/upload/t_logo_med/';

/** A relation-group cover entry (bundles, dlcs, expansions, ports, remakes, remasters). */
function gameCoverCard(entry, fmtDate) {
  const card = document.createElement('div');
  card.className = 'detail-rel-card';

  const coverWrap = document.createElement('div');
  coverWrap.className = 'detail-rel-cover-wrap';
  if (entry.cover) {
    const img = document.createElement('img');
    img.src = `${IGDB_BASE}${entry.cover}.webp`;
    img.alt = entry.name || '';
    img.className = 'detail-rel-cover';
    img.loading = 'lazy';
    img.onerror = () => img.replaceWith(makeGamePlaceholder('detail-rel-cover-placeholder'));
    coverWrap.appendChild(img);
  } else {
    coverWrap.appendChild(makeGamePlaceholder('detail-rel-cover-placeholder'));
  }
  card.appendChild(coverWrap);

  const name = document.createElement('div');
  name.className = 'detail-rel-name';
  name.textContent = entry.name || 'Untitled';
  card.appendChild(name);

  const date = fmtDate(entry.first_release_date);
  if (date) {
    const dateEl = document.createElement('div');
    dateEl.className = 'detail-rel-date';
    dateEl.textContent = date;
    card.appendChild(dateEl);
  }

  return card;
}

/** Generic empty-image placeholder for the game page. */
function makeGamePlaceholder(cls) {
  const div = document.createElement('div');
  div.className = cls;
  return div;
}

/** Horizontal scrollable row of game relation covers. */
function buildGameRelationSection(title, items, fmtDate) {
  if (!items?.length) return null;
  const sec = detailSection(title);
  const row = document.createElement('div');
  row.className = 'detail-rel-grid';
  items.forEach(it => row.appendChild(gameCoverCard(it, fmtDate)));
  sec.appendChild(row);
  return sec;
}

/** Chips built from an array of {name} objects or plain strings. */
function buildGameChips(items, chipClass = 'detail-keyword-tag') {
  const wrap = document.createElement('div');
  wrap.className = 'detail-keywords';
  items.forEach(raw => {
    const label = typeof raw === 'string' ? raw : raw?.name;
    if (!label) return;
    const tag = document.createElement('span');
    tag.className = chipClass;
    tag.textContent = label;
    wrap.appendChild(tag);
  });
  return wrap;
}

async function fetchGameDetail(gameId) {
  const { ok, data } = await apiPost('/info/game', {
    password: currentPassword,
    gameid:   String(gameId),
  });

  hide(detailLoading);

  if (!ok || data?.success === false) {
    showError(detailError, data?.message || 'Could not load game details. Please try again.');
    return;
  }

  buildGameDetailContent(data);
  insertDetailActions(gameId, 'game');
  show(detailContent);
}

function buildGameDetailContent(d) {
  detailContent.innerHTML = '';

  const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const fullRegion  = c => { try { return regionNames.of(c); } catch { return c; } };
  const fmtDate     = str => {
    if (!str) return null;
    try { return new Date(`${str}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' }); }
    catch { return str; }
  };
  const fmtDuration = sec => {
    if (!sec || sec <= 0) return null;
    const totalMin = Math.round(sec / 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h && m) return `${h}h ${m}m`;
    return h ? `${h}h` : `${m}m`;
  };

  // ── Hero media band (IGDB backdrop → blurred cover → gradient) ──
  const band = document.createElement('div');
  if (d.backdrop_path) {
    band.className = 'detail-hero-backdrop';
    band.style.backgroundImage = `url(${IGDB_BACKDROP_BASE}${d.backdrop_path}.webp)`;
  } else if (d.poster_path) {
    band.className = 'detail-hero-backdrop detail-hero-backdrop--poster';
    band.style.backgroundImage = `url(${IGDB_BASE}${d.poster_path}.webp)`;
  } else {
    band.className = 'detail-hero-backdrop detail-hero-backdrop--none';
  }
  detailContent.appendChild(band);

  // ── Hero: cover + headline ──
  const hero = document.createElement('div');
  hero.className = 'detail-hero';

  const posterWrap = document.createElement('div');
  posterWrap.className = 'detail-poster-wrap';
  if (d.poster_path) {
    const img = document.createElement('img');
    img.src = `${IGDB_BASE}${d.poster_path}.webp`;
    img.alt = d.title;
    img.className = 'detail-poster';
    img.loading = 'eager';
    posterWrap.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'detail-poster-placeholder';
    ph.textContent = 'No image';
    posterWrap.appendChild(ph);
  }
  hero.appendChild(posterWrap);

  const headline = document.createElement('div');
  headline.className = 'detail-headline';

  const titleEl = document.createElement('h2');
  titleEl.className = 'detail-title';
  titleEl.textContent = d.title;
  headline.appendChild(titleEl);

  if (d.tagline) {
    const tagEl = document.createElement('p');
    tagEl.className = 'detail-tagline';
    tagEl.textContent = `"${d.tagline}"`;
    headline.appendChild(tagEl);
  }

  // Genres, modes & perspectives — matches the movie/TV headline, one row
  const tagRow = document.createElement('div');
  tagRow.className = 'detail-genres';
  (d.genres || []).forEach(g => {
    if (!g?.name) return;
    const tag = document.createElement('span');
    tag.className = 'genre-tag';
    tag.textContent = g.name;
    tagRow.appendChild(tag);
  });
  [...(d.player_perspectives || []), ...(d.game_modes || [])].forEach(raw => {
    const label = typeof raw === 'string' ? raw : raw?.name;
    if (!label) return;
    const tag = document.createElement('span');
    tag.className = 'genre-tag';
    tag.textContent = label;
    tagRow.appendChild(tag);
  });
  if (tagRow.children.length) headline.appendChild(tagRow);

  // External links — Official Site, IGDB, then the game's own links
  const linksRow = document.createElement('div');
  linksRow.className = 'detail-links';
  const addExtLink = (href, label) => {
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.className = 'detail-ext-link'; a.textContent = label;
    linksRow.appendChild(a);
  };
  if (d.homepage) addExtLink(d.homepage, 'Official Site');
  if (d.igdb_url) addExtLink(d.igdb_url, 'IGDB');
  (d.links || []).forEach(l => {
    if (!l?.name || !l?.url) return;
    // IGDB labels Twitter as "Twitter" — display it as "X"
    addExtLink(l.url, l.name === 'Twitter' ? 'X' : l.name);
  });
  if (linksRow.children.length) headline.appendChild(linksRow);

  hero.appendChild(headline);
  detailContent.appendChild(hero);

  // ── Body ──
  const body = document.createElement('div');
  body.className = 'detail-body';

  // Facts — grouped soft cards
  const languages = Array.isArray(d.original_language) ? d.original_language : [];
  const engines   = (d.game_engines || []).map(e => e?.name).filter(Boolean);
  const factsWrap = document.createElement('div');
  factsWrap.className = 'detail-facts';

  // Franchise — linked entries, joined into one value
  const franchiseWrap = document.createElement('span');
  franchiseWrap.className = 'detail-fact-links';
  (d.franchise || []).filter(f => f?.name).forEach((f, i) => {
    if (i) {
      const sep = document.createElement('span');
      sep.className = 'detail-fact-sep';
      sep.textContent = '·';
      franchiseWrap.appendChild(sep);
    }
    franchiseWrap.appendChild(f.url
      ? buildExternalFactLink(f.name, f.url)
      : document.createTextNode(f.name));
  });

  // Age ratings — organisation + rating pills
  const ageRatingsWrap = document.createElement('div');
  ageRatingsWrap.className = 'detail-ageratings';
  (d.age_ratings || []).forEach(ar => {
    if (!ar?.organization && !ar?.rating) return;
    const pill = document.createElement('span');
    pill.className = 'detail-agerating';
    const org = document.createElement('span');
    org.className = 'detail-agerating-org';
    org.textContent = ar.organization || '';
    const val = document.createElement('span');
    val.className = 'detail-agerating-val';
    val.textContent = ar.rating || '';
    pill.appendChild(org);
    pill.appendChild(val);
    ageRatingsWrap.appendChild(pill);
  });

  // Platforms — logo + abbreviation chips
  const platformsWrap = document.createElement('div');
  platformsWrap.className = 'detail-platform-row';
  (d.platforms || []).forEach(p => {
    const chip = document.createElement('span');
    chip.className = 'detail-platform-chip';
    if (p.platform_logo) {
      const img = document.createElement('img');
      img.src = `${IGDB_LOGO_BASE}${p.platform_logo}.webp`;
      img.alt = p.abbreviation || '';
      img.className = 'detail-platform-logo';
      img.loading = 'lazy';
      img.onerror = () => img.remove();
      chip.appendChild(img);
    }
    const label = document.createElement('span');
    label.textContent = p.abbreviation || '';
    chip.appendChild(label);
    platformsWrap.appendChild(chip);
  });

  [
    buildFactCard('Score', [
      { value: buildScoreValue(d.vote_average, d.vote_count), wide: true },
    ]),
    buildFactCard('Release & Status', [
      { label: 'Release Date', value: fmtDate(d.release_date) },
      { label: 'Status',       value: d.status },
      { label: 'Game Type',    value: d.game_type },
      { label: 'Engines',      value: engines.length ? engines.join(', ') : null },
    ]),
    buildFactCard('Origin & Languages', [
      { label: 'Country',   value: d.origin_country?.length ? d.origin_country.map(fullRegion).join(', ') : null },
      { label: 'Languages', value: buildLanguageValue(languages) },
    ]),
    buildFactCard('Franchise', [
      { label: 'Part of', value: franchiseWrap.children.length ? franchiseWrap : null, wide: true },
    ]),
    buildFactCard('Time to Beat', [
      { label: 'Normally',   value: fmtDuration(d.time_to_beat?.normally) },
      { label: 'Hastily',    value: fmtDuration(d.time_to_beat?.hastily) },
      { label: 'Completely', value: fmtDuration(d.time_to_beat?.completely) },
    ]),
    buildFactCard('Age Ratings', [
      { value: ageRatingsWrap.children.length ? ageRatingsWrap : null, wide: true },
    ]),
    buildFactCard('Platforms', [
      { value: platformsWrap.children.length ? platformsWrap : null, wide: true },
    ]),
  ].forEach(card => { if (card) factsWrap.appendChild(card); });

  if (factsWrap.children.length) body.appendChild(factsWrap);

  // Overview
  if (d.overview) {
    const sec = detailSection('Overview');
    sec.appendChild(buildSpoilerText(d.overview, 'detail-overview'));
    body.appendChild(sec);
  }

  // Storyline — blurred until revealed to avoid spoilers
  if (d.storyline) {
    const sec = detailSection('Storyline');
    sec.appendChild(buildSpoilerText(d.storyline, 'detail-overview'));
    body.appendChild(sec);
  }

  // Parent game — the game's own series entry, kept up top like movie/TV relations
  if (d.parent_game?.name) {
    const sec = detailSection('Parent Game');
    const wrap = document.createElement('div');
    wrap.className = 'detail-parent-wrap';

    const row = document.createElement('div');
    row.className = 'detail-rel-grid';
    row.appendChild(gameCoverCard({
      cover: d.parent_game.cover?.image_id,
      name:  d.parent_game.name,
    }, fmtDate));
    wrap.appendChild(row);

    const actions = document.createElement('div');
    actions.className = 'detail-parent-actions';

    const addBtn = document.createElement('button');
    addBtn.className = 'btn btn-add';
    addBtn.innerHTML = `<span class="btn-text">+ Add</span><span class="btn-spinner spinner hidden" aria-hidden="true"></span>`;
    addBtn.setAttribute('aria-label', `Add ${d.parent_game.name} to watchlist`);

    const feedbackEl = document.createElement('div');
    addBtn.addEventListener('click', () => handleAdd(d.parent_game.id, 'game', addBtn, feedbackEl));

    actions.appendChild(addBtn);
    actions.appendChild(feedbackEl);
    wrap.appendChild(actions);

    sec.appendChild(wrap);
    body.appendChild(sec);
  }

  // Videos — scrollable row of all videos
  if (d.videos?.length) {
    const sec = detailSection('Videos');
    const row = document.createElement('div');
    row.className = 'detail-video-row';
    d.videos.forEach(v => {
      if (!v.video_id) return;
      const card = document.createElement('div');
      card.className = 'detail-video-card';

      const iframeWrap = document.createElement('div');
      iframeWrap.className = 'detail-video-card-embed';
      const iframe = document.createElement('iframe');
      iframe.src = `https://www.youtube.com/embed/${v.video_id}?rel=0`;
      iframe.title = v.name || 'Video';
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      iframe.allowFullscreen = true;
      iframe.loading = 'lazy';
      iframeWrap.appendChild(iframe);
      card.appendChild(iframeWrap);

      const meta = document.createElement('div');
      meta.className = 'detail-video-card-meta';
      const nameEl = document.createElement('div');
      nameEl.className = 'detail-video-card-name';
      nameEl.textContent = v.name || 'Video';
      meta.appendChild(nameEl);
      card.appendChild(meta);

      row.appendChild(card);
    });
    sec.appendChild(row);
    body.appendChild(sec);
  }

  // Involved companies — square cards, tagged and colour-coded by role
  if (d.involved_companies?.length) {
    const roles = [
      { key: 'developer',  label: 'Developer' },
      { key: 'publisher',  label: 'Publisher' },
      { key: 'porting',    label: 'Porting' },
      { key: 'supporting', label: 'Supporting' },
    ];
    // Position of a company's highest-priority role (unknown roles sort last)
    const rankOf = c => {
      const i = roles.findIndex(r => c[r.key]);
      return i === -1 ? roles.length : i;
    };

    const sec = detailSection('Companies');
    const row = document.createElement('div');
    row.className = 'detail-company-row';
    let any = false;

    [...d.involved_companies]
      .sort((a, b) => rankOf(a) - rankOf(b) || (a.company?.name || '').localeCompare(b.company?.name || ''))
      .forEach(c => {
        const co = c.company || {};
        const activeRoles = roles.filter(r => c[r.key]);
        if (!co.name && !activeRoles.length) return;
        any = true;

        const chip = document.createElement('a');
        chip.className = `detail-company-chip detail-company-chip--${activeRoles[0]?.key || 'supporting'}`;
        if (co.url) { chip.href = co.url; chip.target = '_blank'; chip.rel = 'noopener noreferrer'; }

        if (co.logo_path) {
          const img = document.createElement('img');
          img.src = `${IGDB_LOGO_BASE}${co.logo_path}.webp`;
          img.alt = co.name || '';
          img.className = 'detail-company-chip-logo';
          img.loading = 'lazy';
          img.onerror = () => img.remove();
          chip.appendChild(img);
        }

        const name = document.createElement('span');
        name.className = 'detail-company-chip-name';
        name.textContent = co.name || 'Unknown';
        chip.appendChild(name);

        if (co.country) {
          const country = document.createElement('span');
          country.className = 'detail-company-chip-country';
          country.textContent = fullRegion(co.country);
          chip.appendChild(country);
        }

        if (activeRoles.length) {
          const roleTag = document.createElement('span');
          roleTag.className = 'detail-company-chip-role';
          roleTag.textContent = activeRoles.map(r => r.label).join(' · ');
          chip.appendChild(roleTag);
        }

        row.appendChild(chip);
      });

    if (any) { sec.appendChild(row); body.appendChild(sec); }
  }

  // Stores
  if (d.stores?.length) {
    const sec = detailSection('Stores');
    const wrap = document.createElement('div');
    wrap.className = 'detail-linkrow';
    d.stores.forEach(s => {
      if (!s.name) return;
      const a = document.createElement('a');
      a.className = 'detail-store-chip';
      a.href = s.url || '#'; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.textContent = s.name;
      wrap.appendChild(a);
    });
    sec.appendChild(wrap);
    body.appendChild(sec);
  }

  // Related content — one horizontal cover row per non-empty group
  const relationGroups = [
    { key: 'bundles',    label: 'Bundles' },
    { key: 'dlcs',       label: 'DLCs' },
    { key: 'expansions', label: 'Expansions' },
    { key: 'updates',    label: 'Updates' },
    { key: 'ports',      label: 'Ports' },
    { key: 'remakes',    label: 'Remakes' },
    { key: 'remasters',  label: 'Remasters' },
  ];
  relationGroups.forEach(g => {
    const sec = buildGameRelationSection(g.label, d[g.key], fmtDate);
    if (sec) body.appendChild(sec);
  });

  // Keywords — kept last, after the related-content rows
  if (d.keywords?.length) {
    const sec = detailSection('Keywords');
    sec.appendChild(buildGameChips(d.keywords));
    body.appendChild(sec);
  }

  detailContent.appendChild(body);
}

// ─────────────────────────────────────────────────────────────
// Search event wiring
// ─────────────────────────────────────────────────────────────

searchBtn.addEventListener('click', handleSearch);

// Typing filters the current list live; Enter (or the Search button) runs the add-search.
searchInput.addEventListener('input', () => {
  syncSearchClearBtn();
  refreshListViews();
  scheduleHistoryReload();
});

searchInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') handleSearch();
});

// In-bar X — clears the search text only (the results panel is left alone)
function syncSearchClearBtn() {
  searchClearBtn.classList.toggle('hidden', searchInput.value.length === 0);
}
searchClearBtn.addEventListener('click', () => {
  searchInput.value = '';
  syncSearchClearBtn();
  refreshListViews();
  refreshHistoryIfActive();
  searchInput.focus();
});

// Results-panel X — hides the results but keeps whatever is typed in the bar
closeSearchBtn.addEventListener('click', () => {
  clearSearchUI();
  lastSearchResults = null;
  refreshListViews();
});

// ─────────────────────────────────────────────────────────────
// Stremio sync
// ─────────────────────────────────────────────────────────────

const stremioBtn = $('stremio-sync-btn');

stremioBtn.addEventListener('click', async () => {
  setBtnLoading(stremioBtn, true);

  let res, data;
  try {
    res = await fetch(`${API}/sync/stremio`, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${currentPassword}`,
        'Content-Type':  'application/json',
      },
    });
    data = await res.json();
  } catch (e) {
    setBtnLoading(stremioBtn, false);
    showError(watchlistError, 'Stremio sync failed. Please try again.');
    return;
  }

  setBtnLoading(stremioBtn, false);

  if (!res.ok || data?.success === false) {
    showError(watchlistError, data?.message || 'Stremio sync failed.');
    return;
  }

  // Refresh watchlist after sync
  refreshWatchlist();
});

// ─────────────────────────────────────────────────────────────
// Manual refresh button
// ─────────────────────────────────────────────────────────────

refreshBtn.addEventListener('click', async () => {
  setBtnLoading(refreshBtn, true);
  // Show the spinning icon during fetch
  refreshBtn.querySelector('.refresh-icon')?.classList.add('spinning');

  const { ok, data } = await apiPost('/get-data', { password: currentPassword });

  setBtnLoading(refreshBtn, false);
  refreshBtn.querySelector('.refresh-icon')?.classList.remove('spinning');

  if (!ok) {
    showError(watchlistError, 'Could not refresh watchlist. Please try again.');
    return;
  }

  watchlistData = Array.isArray(data) ? data : [];
  populateGenreFilter();
  applyFiltersAndSort();
});

// ─────────────────────────────────────────────────────────────
// View switching (Watchlist ↔ Calendar)
// ─────────────────────────────────────────────────────────────

const viewToggleBtns   = document.querySelectorAll('.view-toggle [data-view]');
const watchlistSection = document.querySelector('.watchlist-section');
const viewToggleEl     = document.querySelector('.view-toggle-wrap .view-toggle');
const viewToggleWrap   = document.querySelector('.view-toggle-wrap');

/**
 * Edge fades on the tab row. Five tabs no longer fit on a phone, so the row
 * scrolls sideways and each fade shows only while there is more that way.
 */
function syncViewToggleFade() {
  if (!viewToggleEl || !viewToggleWrap) return;
  const max = viewToggleEl.scrollWidth - viewToggleEl.clientWidth;
  viewToggleWrap.classList.toggle('can-scroll-left',  viewToggleEl.scrollLeft > 1);
  viewToggleWrap.classList.toggle('can-scroll-right', viewToggleEl.scrollLeft < max - 1);
}

/** Bring the active tab into view without nudging the page itself. */
function scrollActiveTabIntoView() {
  const active = viewToggleEl?.querySelector('.pill.active');
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function switchView(view) {
  viewToggleBtns.forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const isCalendar = view === 'calendar';
  const isRecs     = view === 'recommendations';
  const isDisc     = view === 'discover';
  const isHist     = view === 'history';
  const isNews     = view === 'news';

  // Bulk select belongs to the watchlist — leave the mode when navigating away
  if (view !== 'watchlist' && selectMode) setSelectMode(false);
  if (!isCalendar) closeDayDrawer();

  watchlistSection.classList.toggle('hidden', isCalendar || isRecs || isDisc || isHist || isNews);

  hide(searchSection);
  hide(calendarSection);
  hide(recommendationsSection);
  hide(discoverSection);
  hide(historySection);
  hide(newsSection);

  if (isCalendar) {
    show(calendarSection);
    if (calendarLoaded) renderCalendar();
    else loadCalendar();
  } else if (isRecs) {
    show(recommendationsSection);
    if (recsLoaded) renderRecommendations();
    else loadRecommendations();
  } else if (isDisc) {
    show(discoverSection);
    syncDiscoverControls();
    if (!discoverReady) loadDiscover();
  } else if (isHist) {
    show(historySection);
    if (!historyReady || historyLoadedKey !== historyFilterKey()) loadHistory();
  } else if (isNews) {
    show(newsSection);
    if (!newsReady) loadNews();
  }

  scrollActiveTabIntoView();
  syncViewToggleFade();
}

viewToggleBtns.forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));

viewToggleEl?.addEventListener('scroll', syncViewToggleFade, { passive: true });
window.addEventListener('resize', syncViewToggleFade);
window.addEventListener('load', () => {
  scrollActiveTabIntoView();
  syncViewToggleFade();
});

// ─────────────────────────────────────────────────────────────
// Calendar
// ─────────────────────────────────────────────────────────────

const calendarSection = $('calendar-section');
const calendarError   = $('calendar-error');
const calendarLoading = $('calendar-loading');
const calendarEmpty   = $('calendar-empty');
const calendarCount   = $('calendar-count');
const calRefreshBtn   = $('calendar-refresh-btn');
const calMonthNav     = $('cal-month-nav');
const calMonthLabel   = $('cal-month-label');
const calMonthView    = $('cal-month-view');
const calGridView     = $('cal-grid');
const calListView     = $('cal-list-view');
const calTbaWrap      = $('cal-tba-wrap');
const calTbaRow       = $('cal-tba-row');

let calendarData   = [];          // raw items from /calendar/get
let calendarLoaded = false;       // has the endpoint been fetched this session?

// Default calendar layout: List on small screens, Month on desktop
const CAL_LIST_MQ = window.matchMedia('(max-width: 768px)');
function defaultCalendarView() { return CAL_LIST_MQ.matches ? 'list' : 'month'; }

/** Reflect the current calendarView on the Month/List toggle buttons. */
function syncCalViewPills() {
  document.querySelectorAll('.cal-view-toggle [data-cal-view]').forEach(b => {
    b.classList.toggle('active', b.dataset.calView === calendarView);
  });
}

let calendarView   = defaultCalendarView();  // 'month' | 'list'
let calMonthCursor = startOfMonth(new Date());

function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** 'YYYY-MM-DD' from an ISO airstamp — timezone-safe (uses the stamped calendar date). */
function stampKey(stamp) {
  return String(stamp || '').slice(0, 10);
}

/** Calendar order: by day, then by air time — title breaks exact ties so a shared
    time slot reads grouped by show instead of interleaved. */
function compareCalendarItems(a, b) {
  const dayA = stampKey(a.airstamp);
  const dayB = stampKey(b.airstamp);
  if (dayA !== dayB) return dayA.localeCompare(dayB);

  const tA = new Date(a.airstamp).getTime() || 0;
  const tB = new Date(b.airstamp).getTime() || 0;
  if (tA !== tB) return tA - tB;

  return String(a.title || '').localeCompare(String(b.title || ''), 'en', { sensitivity: 'base' });
}

/** Parse a 'YYYY-MM-DD' key into a local Date at midnight. */
function parseKeyDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function keyFromDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const PRECISE_DATE_FORMATS = new Set(['YYYYMMDD', 'YYYYMMMMDD']);

/** Only games carry a `date_format`; a vague one (quarter / year / TBD) belongs in the TBA strip. */
function isPreciseItem(item) {
  if (item.media_type !== 'game') return true;
  if (!item.date_format) return true;
  return PRECISE_DATE_FORMATS.has(item.date_format);
}

/** Human label for a vague release date, e.g. "Q2 2027", "2028" or "TBA". */
function vagueDateLabel(item) {
  const key = stampKey(item.airstamp);
  const [y, m] = key.split('-').map(Number);
  const monthName = new Date(y || 2000, (m || 1) - 1, 1).toLocaleDateString('en-US', { month: 'long' });
  switch (item.date_format) {
    case 'YYYYMMMM':
    case 'YYYYMM':   return `${monthName} ${y}`;
    case 'YYYY':     return `${y}`;
    case 'YYYYQ1':   return `Q1 ${y}`;
    case 'YYYYQ2':   return `Q2 ${y}`;
    case 'YYYYQ3':   return `Q3 ${y}`;
    case 'YYYYQ4':   return `Q4 ${y}`;
    default:         return 'TBA';
  }
}

/** Poster image (TMDB for movie/tv, IGDB for games) with a graceful placeholder. */
function calPoster(item, imgClass) {
  if (item.poster_path) {
    const img = document.createElement('img');
    img.src = item.media_type === 'game'
      ? `${IGDB_BASE}${item.poster_path}.webp`
      : `${POSTER_BASE}${item.poster_path}`;
    img.alt = item.title || '';
    img.className = imgClass;
    img.loading = 'lazy';
    img.onerror = () => img.replaceWith(calPosterPlaceholder(imgClass));
    return img;
  }
  return calPosterPlaceholder(imgClass);
}

function calPosterPlaceholder(imgClass) {
  const div = document.createElement('div');
  div.className = `${imgClass}-ph`;
  return div;
}

function episodeCode(item) {
  return `S${String(item.season ?? '?').padStart(2, '0')}E${String(item.number ?? '?').padStart(2, '0')}`;
}

/** Secondary line shown under a title in the list view. */
function calSubtitle(item) {
  if (item.media_type === 'tv')   return `${episodeCode(item)} · ${item.name || 'Episode'}`;
  if (item.media_type === 'game') return item.name && item.name !== item.title ? item.name : '';
  return '';
}

/** Rich hover tooltip for the compact month-grid chips. */
function calTooltip(item) {
  const parts = [item.title];
  if (item.media_type === 'tv') parts.push(`${episodeCode(item)} ${item.name || ''}`.trim());
  if (item.type) parts.push(item.type);
  if (item.runtime) parts.push(`${item.runtime}m`);
  if (item.media_type === 'game' && item.platforms?.length) parts.push(item.platforms.join(', '));
  return parts.filter(Boolean).join(' — ');
}

/** Reuse the existing detail overlay for movies / shows / games. */
function openCalendarItem(item) {
  if (item.media_type === 'movie')      openDetailOverlay(item.id, 'movie');
  else if (item.media_type === 'tv')    openDetailOverlay(item.id, 'tv', item.tvmaze_id);
  else if (item.media_type === 'game')  openDetailOverlay(item.id, 'game');
}

function applyCalendarFilter(items) {
  const q = currentQuery();
  return items.filter(i => {
    if (!matchesActiveTypes(i.media_type)) return false;
    if (q && !String(i.title || '').toLowerCase().includes(q)) return false;
    return true;
  });
}

async function loadCalendar() {
  clearError(calendarError);
  hide(calendarEmpty);
  hide(calMonthView);
  hide(calListView);
  hide(calTbaWrap);
  show(calendarLoading);
  setBtnLoading(calRefreshBtn, true);
  calRefreshBtn.querySelector('.refresh-icon')?.classList.add('spinning');

  let ok = false, status = 0, data = null;
  try {
    const res = await fetch(`${API}/calendar/get`, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${currentPassword}`,
        'Content-Type':  'application/json',
      },
    });
    ok     = res.ok;
    status = res.status;
    try { data = await res.json(); } catch (_) { /* empty body */ }
  } catch (_) { ok = false; }

  hide(calendarLoading);
  setBtnLoading(calRefreshBtn, false);
  calRefreshBtn.querySelector('.refresh-icon')?.classList.remove('spinning');

  if (!ok) {
    showError(calendarError, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not load the calendar. Please try again.');
    return;
  }

  calendarData   = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
  // Chronological: by day, then by air time — so a day's entries read in the order they happen
  calendarData.sort(compareCalendarItems);
  calendarLoaded = true;
  calMonthCursor = startOfMonth(new Date());
  renderCalendar();
}

function renderCalendar() {
  const items   = applyCalendarFilter(calendarData);
  const precise = items.filter(isPreciseItem);
  const vague   = items.filter(i => !isPreciseItem(i));

  calendarCount.textContent = items.length;
  calMonthNav.classList.toggle('hidden', calendarView !== 'month');
  syncCalViewPills();

  if (calendarView === 'month') {
    hide(calListView);
    show(calMonthView);
    renderMonthView(precise);
  } else {
    hide(calMonthView);
    show(calListView);
    renderListView(precise);
  }

  renderTbaStrip(vague);
}

function renderMonthView(items) {
  closeDayDrawer();   // a stale day list must not survive a re-render
  const y = calMonthCursor.getFullYear();
  const m = calMonthCursor.getMonth();
  calMonthLabel.textContent = calMonthCursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const byDate = new Map();
  items.forEach(it => {
    const k = stampKey(it.airstamp);
    if (!byDate.has(k)) byDate.set(k, []);
    byDate.get(k).push(it);
  });

  const todayKey  = keyFromDate(new Date());
  const gridStart = new Date(y, m, 1 - new Date(y, m, 1).getDay());

  calGridView.innerHTML = '';
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const key      = keyFromDate(cellDate);
    const cell     = document.createElement('div');
    cell.className = 'cal-day'
      + (cellDate.getMonth() === m ? '' : ' cal-day--other')
      + (key === todayKey ? ' cal-day--today' : '');

    const num = document.createElement('div');
    num.className = 'cal-day-num';
    num.textContent = cellDate.getDate();
    cell.appendChild(num);

    const dayItems = byDate.get(key);
    if (dayItems && dayItems.length) {
      // Whole cell opens the day drawer; the chips inside stop propagation.
      cell.classList.add('cal-day--has-items');
      cell.tabIndex = 0;
      cell.setAttribute('aria-label',
        `${cellDate.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })} — ${dayItems.length} release${dayItems.length === 1 ? '' : 's'}. Press Enter to see them all.`);
      const openThisDay = () => openDayDrawer(key, dayItems);
      cell.addEventListener('click', openThisDay);
      cell.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openThisDay(); }
      });

      const wrap = document.createElement('div');
      wrap.className = 'cal-day-items';
      [...dayItems]
        .sort(compareCalendarItems)
        .forEach(it => wrap.appendChild(buildCalendarChip(it)));
      cell.appendChild(wrap);
    }
    calGridView.appendChild(cell);
  }

  const monthPrefix = `${y}-${String(m + 1).padStart(2, '0')}`;
  if (items.some(it => stampKey(it.airstamp).startsWith(monthPrefix))) {
    hide(calendarEmpty);
  } else {
    calendarEmpty.textContent = 'No releases this month.';
    show(calendarEmpty);
  }
}

function buildCalendarChip(item) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = `cal-chip cal-chip--${item.media_type}`;
  chip.title = calTooltip(item);

  chip.appendChild(calPoster(item, 'cal-chip-poster'));

  const title = document.createElement('span');
  title.className = 'cal-chip-title';
  title.textContent = item.media_type === 'tv' ? `${item.title} ${episodeCode(item)}` : item.title;
  chip.appendChild(title);

  // Stop the click reaching the day cell (which opens the day drawer)
  chip.addEventListener('click', e => { e.stopPropagation(); openCalendarItem(item); });
  return chip;
}

function renderListView(items) {
  calListView.innerHTML = '';

  // The endpoint also returns historical releases — the list is an upcoming agenda, so skip past days.
  const todayKey = keyFromDate(new Date());

  const groups = new Map();
  [...items]
    .filter(it => stampKey(it.airstamp) >= todayKey)
    .sort(compareCalendarItems)
    .forEach(it => {
      const k = stampKey(it.airstamp);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    });

  if (!groups.size) {
    calendarEmpty.textContent = 'No upcoming releases.';
    show(calendarEmpty);
    return;
  }
  hide(calendarEmpty);

  [...groups.keys()].sort().forEach(key => {
    const dateObj = parseKeyDate(key);

    const group = document.createElement('div');
    group.className = 'cal-list-group';

    const header = document.createElement('div');
    header.className = 'cal-list-date';
    header.appendChild(document.createTextNode(
      dateObj.toLocaleDateString('en-US', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
    ));
    const rel = document.createElement('span');
    rel.className = 'cal-rel';
    rel.textContent = relativeDayLabel(dateObj);
    header.appendChild(rel);
    group.appendChild(header);

    const list = document.createElement('div');
    list.className = 'cal-list-items';
    groups.get(key).forEach(it => list.appendChild(buildCalendarRow(it)));
    group.appendChild(list);
    calListView.appendChild(group);
  });
}

function buildCalendarRow(item) {
  const row = document.createElement('div');
  row.className = 'cal-list-item cal-list-item--clickable';

  row.appendChild(calPoster(item, 'cal-list-poster'));

  const info = document.createElement('div');
  info.className = 'cal-list-info';

  const title = document.createElement('div');
  title.className = 'cal-list-title';
  title.textContent = item.title;
  info.appendChild(title);

  const sub = calSubtitle(item);
  if (sub) {
    const subEl = document.createElement('div');
    subEl.className = 'cal-list-sub';
    subEl.textContent = sub;
    info.appendChild(subEl);
  }

  const meta = document.createElement('div');
  meta.className = 'cal-list-meta';

  // Episodes air at a specific time — surface it in the agenda list
  if (item.media_type === 'tv' && item.airstamp) {
    const dt = new Date(item.airstamp);
    if (!isNaN(dt)) {
      const time = document.createElement('span');
      time.className = 'cal-list-time';
      time.textContent = dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      meta.appendChild(time);
    }
  }

  const badge = document.createElement('span');
  badge.className = `cal-type-badge cal-type-badge--${item.media_type}`;
  badge.textContent = item.type || item.media_type;
  meta.appendChild(badge);

  if (item.runtime) meta.appendChild(document.createTextNode(`${item.runtime}m`));
  if (item.media_type === 'game' && item.platforms?.length) {
    meta.appendChild(document.createTextNode(item.platforms.join(' · ')));
  }
  info.appendChild(meta);
  row.appendChild(info);

  row.addEventListener('click', () => openCalendarItem(item));
  return row;
}

function renderTbaStrip(vagueItems) {
  if (!vagueItems.length) {
    calTbaRow.innerHTML = '';
    hide(calTbaWrap);
    return;
  }
  calTbaRow.innerHTML = '';
  [...vagueItems]
    .sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    .forEach(it => calTbaRow.appendChild(buildTbaCard(it)));
  show(calTbaWrap);
}

function buildTbaCard(item) {
  const card = document.createElement('div');
  card.className = `cal-tba-card cal-tba-card--${item.media_type} cal-tba-card--clickable`;

  card.appendChild(calPoster(item, 'cal-tba-poster'));

  const info = document.createElement('div');
  info.className = 'cal-tba-info';

  const name = document.createElement('div');
  name.className = 'cal-tba-name';
  name.textContent = item.name && item.name !== item.title ? `${item.title} — ${item.name}` : item.title;
  info.appendChild(name);

  const meta = document.createElement('div');
  meta.className = 'cal-list-meta';
  const badge = document.createElement('span');
  badge.className = `cal-type-badge cal-type-badge--${item.media_type}`;
  badge.textContent = item.type || 'Game';
  meta.appendChild(badge);
  if (item.platforms?.length) meta.appendChild(document.createTextNode(item.platforms.join(' · ')));
  info.appendChild(meta);
  card.appendChild(info);

  const dateBadge = document.createElement('span');
  dateBadge.className = 'cal-tba-date';
  dateBadge.textContent = vagueDateLabel(item);
  card.appendChild(dateBadge);

  card.addEventListener('click', () => openCalendarItem(item));
  return card;
}

// Calendar toolbar wiring
document.querySelectorAll('.cal-view-toggle [data-cal-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    calendarView = btn.dataset.calView;
    syncCalViewPills();
    renderCalendar();
  });
});

$('cal-prev').addEventListener('click', () => {
  calMonthCursor = new Date(calMonthCursor.getFullYear(), calMonthCursor.getMonth() - 1, 1);
  renderCalendar();
});

$('cal-next').addEventListener('click', () => {
  calMonthCursor = new Date(calMonthCursor.getFullYear(), calMonthCursor.getMonth() + 1, 1);
  renderCalendar();
});

$('cal-today').addEventListener('click', () => {
  calMonthCursor = startOfMonth(new Date());
  renderCalendar();
});

calRefreshBtn.addEventListener('click', loadCalendar);

// ─────────────────────────────────────────────────────────────
// Recommendations
// ─────────────────────────────────────────────────────────────

const recommendationsSection = $('recommendations-section');
const recommendationsError   = $('recommendations-error');
const recommendationsLoading = $('recommendations-loading');
const recommendationsEmpty   = $('recommendations-empty');
const recommendationsCount   = $('recommendations-count');
const recommendationsGrid    = $('recommendations-grid');
const recSortSelect          = $('rec-sort-select');

let recsData   = [];          // raw items from /recommendations/get
let recsLoaded = false;       // has the endpoint been fetched this session?
let recSort    = 'score';     // 'score' | 'rating' | 'popularity' | 'release-desc' | 'release-asc'

/** Game vote_average comes on a 0-100 scale (IGDB); movies/TV are 0-10 (TMDB). */
function recVote(item) {
  const raw = Number(item.vote_average);
  if (!raw) return null;
  return item.media_type === 'game' ? raw / 10 : raw;
}

function applyRecommendationsFilter(items) {
  const q = currentQuery();
  return items.filter(i => {
    if (!matchesActiveTypes(i.media_type)) return false;
    if (q && !String(i.title || '').toLowerCase().includes(q)) return false;
    return true;
  });
}

/** Default sort is the recommendation score; other options break ties on it. */
function sortRecommendations(items) {
  const score = i => Number(i.recommendation_score) || 0;
  const byScore = (a, b) => score(b) - score(a);

  switch (recSort) {
    case 'rating':
      return [...items].sort((a, b) => (recVote(b) || 0) - (recVote(a) || 0) || byScore(a, b));
    case 'popularity':
      return [...items].sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0) || byScore(a, b));
    case 'release-desc':
      return [...items].sort((a, b) => String(b.release_date || '').localeCompare(String(a.release_date || '')) || byScore(a, b));
    case 'release-asc':
      return [...items].sort((a, b) => String(a.release_date || '').localeCompare(String(b.release_date || '')) || byScore(a, b));
    default:
      return [...items].sort(byScore);
  }
}

async function loadRecommendations() {
  clearError(recommendationsError);
  hide(recommendationsEmpty);
  hide(recommendationsGrid);
  show(recommendationsLoading);

  let ok = false, status = 0, data = null;
  try {
    const res = await fetch(`${API}/recommendations/get`, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${currentPassword}`,
        'Content-Type':  'application/json',
      },
    });
    ok     = res.ok;
    status = res.status;
    try { data = await res.json(); } catch (_) { /* empty body */ }
  } catch (_) { ok = false; }

  hide(recommendationsLoading);

  if (!ok) {
    showError(recommendationsError, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not load recommendations. Please try again.');
    return;
  }

  recsData   = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
  recsLoaded = true;
  renderRecommendations();
}

function renderRecommendations() {
  const items = sortRecommendations(applyRecommendationsFilter(recsData));
  recommendationsCount.textContent = items.length;
  recommendationsGrid.innerHTML = '';

  if (!items.length) {
    recommendationsEmpty.textContent = 'No recommendations match your filter.';
    show(recommendationsEmpty);
    return;
  }

  hide(recommendationsEmpty);
  items.forEach(it => recommendationsGrid.appendChild(buildRecommendationCard(it, { markInList: true })));
  show(recommendationsGrid);
}

/** True when the given title is already in the loaded watchlist. */
function isInWatchlist(id, mediaType) {
  return watchlistData.some(
    i => String(i.id) === String(id) && i.media_type === mediaType
  );
}

/** "✓ In List" tag overlaid on a poster to flag titles already saved. */
function makeInListBadge() {
  const el = document.createElement('span');
  el.className   = 'rec-inlist-badge';
  el.textContent = '\u2713 In List';
  el.title       = 'Already in your watchlist';
  return el;
}

function buildRecommendationCard(item, { markInList = false } = {}) {
  const isGame = item.media_type === 'game';
  const genres = (item.genres || []).slice(0, 3).map(g => (typeof g === 'string' ? g : g.name));
  const year   = item.release_date ? String(item.release_date).slice(0, 4) : null;
  const vote   = recVote(item);

  const card = document.createElement('div');
  card.className = 'rec-card';
  card.setAttribute('role', 'listitem');

  // Poster + type badge + recommendation score
  const posterWrap = document.createElement('div');
  posterWrap.className = 'rec-card-poster-wrap';

  posterWrap.appendChild(makePoster(item.poster_path, item.title, {
    img:         'rec-card-poster',
    placeholder: 'rec-card-poster-placeholder',
  }, item.media_type));

  const badge = document.createElement('span');
  const badgeCls = item.media_type === 'movie' ? 'type-badge-movie'
                 : isGame ? 'type-badge-game'
                 : 'type-badge-tv';
  badge.className  = `type-badge ${badgeCls}`;
  badge.textContent = item.media_type === 'movie' ? 'Movie' : isGame ? 'Game' : 'TV';
  posterWrap.appendChild(badge);

  if (item.recommendation_score != null) {
    const scoreBadge = document.createElement('span');
    scoreBadge.className   = 'rec-score-badge';
    scoreBadge.textContent = `\u2605 ${item.recommendation_score}`;
    scoreBadge.title       = `Recommendation score: ${item.recommendation_score}`;
    posterWrap.appendChild(scoreBadge);
  }

  if (markInList && isInWatchlist(item.id, item.media_type)) {
    posterWrap.appendChild(makeInListBadge());
  }

  card.appendChild(posterWrap);

  // Body
  const body = document.createElement('div');
  body.className = 'rec-card-body';

  const title = document.createElement('div');
  title.className   = 'rec-card-title';
  title.textContent = item.title;
  body.appendChild(title);

  const metaParts = [];
  if (year)        metaParts.push(year);
  if (vote != null) metaParts.push(`\u2605 ${vote.toFixed(1)}`);
  if (metaParts.length) {
    const meta = document.createElement('div');
    meta.className   = 'rec-card-meta';
    meta.textContent = metaParts.join(' \u00b7 ');
    body.appendChild(meta);
  }

  if (genres.length) {
    const genreWrap = document.createElement('div');
    genreWrap.className = 'rec-card-genres';
    genres.forEach(g => {
      const tag = document.createElement('span');
      tag.className   = 'genre-tag';
      tag.textContent = g;
      genreWrap.appendChild(tag);
    });
    body.appendChild(genreWrap);
  }

  // Footer actions — details (movie/tv/game) + add to watchlist
  const footer = document.createElement('div');
  footer.className = 'rec-card-footer';

  const btnRow = document.createElement('div');
  btnRow.className = 'rec-card-btn-row';

  const infoBtn = document.createElement('button');
  infoBtn.className = 'btn btn-info-icon';
  infoBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/><path d="M12 16v-4M12 8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  infoBtn.setAttribute('aria-label', `More info about ${item.title}`);
  infoBtn.addEventListener('click', () => {
    if (item.media_type === 'movie')      openDetailOverlay(item.id, 'movie');
    else if (item.media_type === 'game')  openDetailOverlay(item.id, 'game');
    else                                  openDetailOverlay(item.id, 'tv');
  });
  btnRow.appendChild(infoBtn);

  const addBtn = document.createElement('button');
  addBtn.className = 'btn btn-add';
  addBtn.innerHTML = `<span class="btn-text">+ Add</span><span class="btn-spinner spinner hidden" aria-hidden="true"></span>`;
  addBtn.setAttribute('aria-label', `Add ${item.title} to watchlist`);

  const feedbackEl = document.createElement('div');
  addBtn.addEventListener('click', () => handleAdd(item.id, item.media_type, addBtn, feedbackEl));
  btnRow.appendChild(addBtn);

  footer.appendChild(btnRow);
  footer.appendChild(feedbackEl);
  body.appendChild(footer);
  card.appendChild(body);

  return card;
}

// Recommendations toolbar wiring
recSortSelect.addEventListener('change', () => {
  recSort = recSortSelect.value;
  renderRecommendations();
});

// ─────────────────────────────────────────────────────────────
// Discover — merged feed from /discaver/get/<media_type>
// ─────────────────────────────────────────────────────────────

const discoverSection  = $('discover-section');
const discoverError    = $('discover-error');
const discoverLoading  = $('discover-loading');
const discoverGrid     = $('discover-grid');
const discoverCount    = $('discover-count');
const discoverEmpty    = $('discover-empty');
const discoverFooter   = $('discover-footer');
const discoverEnd      = $('discover-end');
const discoverSentinel = $('discover-sentinel');
const discoverMoreBtn  = $('discover-more-btn');
const discCategories   = $('disc-categories');
const discGenreSel     = $('disc-genre');
const discYearInput    = $('disc-year');
const discSortSel      = $('disc-sort');
const discTvFilters    = $('disc-tv-filters');
const discExReality    = $('disc-ex-reality');
const discExTalk       = $('disc-ex-talk');
const discExNews       = $('disc-ex-news');

const DISC_TYPES = ['movie', 'tv', 'game'];

/** search_type values each media type accepts */
const DISC_CATEGORIES = {
  movie: ['popular', 'upcoming', 'anticipated', 'new'],
  tv:    ['popular', 'upcoming', 'anticipated', 'new', 'airing'],
  game:  ['popular', 'upcoming', 'anticipated', 'new'],
};

/** Genre IDs accepted by the endpoint, per media type (from the API doc) */
const DISC_GENRES = {
  movie: [
    [28, 'Action'], [12, 'Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'],
    [99, 'Documentary'], [18, 'Drama'], [10751, 'Family'], [14, 'Fantasy'], [36, 'History'],
    [27, 'Horror'], [10402, 'Music'], [9648, 'Mystery'], [10749, 'Romance'],
    [878, 'Science Fiction'], [10770, 'TV Movie'], [53, 'Thriller'], [10752, 'War'], [37, 'Western'],
  ],
  tv: [
    [10759, 'Action & Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'],
    [99, 'Documentary'], [18, 'Drama'], [10751, 'Family'], [10762, 'Kids'], [9648, 'Mystery'],
    [10763, 'News'], [10764, 'Reality'], [10765, 'Sci-Fi & Fantasy'], [10766, 'Soap'],
    [10767, 'Talk'], [10768, 'War & Politics'], [37, 'Western'],
  ],
  game: [
    [2, 'Point-and-click'], [4, 'Fighting'], [5, 'Shooter'], [7, 'Music'], [8, 'Platform'],
    [9, 'Puzzle'], [10, 'Racing'], [11, 'Real Time Strategy (RTS)'], [12, 'Role-playing (RPG)'],
    [13, 'Simulator'], [14, 'Sport'], [15, 'Strategy'], [16, 'Turn-based strategy (TBS)'],
    [24, 'Tactical'], [25, "Hack and slash/Beat 'em up"], [26, 'Quiz/Trivia'], [30, 'Pinball'],
    [31, 'Adventure'], [32, 'Indie'], [33, 'Arcade'], [34, 'Visual Novel'], [35, 'Card & Board Game'],
  ],
};

/** Sort values the endpoint accepts for movies / TV shows */
const DISC_SORTS = {
  movie: [
    ['popularity.desc', 'Popularity \u2193'], ['popularity.asc', 'Popularity \u2191'],
    ['vote_average.desc', 'Rating \u2193'],   ['vote_average.asc', 'Rating \u2191'],
    ['vote_count.desc', 'Votes \u2193'],      ['vote_count.asc', 'Votes \u2191'],
    ['primary_release_date.desc', 'Release Date \u2193'], ['primary_release_date.asc', 'Release Date \u2191'],
    ['title.asc', 'Title A\u2013Z'],          ['title.desc', 'Title Z\u2013A'],
    ['original_title.asc', 'Original Title A\u2013Z'], ['revenue.desc', 'Revenue \u2193'],
  ],
  tv: [
    ['popularity.desc', 'Popularity \u2193'], ['popularity.asc', 'Popularity \u2191'],
    ['vote_average.desc', 'Rating \u2193'],   ['vote_average.asc', 'Rating \u2191'],
    ['vote_count.desc', 'Votes \u2193'],      ['vote_count.asc', 'Votes \u2191'],
    ['first_air_date.desc', 'First Air Date \u2193'], ['first_air_date.asc', 'First Air Date \u2191'],
    ['name.asc', 'Name A\u2013Z'],            ['name.desc', 'Name Z\u2013A'],
    ['original_name.asc', 'Original Name A\u2013Z'],
  ],
};

// Discover state. Paging is tracked per media type because the endpoint is
// one-request-per-type and reports "has more" differently for games.
const discPaging = {
  movie: { page: 1, exhausted: false },
  tv:    { page: 1, exhausted: false },
  game:  { page: 1, exhausted: false },
};
let discItems     = [];      // accumulated items, each tagged with media_type
let discRendered  = 0;       // how many of the filtered items are already in the DOM
let discCategory  = 'popular';
let discGenre     = 'all';
let discSort      = '';
let discEx        = { reality: true, talk: true, news: true };
let discoverReady = false;   // has a page been loaded successfully?
let discoverBusy  = false;   // a page request is in flight

/** Media types currently picked in the global pills, in a stable order. */
function discActiveTypes() {
  return DISC_TYPES.filter(t => matchesActiveTypes(t));
}

/** search_type values supported by every currently active media type. */
function discAvailableCategories(types) {
  const base = DISC_CATEGORIES[types[0]] || [];
  return base.filter(c => types.every(t => DISC_CATEGORIES[t].includes(c)));
}

/** Rebuild the genre dropdown for one media type, keeping the current pick when valid. */
function buildDiscGenreOptions(mediaType) {
  const prev = discGenre;
  discGenreSel.innerHTML = '<option value="all">All Genres</option>';
  DISC_GENRES[mediaType].forEach(([id, name]) => {
    const opt = document.createElement('option');
    opt.value       = String(id);
    opt.textContent = name;
    discGenreSel.appendChild(opt);
  });
  discGenreSel.value = [...discGenreSel.options].some(o => o.value === prev) ? prev : 'all';
  return discGenreSel.value;
}

/** Rebuild the sort dropdown with the values shared by the active movie/TV types. */
function buildDiscSortOptions(types) {
  const prev  = discSort;
  const video = types.filter(t => t === 'movie' || t === 'tv');
  discSortSel.innerHTML = '<option value="">Default</option>';

  if (video.length) {
    const shared = DISC_SORTS[video[0]]
      .filter(([val]) => video.every(t => DISC_SORTS[t].some(([v]) => v === val)));
    shared.forEach(([val, label]) => {
      const opt = document.createElement('option');
      opt.value       = val;
      opt.textContent = label;
      discSortSel.appendChild(opt);
    });
  }

  discSortSel.value = [...discSortSel.options].some(o => o.value === prev) ? prev : '';
  return discSortSel.value;
}

/**
 * Show/hide the discover controls for the current media-type selection and rebuild
 * the option lists. Returns true when a query filter had to be reset (caller refetches).
 */
function syncDiscoverControls() {
  const types    = discActiveTypes();
  const hasTV    = types.includes('tv');
  let changed = false;

  // Category chips — only the search_type values every active type supports
  const available = discAvailableCategories(types);
  if (!available.includes(discCategory)) {
    discCategory = available[0] || 'popular';
    changed = true;
  }
  discCategories.querySelectorAll('[data-disc-cat]').forEach(btn => {
    const cat = btn.dataset.discCat;
    btn.classList.toggle('hidden', !available.includes(cat));
    btn.classList.toggle('active', cat === discCategory);
  });

  // Genre — IDs are not comparable across media types, so only offer it for a single type
  const singleType = types.length === 1 ? types[0] : null;
  discGenreSel.classList.toggle('hidden', !singleType);
  if (singleType) {
    const resolved = buildDiscGenreOptions(singleType);
    if (resolved !== discGenre) { discGenre = resolved; changed = true; }
  } else if (discGenre !== 'all') {
    discGenre = 'all';
    discGenreSel.value = 'all';
    changed = true;
  }

  // Year + sort exist for movies and TV only, so they are offered only when the
  // selection is movies/TV alone — with games in the mix they would apply to part
  // of the feed and be silently ignored by the rest.
  const videoOnly = types.length > 0 && types.every(t => t === 'movie' || t === 'tv');
  discYearInput.classList.toggle('hidden', !videoOnly);
  discSortSel.classList.toggle('hidden', !videoOnly);
  if (videoOnly) {
    const resolved = buildDiscSortOptions(types);
    if (resolved !== discSort) { discSort = resolved; changed = true; }
  } else {
    if (discSort) { discSort = ''; discSortSel.value = ''; changed = true; }
    if (discYearInput.value) { discYearInput.value = ''; changed = true; }
  }

  // TV-only content filters
  discTvFilters.classList.toggle('hidden', !hasTV);

  return changed;
}

/** Fetch a single discover page for one media type. */
async function fetchDiscoverPage(mediaType, page) {
  const params = new URLSearchParams();
  params.set('search_type', discCategory);
  params.set('page', String(page));
  if (discGenre !== 'all' && discActiveTypes().length === 1) params.set('genre', discGenre);
  if (mediaType === 'movie' || mediaType === 'tv') {
    const year = discYearInput.value.trim();
    if (year) params.set('year', year);
    if (discSort) params.set('sort', discSort);
  }
  if (mediaType === 'tv') {
    params.set('exclude_reality', String(discEx.reality));
    params.set('exclude_talk',    String(discEx.talk));
    params.set('exclude_news',    String(discEx.news));
  }

  let ok = false, status = 0, data = null;
  try {
    const res = await fetch(`${API}/discaver/get/${mediaType}?${params.toString()}`, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${currentPassword}`,
        'Content-Type':  'application/json',
      },
    });
    ok     = res.ok;
    status = res.status;
    try { data = await res.json(); } catch (_) { /* empty body */ }
  } catch (_) { ok = false; }

  return { ok, status, data };
}

/** Discover items that pass the global type pills + the live search box. */
function filteredDiscItems() {
  const q = currentQuery();
  return discItems.filter(i => {
    if (!matchesActiveTypes(i.media_type)) return false;
    if (q && !String(i.title || '').toLowerCase().includes(q)) return false;
    return true;
  });
}

/** Draw the end-of-feed state once nothing else can be fetched. */
function finishDiscover() {
  if (!discItems.length) {
    hide(discoverFooter);
    return;
  }
  const more = discActiveTypes().some(t => !discPaging[t].exhausted);
  show(discoverFooter);
  discoverMoreBtn.classList.toggle('hidden', !more);
  discoverEnd.classList.toggle('hidden', more);
}

/** Load one more page for every active media type and append the merged results. */
async function loadDiscoverMore() {
  if (discoverBusy) return;

  const types = discActiveTypes().filter(t => !discPaging[t].exhausted);
  if (!types.length) { finishDiscover(); return; }

  discoverBusy = true;
  hide(discoverEnd);
  show(discoverFooter);
  setBtnLoading(discoverMoreBtn, true);

  const batches = await Promise.all(types.map(async mediaType => {
    const page = discPaging[mediaType].page;
    const { ok, status, data } = await fetchDiscoverPage(mediaType, page);
    if (!ok) return { mediaType, status, items: [], failed: true };

    const results = Array.isArray(data?.results) ? data.results : [];
    // Tag every item — the endpoint does not tell us which type it came from
    const items = results.map(i => ({ ...i, media_type: mediaType }));

    // Games report has_more; movies and TV report total_pages
    discPaging[mediaType].exhausted = mediaType === 'game'
      ? (!data?.has_more || !results.length)
      : (results.length === 0 || page >= (Number(data?.total_pages) || 1));
    discPaging[mediaType].page = page + 1;

    return { mediaType, items };
  }));

  discoverBusy = false;
  setBtnLoading(discoverMoreBtn, false);
  hide(discoverLoading);

  const failed = batches.filter(b => b.failed);
  if (failed.length === batches.length) {
    showError(discoverError, failed[0].status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not load discover. Please try again.');
    hide(discoverFooter);
    return;
  }

  discoverReady = true;

  // Order the new batch by popularity so multiple media types interleave
  const batch = batches.flatMap(b => b.items)
                       .sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0));
  discItems.push(...batch);

  renderDiscover({ append: true });
  finishDiscover();
}

/** Reset the feed and load the first page. */
async function loadDiscover() {
  clearError(discoverError);
  DISC_TYPES.forEach(t => { discPaging[t] = { page: 1, exhausted: false }; });
  discItems     = [];
  discRendered  = 0;
  discoverReady = false;
  discoverGrid.innerHTML = '';
  hide(discoverGrid);
  hide(discoverEmpty);
  hide(discoverFooter);
  hide(discoverEnd);
  show(discoverLoading);
  await loadDiscoverMore();
}

/** Render (or extend) the discover grid from the accumulated items. */
function renderDiscover({ append = false } = {}) {
  const items = filteredDiscItems();
  discoverCount.textContent = items.length;

  if (!items.length) {
    discoverGrid.innerHTML = '';
    discRendered = 0;
    hide(discoverGrid);
    discoverEmpty.textContent = discItems.length
      ? 'No titles match your filter.'
      : 'Nothing to discover here.';
    show(discoverEmpty);
    return;
  }

  hide(discoverEmpty);

  // Only the tail needs drawing when appending to an unchanged filter
  if (!append || discRendered > items.length) {
    discoverGrid.innerHTML = '';
    discRendered = 0;
  }
  for (let i = discRendered; i < items.length; i++) {
    discoverGrid.appendChild(buildRecommendationCard(items[i], { markInList: true }));
  }
  discRendered = items.length;
  show(discoverGrid);
}

/** Fetch a page for any newly picked media type that has no data yet. */
function ensureDiscoverTypes() {
  const needsFetch = discActiveTypes()
    .some(t => !discPaging[t].exhausted && !discItems.some(i => i.media_type === t));
  if (needsFetch) loadDiscoverMore();
}

/** React to a global media-type pill change while Discover is open. */
function onDiscoverTypesChanged() {
  if (!discoverReady) return;
  if (syncDiscoverControls()) { loadDiscover(); return; }
  ensureDiscoverTypes();
  renderDiscover();
}

// Discover controls — every change refetches from the first page
discCategories.querySelectorAll('[data-disc-cat]').forEach(btn => {
  btn.addEventListener('click', () => {
    discCategory = btn.dataset.discCat;
    syncDiscoverControls();
    loadDiscover();
  });
});

discGenreSel.addEventListener('change', () => {
  discGenre = discGenreSel.value;
  loadDiscover();
});

discSortSel.addEventListener('change', () => {
  discSort = discSortSel.value;
  loadDiscover();
});

let discYearTimer = null;
discYearInput.addEventListener('input', () => {
  clearTimeout(discYearTimer);
  discYearTimer = setTimeout(loadDiscover, 450);
});

[[discExReality, 'reality'], [discExTalk, 'talk'], [discExNews, 'news']].forEach(([el, key]) => {
  el.addEventListener('change', () => {
    discEx[key] = el.checked;
    loadDiscover();
  });
});

discoverMoreBtn.addEventListener('click', loadDiscoverMore);

// Endless scrolling — pull the next page while the sentinel is near the viewport
const discObserver = new IntersectionObserver(entries => {
  if (!entries.some(e => e.isIntersecting)) return;
  if (!discoverReady || discoverBusy) return;
  if (discoverSection.classList.contains('hidden')) return;
  loadDiscoverMore();
}, { rootMargin: '400px 0px' });
discObserver.observe(discoverSentinel);

// ─────────────────────────────────────────────────────────────
// History
// ─────────────────────────────────────────────────────────────

const historySection   = $('history-section');
const historyError     = $('history-error');
const historyLoading   = $('history-loading');
const historyList      = $('history-list');
const historyCount     = $('history-count');
const historyEmpty     = $('history-empty');
const historyFooter    = $('history-footer');
const historyEnd       = $('history-end');
const historySentinel  = $('history-sentinel');
const historyMoreBtn   = $('history-more-btn');
const historyEventSel  = $('history-event-type');
const historySortSel   = $('history-sort');
const historyRefreshBtn= $('history-refresh-btn');
const historyClearBtn  = $('history-clear-btn');

const HISTORY_PAGE_SIZE = 30;

let historyItems        = [];     // accumulated events
let historyRendered     = 0;      // how many are already in the DOM
let historyCursor       = null;   // cursor for the next page
let historyHasMore      = false;
let historyTotal        = 0;      // filtered_total reported by the API
let historyQuery        = '';     // server-side media_name search
let historyEventType    = 'all';
let historyMediaType    = 'all';
let historySort         = 'newest';
let historyReady        = false;  // a page has been loaded successfully
let historyBusy         = false;  // a page request is in flight
let historyTypesBuilt   = false;  // the event-type dropdown is only filled once
let historySearchTimer  = null;
let historyGen          = 0;      // invalidates superseded requests
let historyLoadedKey    = null;   // header filter key of the currently loaded history

/** The header pills can't map to the API's single media_type — only send one when exactly one is picked. */
function historyTypeParam() {
  return activeTypes.size === 1 ? [...activeTypes][0] : 'all';
}

/** Header search text drives the history query. */
function historyHeaderQuery() {
  return searchInput.value.trim();
}

/** Identity of the header-controlled history filters (search text + media pills). */
function historyFilterKey() {
  return `${historyHeaderQuery()}|${historyTypeParam()}`;
}

/** Events that pass the header's media-type pills. */
function visibleHistoryEvents() {
  return historyItems.filter(ev => matchesActiveTypes(ev.media_type));
}

/** Reload history after a header change, but only while History is the open view. */
function refreshHistoryIfActive() {
  if (historySection.classList.contains('hidden')) return;
  clearTimeout(historySearchTimer);
  loadHistory();
}

/** Debounced variant used while the user is typing in the header search. */
function scheduleHistoryReload() {
  if (historySection.classList.contains('hidden')) return;
  clearTimeout(historySearchTimer);
  historySearchTimer = setTimeout(() => {
    if (!historySection.classList.contains('hidden')) loadHistory();
  }, 450);
}

/** "item-add" → "Item Add" (never hardcodes the available types). */
function historyEventLabel(type) {
  return titleCaseWords(String(type || '').replace(/-/g, ' '));
}

/** Absolute date an event happened, e.g. "12 Dec 2026". */
function historyEventDate(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Map an event type to a colour tone without assuming a fixed list of types. */
function historyEventTone(type) {
  const t = String(type || '').toLowerCase();
  if (t.includes('add') || t.includes('create') || t.includes('new')) return 'add';
  if (t.includes('remove') || t.includes('delete')) return 'remove';
  if (t.includes('update') || t.includes('change') || t.includes('edit')) return 'update';
  return '';
}

/** Friendly label for a `changes` key: "date_format" → "Date Format". */
function historyFieldLabel(field) {
  return titleCaseWords(String(field || '').replace(/_/g, ' '));
}

/** `changes` keys whose values are dates rather than plain text. */
const HISTORY_DATE_FIELDS = new Set(['airstamp', 'airdate', 'air_date', 'first_aired', 'release_date', 'released', 'date']);

/** Preferred display order for `changes` keys — keeps related fields together
    (e.g. season + number for episodes). Unknown keys keep their original order. */
const HISTORY_CHANGE_ORDER = ['name', 'season', 'number', 'airstamp', 'runtime', 'type', 'platforms', 'developer', 'date_format'];

function historyChangeRank(field) {
  const i = HISTORY_CHANGE_ORDER.indexOf(String(field || '').toLowerCase());
  return i === -1 ? HISTORY_CHANGE_ORDER.length : i;
}

/** Render a `changes` value of any type as a short, readable string. */
function historyChangeValue(field, v) {
  if (v === null || v === undefined || v === '') return '\u2014';

  // Lists (e.g. platforms) → comma-separated
  if (Array.isArray(v)) {
    const parts = v.filter(x => x !== null && x !== undefined && x !== '').map(x => historyChangeValue(field, x));
    return parts.length ? parts.join(', ') : '\u2014';
  }

  const key = String(field || '').toLowerCase();

  if (typeof v === 'string') {
    // Full timestamp (airstamp) → English date + a time that follows the
    // browser's clock (AM/PM only when the browser uses it), like the rest of the site.
    if (key === 'airstamp') {
      const d = new Date(v);
      if (!isNaN(d.getTime())) {
        const date = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
        const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        return `${date}, ${time}`;
      }
    }
    // Date-only fields → readable local date
    if (HISTORY_DATE_FIELDS.has(key)) {
      const d = new Date(v);
      if (!isNaN(d.getTime())) {
        return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
      }
    }
    if (key === 'type') return titleCaseWords(v);
  }

  if (key === 'runtime' && typeof v === 'number') return `${v} min`;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';

  if (typeof v === 'object') {
    try { return JSON.stringify(v); } catch (_) { return String(v); }
  }
  return String(v);
}

function historyPosterPlaceholder() {
  const ph = document.createElement('div');
  ph.className = 'history-poster-ph';
  ph.textContent = '?';
  return ph;
}

/** Open the matching media detail overlay for a history event. */
function openHistoryEvent(ev) {
  const type = ev.media_type;
  if (type !== 'movie' && type !== 'tv' && type !== 'game') return;
  const cached = watchlistData.find(i => String(i.id) === String(ev.media_id) && i.media_type === type);
  openDetailOverlay(ev.media_id, type, type === 'tv' ? (cached?.tvmaze_id ?? null) : null);
}

/**
 * Two-click confirm for a destructive button (mirrors the watchlist trash button).
 * The first click arms it, the second runs onConfirm; it auto-disarms after 3s.
 * `confirmLabel` is what the button shows while armed — pass a descriptive one so
 * the user knows exactly what is about to be deleted.
 */
function attachDeleteConfirm(btn, onConfirm, confirmLabel = '\u2715 Sure?') {
  const original = btn.innerHTML;
  let timer = null;

  const disarm = () => {
    clearTimeout(timer);
    btn.classList.remove('btn-trash--confirming');
    btn.innerHTML = original;
  };

  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (btn.classList.contains('btn-trash--confirming')) {
      disarm();
      onConfirm();
      return;
    }
    btn.classList.add('btn-trash--confirming');
    // Swap only the visible label so any sibling spinner node survives
    const label = btn.querySelector('.btn-text');
    if (label) label.textContent = confirmLabel;
    else btn.textContent = confirmLabel;
    timer = setTimeout(disarm, 3000);
  });
}

/** Delete a single history event. The list only changes once the API returns success. */
async function handleDeleteHistoryEvent(eventId, rowEl, btn) {
  if (!eventId) return;

  clearError(historyError);
  setBtnLoading(btn, true);

  const { ok, status, data } = await apiAuthDelete(`/history/delete?event_id=${encodeURIComponent(eventId)}`);

  // A missing event is still reported as success — anything else is a real failure
  if (!ok || data?.success === false) {
    setBtnLoading(btn, false);
    showError(historyError, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not delete this event. Please try again.');
    return;
  }

  // Confirmed — drop it from state, then animate the row out
  historyItems = historyItems.filter(ev => ev.event_id !== eventId);
  historyTotal = Math.max(0, historyTotal - 1);

  rowEl.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
  rowEl.style.opacity    = '0';
  rowEl.style.transform  = 'scale(0.97)';
  setTimeout(() => {
    renderHistory();
    finishHistory();
  }, 200);
}

/** Wipe the whole history. Nothing is cleared on screen until the API confirms success. */
async function handleClearHistory(btn) {
  clearError(historyError);
  setBtnLoading(btn, true);

  const { ok, status, data } = await apiAuthDelete('/history/clear');

  setBtnLoading(btn, false);

  if (!ok || data?.success === false) {
    showError(historyError, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not clear history. Please try again.');
    return;
  }

  historyItems    = [];
  historyRendered = 0;
  historyCursor   = null;
  historyHasMore  = false;
  historyTotal    = 0;
  historyReady    = false;
  historyList.innerHTML = '';
  hide(historyList);
  hide(historyFooter);
  hide(historyEnd);
  historyCount.textContent = '0';
  historyEmpty.textContent = 'No history yet.';
  show(historyEmpty);
}

function buildHistoryEvent(ev) {
  const row = document.createElement('div');
  row.className = 'history-event';
  row.setAttribute('role', 'listitem');

  const tone = historyEventTone(ev.event_type);
  if (tone) row.classList.add(`history-event--${tone}`);

  // Any real media type can be opened in the detail overlay
  if (ev.media_type === 'movie' || ev.media_type === 'tv' || ev.media_type === 'game') {
    row.classList.add('history-event--clickable');
    row.tabIndex = 0;
    row.addEventListener('click', () => openHistoryEvent(ev));
    row.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      openHistoryEvent(ev);
    });
  }

  // Poster
  const poster = document.createElement('div');
  poster.className = 'history-poster';
  if (ev.poster) {
    const img = document.createElement('img');
    img.src = ev.poster;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.replaceWith(historyPosterPlaceholder()));
    poster.appendChild(img);
  } else {
    poster.appendChild(historyPosterPlaceholder());
  }
  row.appendChild(poster);

  // Body
  const body = document.createElement('div');
  body.className = 'history-body';

  // Line 1 — media name + the date the event happened
  const top = document.createElement('div');
  top.className = 'history-top';

  const name = document.createElement('span');
  name.className = 'history-name';
  name.textContent = ev.media_name || '';
  top.appendChild(name);

  const time = document.createElement('span');
  time.className = 'history-time';
  time.textContent = historyEventDate(ev.event_time) || newsTimeAgo(ev.event_time);
  time.title = newsTimeAgo(ev.event_time);
  top.appendChild(time);

  body.appendChild(top);

  // Line 2 — media type + event type, kept on their own line
  const tags = document.createElement('div');
  tags.className = 'history-tags';

  if (ev.media_type) {
    const mt = document.createElement('span');
    mt.className = 'history-media-type';
    mt.textContent = ev.media_type === 'tv' ? 'TV' : titleCaseWords(ev.media_type);
    tags.appendChild(mt);
  }

  if (ev.event_type) {
    const et = document.createElement('span');
    et.className = 'history-event-type';
    const etTone = historyEventTone(ev.event_type);
    if (etTone) et.classList.add(`history-event-type--${etTone}`);
    et.textContent = historyEventLabel(ev.event_type);
    tags.appendChild(et);
  }

  if (tags.childElementCount) body.appendChild(tags);

  // Line 3 — what the event was
  const evName = document.createElement('span');
  evName.className = 'history-event-name';
  evName.textContent = ev.event_name || '';
  body.appendChild(evName);

  // Update diffs — old → new for each changed field, in a stable, related-first order
  const entries = (ev.changes && typeof ev.changes === 'object')
    ? Object.entries(ev.changes).sort((a, b) => historyChangeRank(a[0]) - historyChangeRank(b[0]))
    : [];
  if (entries.length) {
    const list = document.createElement('div');
    list.className = 'history-changes';

    entries.forEach(([field, pair]) => {
      const item = document.createElement('div');
      item.className = 'history-change';

      const key = document.createElement('span');
      key.className = 'history-change-field';
      key.textContent = historyFieldLabel(field);
      item.appendChild(key);

      const isPair   = pair && typeof pair === 'object' && !Array.isArray(pair);
      const oldValue = isPair ? pair.old : undefined;
      const newValue = isPair ? pair.new : pair;

      // Only show an "old →" side when there is a real previous value (add events have none)
      const hasOld = oldValue !== null && oldValue !== undefined && oldValue !== '';
      if (hasOld) {
        const oldEl = document.createElement('span');
        oldEl.className = 'history-change-old';
        oldEl.textContent = historyChangeValue(field, oldValue);
        item.appendChild(oldEl);

        const arrow = document.createElement('span');
        arrow.className = 'history-change-arrow';
        arrow.textContent = '\u2192';
        item.appendChild(arrow);
      }

      const newEl = document.createElement('span');
      newEl.className = 'history-change-new';
      newEl.textContent = historyChangeValue(field, newValue);
      item.appendChild(newEl);

      list.appendChild(item);
    });

    body.appendChild(list);
  }

  row.appendChild(body);

  // Per-event delete — never bubbles up to the row's "open detail" click
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'btn btn-trash history-delete-btn';
  del.title = 'Delete this event';
  del.setAttribute('aria-label', 'Delete this event');
  del.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><polyline points="3 6 5 6 21 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  attachDeleteConfirm(del, () => handleDeleteHistoryEvent(ev.event_id, row, del));
  row.appendChild(del);

  return row;
}

/** Fill the event-type filter once, using the types the API reports. */
function buildHistoryEventTypeOptions(types) {
  if (historyTypesBuilt || !Array.isArray(types) || !types.length) return;
  historyTypesBuilt = true;

  types.forEach(type => {
    if (!type || type === 'all') return;
    if (historyEventSel.querySelector(`option[value="${CSS.escape(type)}"]`)) return;

    const opt = document.createElement('option');
    opt.value = type;
    opt.textContent = historyEventLabel(type);
    historyEventSel.appendChild(opt);
  });

  historyEventSel.value = historyEventType;
}

function renderHistory({ append = false } = {}) {
  const visible = visibleHistoryEvents();

  // With 0 or 1 type picked the server already filtered, so filtered_total is exact.
  historyCount.textContent = String(activeTypes.size >= 2 ? visible.length : (historyTotal || visible.length));

  if (!visible.length) {
    historyList.innerHTML = '';
    historyRendered = 0;
    hide(historyList);
    historyEmpty.textContent = (historyQuery || historyEventType !== 'all' || activeTypes.size)
      ? 'No events match your filters.'
      : 'No history yet.';
    show(historyEmpty);
    return;
  }

  hide(historyEmpty);

  if (!append || historyRendered > visible.length) {
    historyList.innerHTML = '';
    historyRendered = 0;
  }
  for (let i = historyRendered; i < visible.length; i++) {
    historyList.appendChild(buildHistoryEvent(visible[i]));
  }
  historyRendered = visible.length;
  show(historyList);
}

/** Draw the end-of-list state once nothing else can be fetched. */
function finishHistory() {
  const visibleCount = visibleHistoryEvents().length;

  // Keep the footer/sentinel while more pages exist, even if nothing visible landed yet
  if (!visibleCount && !historyHasMore) {
    hide(historyFooter);
    return;
  }
  show(historyFooter);
  historyMoreBtn.classList.toggle('hidden', !historyHasMore);
  historyEnd.classList.toggle('hidden', historyHasMore || !visibleCount);
}

async function fetchHistoryPage() {
  // The header is the source of truth for the search text and media filter
  historyQuery     = historyHeaderQuery();
  historyMediaType = historyTypeParam();

  const params = new URLSearchParams();
  params.set('limit',      String(HISTORY_PAGE_SIZE));
  params.set('sort',       historySort);
  params.set('event_type', historyEventType);
  params.set('media_type', historyMediaType);
  if (historyQuery)  params.set('search', historyQuery);
  if (historyCursor) params.set('cursor', historyCursor);

  try {
    const res = await fetch(`${API}/history/get?${params.toString()}`, {
      method:  'POST',
      headers: { 'Authorization': `Bearer ${currentPassword}` },
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* empty body */ }
    return { ok: res.ok, status: res.status, data };
  } catch (_) {
    return { ok: false, status: 0, data: null };
  }
}

/** Append the next page. Superseded requests are dropped by the generation check. */
async function loadHistoryMore() {
  if (!historyHasMore) return;

  const gen = ++historyGen;
  historyBusy = true;
  hide(historyEnd);
  if (historyItems.length) show(historyFooter);
  setBtnLoading(historyMoreBtn, true);

  const { ok, status, data } = await fetchHistoryPage();
  if (gen !== historyGen) return;

  historyBusy = false;
  setBtnLoading(historyMoreBtn, false);
  hide(historyLoading);

  if (!ok) {
    hide(historyFooter);
    historyHasMore = false;
    showError(historyError, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not load history. Please try again.');
    return;
  }

  clearError(historyError);
  buildHistoryEventTypeOptions(data?.event_types);

  const events = Array.isArray(data?.history) ? data.history : [];
  historyItems.push(...events);
  historyCursor  = data?.next_cursor || null;
  historyHasMore = Boolean(data?.has_more) && Boolean(historyCursor);
  historyReady   = true;
  historyTotal   = Number.isFinite(data?.filtered_total) ? data.filtered_total : historyItems.length;

  renderHistory({ append: true });
  finishHistory();
  historyLoadedKey = historyFilterKey();
}

/** Reset the list and load the first page. */
async function loadHistory() {
  clearError(historyError);
  historyItems    = [];
  historyRendered = 0;
  historyCursor   = null;
  historyTotal    = 0;
  historyHasMore  = true;   // let the first request through
  historyReady    = false;
  historyList.innerHTML = '';
  hide(historyList);
  hide(historyEmpty);
  hide(historyFooter);
  hide(historyEnd);
  show(historyLoading);
  await loadHistoryMore();
}

// History controls — search text and media filter live in the header (see refreshHistoryIfActive)
historyEventSel.addEventListener('change', () => {
  historyEventType = historyEventSel.value;
  loadHistory();
});

historySortSel.addEventListener('change', () => {
  historySort = historySortSel.value;
  loadHistory();
});

historyRefreshBtn.addEventListener('click', async () => {
  setBtnLoading(historyRefreshBtn, true);
  await loadHistory();
  setBtnLoading(historyRefreshBtn, false);
});

// Clear-all uses the same two-click confirm as the per-event delete,
// with a descriptive label so it's clear the whole history is about to go
attachDeleteConfirm(historyClearBtn, () => handleClearHistory(historyClearBtn), 'Clear all history?');

historyMoreBtn.addEventListener('click', loadHistoryMore);

// Endless scrolling — pull the next page while the sentinel is near the viewport
const historyObserver = new IntersectionObserver(entries => {
  if (!entries.some(e => e.isIntersecting)) return;
  if (!historyReady || historyBusy || !historyHasMore) return;
  if (historySection.classList.contains('hidden')) return;
  loadHistoryMore();
}, { rootMargin: '400px 0px' });
historyObserver.observe(historySentinel);

// ─────────────────────────────────────────────────────────────
// News
// ─────────────────────────────────────────────────────────────

const newsSection    = $('news-section');
const newsError      = $('news-error');
const newsLoading    = $('news-loading');
const newsFeed       = $('news-feed');
const newsCount      = $('news-count');
const newsEmpty      = $('news-empty');
const newsFooter     = $('news-footer');
const newsEnd        = $('news-end');
const newsSentinel   = $('news-sentinel');
const newsMoreBtn    = $('news-more-btn');
const newsSearchIn   = $('news-search');
const newsSourceSel  = $('news-source');
const newsUpdated    = $('news-updated');
const newsRefreshBtn = $('news-refresh-btn');
const newsMakeBtn    = $('news-make-btn');
const newsStatus     = $('news-status');

const NEWS_PAGE_SIZE = 30;

let newsItems        = [];    // accumulated articles
let newsRendered     = 0;     // how many of them are already in the DOM
let newsOffset       = 0;
let newsHasMore      = false;
let newsQuery        = '';    // server-side title/summary search
let newsSource       = '';    // '' = every source
let newsReady        = false; // has a page been loaded successfully?
let newsBusy         = false; // a page request is in flight
let newsSourcesBuilt = false; // the source dropdown is only filled once
let newsSearchTimer  = null;
let newsStatusTimer  = null;
let newsGen          = 0;     // invalidates responses of superseded requests

/** "3h ago" style label, falling back to a date once it is over a week old. */
function newsTimeAgo(iso) {
  const then = new Date(iso);
  if (isNaN(then.getTime())) return '';
  const mins = Math.floor((Date.now() - then.getTime()) / 60000);
  if (mins < 1)  return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7)  return `${days}d ago`;
  return then.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Square site icon for an article's source, derived from its homepage. */
function newsSourceIcon(sourceUrl) {
  try {
    const host = new URL(sourceUrl).hostname.replace(/^www\./, '');
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
  } catch (_) {
    return null;
  }
}

/** Stand-in for a missing or broken thumbnail. */
function newsThumbPlaceholder(source) {
  const ph = document.createElement('div');
  ph.className = 'news-thumb-ph';
  ph.textContent = source || 'News';
  return ph;
}

function buildNewsCard(a) {
  const card = document.createElement('a');
  card.className = 'news-card';
  card.href      = a.url;
  card.target    = '_blank';
  card.rel       = 'noopener noreferrer';

  // Thumbnails arrive in every shape, so they are cropped into a fixed 16:9 box
  const thumb = document.createElement('div');
  thumb.className = 'news-thumb';
  if (a.thumbnail) {
    const img = document.createElement('img');
    img.src     = httpsUrl(a.thumbnail);
    img.alt     = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.replaceWith(newsThumbPlaceholder(a.source)));
    thumb.appendChild(img);
  } else {
    thumb.appendChild(newsThumbPlaceholder(a.source));
  }
  card.appendChild(thumb);

  const body = document.createElement('div');
  body.className = 'news-body';

  const meta = document.createElement('div');
  meta.className = 'news-meta';

  const iconUrl = newsSourceIcon(a.source_url);
  if (iconUrl) {
    const ico = document.createElement('img');
    ico.className = 'news-source-logo';
    ico.src     = iconUrl;
    ico.alt     = '';
    ico.loading = 'lazy';
    ico.addEventListener('error', () => ico.remove());
    meta.appendChild(ico);
  }

  const source = document.createElement('span');
  source.className = 'news-source';
  source.textContent = a.source || '';
  meta.appendChild(source);

  const time = newsTimeAgo(a.published);
  if (time) {
    const dot = document.createElement('span');
    dot.className = 'news-dot';
    dot.textContent = '\u00b7';
    meta.appendChild(dot);

    const when = document.createElement('span');
    when.className = 'news-time';
    when.textContent = time;
    meta.appendChild(when);
  }
  body.appendChild(meta);

  const title = document.createElement('h3');
  title.className = 'news-title';
  title.textContent = a.title || 'Untitled';
  body.appendChild(title);

  if (a.summary) {
    const summary = document.createElement('p');
    summary.className = 'news-summary';
    summary.textContent = a.summary;
    body.appendChild(summary);
  }

  card.appendChild(body);
  return card;
}

/** Fill the source dropdown from the list the endpoint reports (once). */
function buildNewsSourceOptions(sources) {
  if (newsSourcesBuilt || !Array.isArray(sources) || !sources.length) return;
  sources.forEach(name => {
    const opt = document.createElement('option');
    opt.value       = name;
    opt.textContent = name;
    newsSourceSel.appendChild(opt);
  });
  newsSourcesBuilt = true;
}

/** One page of articles, using the current search + source filter. */
async function fetchNewsPage() {
  const params = new URLSearchParams();
  params.set('limit',  String(NEWS_PAGE_SIZE));
  params.set('offset', String(newsOffset));
  if (newsQuery)  params.set('query', newsQuery);
  if (newsSource) params.set('source_filter', newsSource);

  try {
    const res = await fetch(`${API}/news/get?${params.toString()}`, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${currentPassword}`,
        'Content-Type':  'application/json',
      },
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* empty body */ }
    return { ok: res.ok, status: res.status, data };
  } catch (_) {
    return { ok: false, status: 0, data: null };
  }
}

/** Render (or extend) the feed from the accumulated articles. */
function renderNews({ append = false } = {}) {
  newsCount.textContent = newsItems.length;

  if (!newsItems.length) {
    newsFeed.innerHTML = '';
    newsRendered = 0;
    hide(newsFeed);
    newsEmpty.textContent = (newsQuery || newsSource)
      ? 'No articles match your search.'
      : 'No news articles yet.';
    show(newsEmpty);
    return;
  }

  hide(newsEmpty);

  // Only the tail needs drawing when appending to an unchanged list
  if (!append || newsRendered > newsItems.length) {
    newsFeed.innerHTML = '';
    newsRendered = 0;
  }
  for (let i = newsRendered; i < newsItems.length; i++) {
    newsFeed.appendChild(buildNewsCard(newsItems[i]));
  }
  newsRendered = newsItems.length;
  show(newsFeed);
}

/** Draw the end-of-feed state once nothing else can be fetched. */
function finishNews() {
  if (!newsItems.length) {
    hide(newsFooter);
    return;
  }
  show(newsFooter);
  newsMoreBtn.classList.toggle('hidden', !newsHasMore);
  newsEnd.classList.toggle('hidden', newsHasMore);
}

/** Append the next page. Superseded requests are dropped by the generation check. */
async function loadNewsMore() {
  if (!newsHasMore) return;

  const gen = ++newsGen;
  newsBusy = true;
  hide(newsEnd);
  if (newsItems.length) show(newsFooter);
  setBtnLoading(newsMoreBtn, true);

  const { ok, status, data } = await fetchNewsPage();
  if (gen !== newsGen) return;

  newsBusy = false;
  setBtnLoading(newsMoreBtn, false);
  hide(newsLoading);

  if (!ok) {
    hide(newsFooter);
    newsHasMore = false;
    showError(newsError, status === 401
      ? 'Session expired. Please re-login.'
      : 'Could not load news. Please try again.');
    return;
  }

  clearError(newsError);
  buildNewsSourceOptions(data?.sources);

  const articles = Array.isArray(data?.articles) ? data.articles : [];
  newsItems.push(...articles);
  newsOffset += articles.length;
  newsHasMore = Boolean(data?.has_more);
  newsReady   = true;

  const updated = newsTimeAgo(data?.last_updated);
  if (updated) {
    newsUpdated.textContent = `Updated ${updated}`;
    show(newsUpdated);
  } else {
    hide(newsUpdated);
  }

  renderNews({ append: true });
  finishNews();
}

/** Reset the feed and load the first page. */
async function loadNews() {
  clearError(newsError);
  newsItems    = [];
  newsRendered = 0;
  newsOffset   = 0;
  newsHasMore  = true;   // let the first request through
  newsReady    = false;
  newsFeed.innerHTML = '';
  hide(newsFeed);
  hide(newsEmpty);
  hide(newsFooter);
  hide(newsEnd);
  show(newsLoading);
  await loadNewsMore();
}

/** One-line feedback for the source update (auto-hides once it succeeds). */
function showNewsStatus(text, tone = 'ok') {
  clearTimeout(newsStatusTimer);

  if (!text) {
    newsStatus.textContent = '';
    hide(newsStatus);
    return;
  }

  newsStatus.textContent = text;
  newsStatus.classList.toggle('news-status--ok',      tone === 'ok');
  newsStatus.classList.toggle('news-status--pending', tone === 'pending');
  show(newsStatus);

  if (tone === 'ok') {
    newsStatusTimer = setTimeout(() => showNewsStatus(''), 8000);
  }
}

/**
 * /news/make re-crawls every source and rewrites the database, so it is only
 * ever triggered by the user. The feed is re-read afterwards.
 */
async function makeNews() {
  if (newsBusy) return;

  clearError(newsError);
  setBtnLoading(newsMakeBtn, true);
  showNewsStatus('Collecting articles from all sources\u2026', 'pending');

  let ok = false;
  let message = '';
  try {
    const res = await fetch(`${API}/news/make`, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${currentPassword}`,
        'Content-Type':  'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    ok      = res.ok && Boolean(data?.success);
    message = data?.message || '';
  } catch (_) {
    ok = false;
  }

  setBtnLoading(newsMakeBtn, false);

  if (!ok) {
    showNewsStatus('');
    showError(newsError, message || 'Could not update the news sources. Please try again.');
    return;
  }

  showNewsStatus(message || 'News sources updated.');
  await loadNews();
}

// News controls — search is debounced because it hits the API
newsSearchIn.addEventListener('input', () => {
  clearTimeout(newsSearchTimer);
  newsSearchTimer = setTimeout(() => {
    const next = newsSearchIn.value.trim();
    if (next === newsQuery) return;
    newsQuery = next;
    loadNews();
  }, 450);
});

newsSourceSel.addEventListener('change', () => {
  newsSource = newsSourceSel.value;
  loadNews();
});

newsRefreshBtn.addEventListener('click', async () => {
  setBtnLoading(newsRefreshBtn, true);
  await loadNews();
  setBtnLoading(newsRefreshBtn, false);
});

newsMakeBtn.addEventListener('click', makeNews);

newsMoreBtn.addEventListener('click', loadNewsMore);

// Endless scrolling — pull the next page while the sentinel is near the viewport
const newsObserver = new IntersectionObserver(entries => {
  if (!entries.some(e => e.isIntersecting)) return;
  if (!newsReady || newsBusy || !newsHasMore) return;
  if (newsSection.classList.contains('hidden')) return;
  loadNewsMore();
}, { rootMargin: '400px 0px' });
newsObserver.observe(newsSentinel);

// ─────────────────────────────────────────────────────────────
// Back to top
// ─────────────────────────────────────────────────────────────

const BACK_TO_TOP_AT = 500;

/** Show the button only when scrolled down and no overlay is covering the page. */
function syncBackToTop() {
  const visible = window.scrollY > BACK_TO_TOP_AT
    && detailOverlay.classList.contains('hidden');
  backToTopBtn.classList.toggle('hidden', !visible);
}

window.addEventListener('scroll', syncBackToTop, { passive: true });
backToTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

// ─────────────────────────────────────────────────────────────
// Detail deep links
// ─────────────────────────────────────────────────────────────

/** Open whatever detail the URL hash points at (run right after login). */
function applyInitialDetailHash() {
  const target = parseDetailHash();
  if (target) openDetailOverlay(target.id, target.type, null, true);
}

// ─────────────────────────────────────────────────────────────
// Calendar — day drawer
// ─────────────────────────────────────────────────────────────

function openDayDrawer(dateKey, dayItems) {
  const dateObj = parseKeyDate(dateKey);

  calDayDrawerTitle.textContent = dateObj.toLocaleDateString('en-US', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  calDayDrawerSub.textContent =
    `${relativeDayLabel(dateObj)} · ${dayItems.length} release${dayItems.length === 1 ? '' : 's'}`;

  calDayDrawerList.innerHTML = '';
  [...dayItems]
    .sort(compareCalendarItems)
    .forEach(it => calDayDrawerList.appendChild(buildCalendarRow(it)));

  show(calDayDrawer);
}

function closeDayDrawer() {
  hide(calDayDrawer);
}

calDayDrawerClose.addEventListener('click', closeDayDrawer);
calDayDrawerBackdrop.addEventListener('click', closeDayDrawer);

// ─────────────────────────────────────────────────────────────
// Watchlist — bulk select
// ─────────────────────────────────────────────────────────────

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** 'movie:550' style key — the same id in two media types stays distinct. */
function itemKey(id, mediaType) {
  return `${mediaType}:${id}`;
}

function parseItemKey(key) {
  const at = key.indexOf(':');
  return { type: key.slice(0, at), id: key.slice(at + 1) };
}

/** Reflect the selection count on the bulk bar and enable/disable its buttons. */
function syncBulkBar() {
  const n = selectedKeys.size;
  bulkCount.textContent  = `${n} selected`;
  bulkNotifOn.disabled   = n === 0;
  bulkNotifOff.disabled  = n === 0;
  bulkRemoveBtn.disabled = n === 0;
}

function setSelectMode(on) {
  selectMode = on;
  if (!on) selectedKeys.clear();

  selectBtn.classList.toggle('btn-ghost--active', on);
  selectBtn.setAttribute('aria-pressed', String(on));
  selectBtn.querySelector('.btn-text').textContent = on ? 'Done' : 'Select';

  bulkBar.classList.toggle('hidden', !on);
  hide(bulkStatus);
  document.body.classList.toggle('bulk-open', on);

  syncBulkBar();
  applyFiltersAndSort();   // redraw the cards with / without their checkboxes
  syncBackToTop();
}

function toggleSelection(card, item) {
  const key = itemKey(item.id, item.media_type);
  if (selectedKeys.has(key)) selectedKeys.delete(key);
  else selectedKeys.add(key);
  card.classList.toggle('watch-card--selected', selectedKeys.has(key));
  syncBulkBar();
}

/** Lock the bar's controls while a batch is running. */
function setBulkBusy(on, text = '') {
  bulkStatusText.textContent = text;
  bulkStatus.classList.toggle('hidden', !on);
  [bulkNotifOn, bulkNotifOff, bulkRemoveBtn, bulkCancelBtn].forEach(b => { b.disabled = on; });
  if (!on) syncBulkBar();
}

/**
 * Run the tasks one at a time with a pause between requests.
 * The backend has no bulk endpoint, so spacing the calls keeps us clear of rate limits.
 */
async function runBulkQueue(tasks, onProgress) {
  let done = 0, failed = 0, aborted = false;

  for (let i = 0; i < tasks.length; i++) {
    let res = null;
    try { res = await tasks[i](); } catch (_) { res = null; }

    if (res && res.status === 401) {   // session died mid-batch — stop the rest
      aborted = true;
      failed += tasks.length - i;
      break;
    }
    if (!res || res.ok === false) failed++;

    done++;
    if (onProgress) onProgress(done, tasks.length);
    if (i < tasks.length - 1) await sleep(BULK_STEP_DELAY);
  }

  return { done, failed, aborted };
}

/** Leave select mode once a batch finishes and surface any failures. */
function endBulkRun(failed, total, aborted, verb) {
  setBulkBusy(false);
  populateGenreFilter();
  setSelectMode(false);

  if (aborted)     showError(watchlistError, 'Session expired. Please re-login.');
  else if (failed) showError(watchlistError, `${failed} of ${total} could not be ${verb}.`);
}

async function bulkRemoveSelected() {
  const targets = [...selectedKeys].map(parseItemKey);
  if (!targets.length) return;

  setBulkBusy(true, `Removing 0/${targets.length}…`);
  const { failed, aborted } = await runBulkQueue(
    targets.map(t => async () => {
      const { ok, status } = await apiPost('/remove', {
        password:  currentPassword,
        movieId:   String(t.id),
        movieType: t.type,
      });
      if (ok) {
        watchlistData = watchlistData.filter(
          i => !(String(i.id) === String(t.id) && i.media_type === t.type)
        );
      }
      return { ok, status };
    }),
    (done, total) => { bulkStatusText.textContent = `Removing ${done}/${total}…`; }
  );

  endBulkRun(failed, targets.length, aborted, 'removed');
}

async function bulkSetNotifications(enabled) {
  const targets = [...selectedKeys].map(parseItemKey);
  if (!targets.length) return;

  setBulkBusy(true, `Updating 0/${targets.length}…`);
  const { failed, aborted } = await runBulkQueue(
    targets.map(t => async () => {
      const { ok, status, data } = await apiPost('/toggle/notification', {
        password:              currentPassword,
        movieId:               String(t.id),
        movieType:             t.type,
        notifications_enabled: enabled,
      });
      if (ok) {
        const item = watchlistData.find(
          i => String(i.id) === String(t.id) && i.media_type === t.type
        );
        if (item) item.notifications = data?.notification_status === true;
      }
      return { ok, status };
    }),
    (done, total) => { bulkStatusText.textContent = `Updating ${done}/${total}…`; }
  );

  endBulkRun(failed, targets.length, aborted, 'updated');
}

selectBtn.addEventListener('click', () => setSelectMode(!selectMode));
clearPinsBtn.addEventListener('click', () => handleClearPins(clearPinsBtn, watchlistError));
bulkCancelBtn.addEventListener('click', () => setSelectMode(false));
bulkRemoveBtn.addEventListener('click', bulkRemoveSelected);
bulkNotifOn.addEventListener('click', () => bulkSetNotifications(true));
bulkNotifOff.addEventListener('click', () => bulkSetNotifications(false));

// ─────────────────────────────────────────────────────────────
// Watchlist header — mobile ⋯ menu holding Stremio Sync + Select
// ─────────────────────────────────────────────────────────────

const watchlistMoreBtn = $('watchlist-more-btn');
const watchlistActions = $('watchlist-actions');

function closeWatchlistMenu() {
  if (!watchlistActions.classList.contains('open')) return;
  watchlistActions.classList.remove('open');
  watchlistMoreBtn.setAttribute('aria-expanded', 'false');
}

watchlistMoreBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = watchlistActions.classList.toggle('open');
  watchlistMoreBtn.setAttribute('aria-expanded', String(open));
});

// Tapping anywhere outside the menu closes it
document.addEventListener('click', e => {
  if (!watchlistActions.classList.contains('open')) return;
  if (watchlistActions.contains(e.target) || watchlistMoreBtn.contains(e.target)) return;
  closeWatchlistMenu();
});

// Picking an action inside the menu closes it
watchlistActions.addEventListener('click', e => {
  if (e.target.closest('button')) closeWatchlistMenu();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeWatchlistMenu();
});

// ─────────────────────────────────────────────────────────────
// Auto-login with the saved password (skip the overlay on return visits)
// ─────────────────────────────────────────────────────────────

(function autoLogin() {
  let saved = null;
  try { saved = localStorage.getItem(SAVED_PASSWORD_KEY); } catch (_) { /* storage unavailable */ }
  if (!saved) return;
  passwordInput.value = saved;
  handleLogin();
})();
