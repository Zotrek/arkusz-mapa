/** Skrypt mapy: obsługa filtrów w panelu wyszukiwania. */

export function filtersUiBrowserScript(): string {
  return `    function mapPointMatchesSearchMap(p, query) {
      return mapPointMatchesSearch(p.adres, (p.searchLabels || []).map(String), query);
    }
    function mapPointMatchesZbiorkaFilterMap(zbiorka, mode) {
      return mapPointMatchesZbiorkaFilter(zbiorka == null ? '' : String(zbiorka), mode);
    }
    function getZbiorkaFilterMode() {
      var el = document.querySelector('input[name="map-zbiorka-filter"]:checked');
      return el ? String(el.value) : 'wszystkie';
    }
    function normalizeWgHarmonogramuMap(raw) {
      return normalizeWgHarmonogramu(raw);
    }
    function mapPointMatchesWgHarmonogramuFilterMap(wgHarmonogramu, mode) {
      return mapPointMatchesWgHarmonogramuFilter(wgHarmonogramu, mode);
    }
    function getWgHarmonogramuFilterMode() {
      var el = document.querySelector('input[name="map-harmonogram-filter"]:checked');
      return el ? String(el.value) : 'wszystkie';
    }
    function mapPointMatchesAutomatykaTmsFilterMap(automatykaTms, mode) {
      return mapPointMatchesAutomatykaTmsFilter(automatykaTms, mode);
    }
    function getAutomatykaTmsFilterMode() {
      var el = document.querySelector('input[name="map-automatyka-filter"]:checked');
      return el ? String(el.value) : 'wszystkie';
    }
    function mapPointMatchesWojewodztwoFilterMap(woj, selected) {
      return mapPointMatchesWojewodztwoFilter(woj, selected);
    }
    function getWojewodztwoFilterSelection() {
      var boxes = document.querySelectorAll('input[name="map-wojewodztwo-filter"]:checked');
      var out = [];
      for (var i = 0; i < boxes.length; i++) {
        out.push(String(boxes[i].value));
      }
      return out;
    }
    function formatWojewodztwoFilterSummaryMap(selected) {
      return formatWojewodztwoFilterSummary(selected);
    }
    function mapPointMatchesPrzewoznikFilterMap(ktoOdbiera, selected, query, neverHadTransport) {
      return mapPointMatchesPrzewoznikFilter(ktoOdbiera, selected, query, neverHadTransport);
    }
    function getPrzewoznikSearchQuery() {
      var el = document.getElementById('map-przewoznik-search');
      return el ? String(el.value) : '';
    }
    function getPrzewoznikFilterSelection() {
      var boxes = document.querySelectorAll('input[name="map-przewoznik-filter"]:checked');
      var out = [];
      for (var i = 0; i < boxes.length; i++) {
        out.push(String(boxes[i].value));
      }
      return out;
    }
    /** Ostatni przewoźnik z rejestru. Zanim rejestr dojdzie, filtr nie chowa punktów. */
    function mapPointMatchesPrzewoznikNow(p) {
      if (!transportApiEnabled || !window.__transportDatesOk) return true;
      var info = getPointTransportLastInfo(p);
      var kto = info && info.ktoOdbiera ? String(info.ktoOdbiera) : '';
      return mapPointMatchesPrzewoznikFilterMap(
        kto,
        getPrzewoznikFilterSelection(),
        getPrzewoznikSearchQuery(),
        !info
      );
    }
    function updatePrzewoznikFilterSummary() {
      var labelEl = document.getElementById('map-przewoznik-summary');
      if (!labelEl) return;
      var boxes = document.querySelectorAll('input[name="map-przewoznik-filter"]:checked');
      var labels = [];
      for (var i = 0; i < boxes.length; i++) {
        labels.push(boxes[i].getAttribute('data-label') || boxes[i].value);
      }
      labelEl.textContent = formatWojewodztwoFilterSummaryMap(labels);
    }
    function applyPrzewoznikListSearch() {
      var q = normalizeForAddressSearch(getPrzewoznikSearchQuery());
      var inputs = document.querySelectorAll('input[name="map-przewoznik-filter"]');
      for (var i = 0; i < inputs.length; i++) {
        var label = inputs[i].parentNode;
        var text = inputs[i].getAttribute('data-label') || '';
        var show = !q || normalizeForAddressSearch(text).indexOf(q) >= 0;
        if (label && label.style) label.style.display = show ? '' : 'none';
      }
    }
    function renderPrzewoznikFilterOptions() {
      var box = document.getElementById('map-przewoznik-options');
      if (!box) return;
      var selected = getPrzewoznikFilterSelection();
      var html = '';
      if (!window.__transportDatesLoaded) {
        html = '<div class="map-przewoznik-empty">Wczytuję rejestr…</div>';
      } else if (!window.__transportDatesOk) {
        html = '<div class="map-przewoznik-empty">Nie udało się wczytać rejestru.</div>';
      } else {
        var labels = [];
        var kto = window.__transportKtoOdbieraByKey || {};
        var keys = Object.keys(kto);
        for (var i = 0; i < keys.length; i++) {
          if (kto[keys[i]]) labels.push(String(kto[keys[i]]));
        }
        var items = uniquePrzewoznicy(labels);
        var brakKey = brakPrzewoznikaFilterKey();
        var brakLabel = brakPrzewoznikaFilterLabel();
        var brakChecked = selected.indexOf(brakKey) >= 0 ? ' checked' : '';
        html = '<label><input type="checkbox" name="map-przewoznik-filter" value="'
          + escapeHtmlMap(brakKey) + '" data-label="' + escapeHtmlMap(brakLabel) + '"'
          + brakChecked + ' /> ' + escapeHtmlMap(brakLabel) + '</label>';
        if (items.length === 0) {
          html += '<div class="map-przewoznik-empty">Brak przewoźników w rejestrze.</div>';
        } else {
          for (var j = 0; j < items.length; j++) {
            var item = items[j];
            var checked = selected.indexOf(item.key) >= 0 ? ' checked' : '';
            html += '<label><input type="checkbox" name="map-przewoznik-filter" value="'
              + escapeHtmlMap(item.key) + '" data-label="' + escapeHtmlMap(item.label) + '"'
              + checked + ' /> ' + escapeHtmlMap(item.label) + '</label>';
          }
        }
      }
      box.innerHTML = html;
      var inputs = box.querySelectorAll('input[name="map-przewoznik-filter"]');
      for (var n = 0; n < inputs.length; n++) {
        inputs[n].addEventListener('change', function () {
          updatePrzewoznikFilterSummary();
          applyAddressSearch();
        });
      }
      applyPrzewoznikListSearch();
      updatePrzewoznikFilterSummary();
    }
    function clearPrzewoznikFilter() {
      var input = document.getElementById('map-przewoznik-search');
      if (input) input.value = '';
      var boxes = document.querySelectorAll('input[name="map-przewoznik-filter"]');
      for (var i = 0; i < boxes.length; i++) {
        boxes[i].checked = false;
      }
      applyPrzewoznikListSearch();
      updatePrzewoznikFilterSummary();
      setPrzewoznikDropdownOpen(false);
    }
    function updateWojewodztwoFilterSummary() {
      var labelEl = document.getElementById('map-wojewodztwo-summary');
      if (!labelEl) return;
      labelEl.textContent = formatWojewodztwoFilterSummaryMap(getWojewodztwoFilterSelection());
    }
    function clearWojewodztwoFilter() {
      var boxes = document.querySelectorAll('input[name="map-wojewodztwo-filter"]');
      for (var i = 0; i < boxes.length; i++) {
        boxes[i].checked = false;
      }
      updateWojewodztwoFilterSummary();
    }
    function clearAllMapFilters() {
      var inputEl = document.getElementById('map-address-search');
      if (inputEl) inputEl.value = '';
      var zDefault = document.querySelector('input[name="map-zbiorka-filter"][value="wszystkie"]');
      if (zDefault) zDefault.checked = true;
      var hDefault = document.querySelector('input[name="map-harmonogram-filter"][value="wszystkie"]');
      if (hDefault) hDefault.checked = true;
      var aDefault = document.querySelector('input[name="map-automatyka-filter"][value="wszystkie"]');
      if (aDefault) aDefault.checked = true;
      clearWojewodztwoFilter();
      clearPrzewoznikFilter();
      setWojewodztwoDropdownOpen(false);
      applyAddressSearch();
    }
    function setWojewodztwoDropdownOpen(open) {
      var drop = document.getElementById('map-wojewodztwo-dropdown');
      var btn = document.getElementById('map-wojewodztwo-toggle');
      if (open) setPrzewoznikDropdownOpen(false);
      if (!drop || !btn) return;
      if (open) drop.classList.add('is-open');
      else drop.classList.remove('is-open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    function setPrzewoznikDropdownOpen(open) {
      var drop = document.getElementById('map-przewoznik-dropdown');
      var btn = document.getElementById('map-przewoznik-toggle');
      if (open) setWojewodztwoDropdownOpen(false);
      if (!drop || !btn) return;
      if (open) drop.classList.add('is-open');
      else drop.classList.remove('is-open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        var searchEl = document.getElementById('map-przewoznik-search');
        if (searchEl) searchEl.focus();
      }
    }
    function setMarkerClickable(marker, clickable) {
      var el = marker.getElement ? marker.getElement() : null;
      if (el) el.style.pointerEvents = clickable ? '' : 'none';
    }
`;
}
