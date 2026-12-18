/**
 * Testy TDD dla Fazy 6 – generowanie mapy HTML.
 *
 * Wymagania:
 *   REQ-6.1: szablon Leaflet + granice województw (GeoJSON)
 *   REQ-6.2: dane geokodowane wstrzyknięte do mapy (adres, count, lat, lng, woj)
 *   REQ-6.3: nazwa pliku mapa_YYYY-MM-DD_HH-mm-ss.html (czas w strefie Europe/Warsaw)
 *   REQ-6.4: zapis pliku do OUTPUT_DIR
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, it, expect, vi } from 'vitest';
import type { GeocodedAddress } from './phase5';
import type { SheetRow } from './sheets';
import {
  formatTimestampForFileName,
  formatGeneratedAtLabel,
  buildMapFileName,
  buildMapHtml,
  executePhase6,
} from './phase6';
import { docGenerateBrowserScript } from './map/browser/docGenerate.js';
import { docModalBrowserScript } from './map/browser/docModal.js';
import {
  MAP_SEARCH_FIT_PADDING,
  MAP_SEARCH_INPUT_DEBOUNCE_MS,
  MAP_SEARCH_SINGLE_MATCH_ZOOM,
  PIN_SEPARATE_ZOOM,
} from './map/browser/bootstrap';
import { PIN_BORDER_NO_TRANSPORT, PIN_RING_NO_TRANSPORT } from './map/browser/mapCore';
import {
  MAP_MARKER_CLUSTER_MAX_M,
  PIN_GAP_PX,
  PIN_ICON_PX,
  buildCloseGeocodedAddressPairs,
  findCloseMapPointPairs,
  haversineMeters,
  separateOverlappingPoints,
  spreadCloseMarkerPositions,
} from './map/geometry';
import { uniquePodmiotyHandloweFromRows } from './map/mapPoint';
import {
  addressMatchesSearch,
  brakPrzewoznikaFilterKey,
  brakPrzewoznikaFilterLabel,
  buildTransportShopKey,
  formatWojewodztwoFilterSummary,
  mapPointMatchesPrzewoznikFilter,
  mapPointMatchesSearch,
  mapPointMatchesWgHarmonogramuFilter,
  mapPointMatchesAutomatykaTmsFilter,
  mapPointMatchesWojewodztwoFilter,
  mapPointMatchesZbiorkaFilter,
  normalizeForAddressSearch,
  normalizeWojewodztwoLabel,
  podwykoOptionMatchesSearch,
  resolveTransportCutoffMsForPoint,
  resolveTransportLastForPoint,
  uniquePrzewoznicy,
  uniqueWojewodztwaFromMapPoints,
} from './map/searchFilters';
import { isBolecinPlace } from './harmonogramGroup';
import { addressWithCommaAfterLocality } from './sheets';
import { mapSharedBrowserScript } from './map/sharedBrowserScript';
import {
  aggregateRodzajZbiorkiFromSealRows,
  buildDocListaPlombFields,
  defaultDateZaladunkuYmd,
  filterSealRowsByMinClosureDate,
  formatRodzajZbiorkiForDoc,
  parseDataZamknieciaWorkaToSortMs,
  resolveCollectibleSealCount,
} from './wordMapSupport';
import { classifyMapPointZbiorka, normalizeWgHarmonogramu } from './zbiorkaClassify';
import { functionSourceForBrowser, routeNameBrowserScript } from './routeName';
import { routeProtocolBrowserScript } from './routeProtocol';

function makeSheetRow(overrides: Partial<SheetRow> = {}): SheetRow {
  return {
    sourceRowIndex: overrides.sourceRowIndex ?? 2,
    podmiotHandlowy: overrides.podmiotHandlowy ?? '',
    sklep: overrides.sklep ?? '',
    gmina: overrides.gmina ?? '',
    numerPlomby: overrides.numerPlomby ?? '',
    dataZamknieciaWorka: overrides.dataZamknieciaWorka ?? '',
    zbiorka: overrides.zbiorka ?? '',
    wgHarmonogramu: overrides.wgHarmonogramu ?? '',
    dniHarmonogramu: overrides.dniHarmonogramu ?? '',
    firmaTransportowa: overrides.firmaTransportowa ?? '',
    automatykaTms: overrides.automatykaTms ?? '',
    raw: overrides.raw ?? [],
    address: overrides.address ?? '62-320 Miłosław Leśna 1',
    kodPocztowy: overrides.kodPocztowy ?? '62-320',
    miasto: overrides.miasto ?? 'Miłosław',
    ulica: overrides.ulica ?? 'Leśna',
    ulicaRaw: overrides.ulicaRaw ?? overrides.ulica ?? 'Leśna',
    numerBudynku: overrides.numerBudynku ?? '1',
  };
}

function sampleGeocoded(): GeocodedAddress[] {
  return [
    {
      address: '62-320 Miłosław os. Władysława Łokietka 18',
      count: 5,
      lat: 52.206,
      lng: 17.489,
      wojewodztwo: 'Wielkopolskie',
      rows: [],
    },
    {
      address: '02-785 Warszawa Surowieckiego 10',
      count: 2,
      lat: 52.159,
      lng: 21.031,
      wojewodztwo: 'Mazowieckie',
      rows: [],
    },
  ];
}

function sampleUncertainGeocoded(): GeocodedAddress[] {
  return [
    {
      address: '34-700 Rabka Chopina 16',
      count: 1,
      lat: 49.609,
      lng: 19.966,
      wojewodztwo: 'Małopolskie',
      rows: [],
    },
  ];
}

describe('phase6', () => {
  describe('marker spread', () => {
    it('test_spreadCloseMarkerPositions_when_two_points_same_coords_should_offset_markers', () => {
      const base = { lat: 52.2, lng: 21.0 };
      const spread = spreadCloseMarkerPositions([
        { ...base, id: 'a' },
        { ...base, id: 'b' },
      ]);
      expect(spread[0]!.lat).toBe(52.2);
      expect(spread[0]!.lng).toBe(21.0);
      expect(spread[1]!.lat).toBe(52.2);
      expect(haversineMeters(spread[0]!.markerLat, spread[0]!.markerLng, spread[1]!.markerLat, spread[1]!.markerLng)).toBeGreaterThan(
        30,
      );
    });

    it('test_separateOverlappingPoints_when_two_pins_share_a_pixel_should_leave_a_gap', () => {
      const minDistance = PIN_ICON_PX + PIN_GAP_PX;
      const placed = separateOverlappingPoints(
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
        minDistance,
      );
      expect(Math.hypot(placed[1]!.x - placed[0]!.x, placed[1]!.y - placed[0]!.y)).toBeGreaterThanOrEqual(minDistance - 0.01);
    });

    it('test_separateOverlappingPoints_when_icons_already_overlap_should_push_them_apart', () => {
      const minDistance = PIN_ICON_PX + PIN_GAP_PX;
      const placed = separateOverlappingPoints(
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        minDistance,
      );
      expect(Math.hypot(placed[1]!.x - placed[0]!.x, placed[1]!.y - placed[0]!.y)).toBeGreaterThanOrEqual(minDistance - 0.01);
    });

    it('test_separateOverlappingPoints_when_pins_are_far_apart_should_keep_positions', () => {
      const placed = separateOverlappingPoints(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        PIN_ICON_PX + PIN_GAP_PX,
      );
      expect(placed).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ]);
    });

    it('test_separateOverlappingPoints_when_several_pins_share_a_pixel_should_keep_every_pair_apart', () => {
      const minDistance = PIN_ICON_PX + PIN_GAP_PX;
      const placed = separateOverlappingPoints(
        Array.from({ length: 8 }, () => ({ x: 20, y: 20 })),
        minDistance,
      );
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          expect(Math.hypot(placed[j]!.x - placed[i]!.x, placed[j]!.y - placed[i]!.y)).toBeGreaterThanOrEqual(
            minDistance - 0.01,
          );
        }
      }
    });

    it('test_separateOverlappingPoints_when_dense_grid_would_stop_early_should_separate_every_pin', () => {
      const minDistance = PIN_ICON_PX + PIN_GAP_PX;
      const packed = Array.from({ length: 80 }, (_, index) => ({
        x: (index % 10) * 6,
        y: Math.floor(index / 10) * 6,
      }));
      packed.push({ x: 5000, y: 5000 });
      const placed = separateOverlappingPoints(packed, minDistance);
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          expect(Math.hypot(placed[j]!.x - placed[i]!.x, placed[j]!.y - placed[i]!.y)).toBeGreaterThanOrEqual(
            minDistance - 0.01,
          );
        }
      }
      expect(placed[80]).toEqual({ x: 5000, y: 5000 });
    });

    it('test_spreadCloseMarkerPositions_when_points_far_apart_should_keep_marker_coords', () => {
      const spread = spreadCloseMarkerPositions([
        { lat: 52.2, lng: 21.0 },
        { lat: 52.3, lng: 21.1 },
      ]);
      expect(spread[0]!.markerLat).toBe(52.2);
      expect(spread[0]!.markerLng).toBe(21.0);
      expect(spread[1]!.markerLat).toBe(52.3);
      expect(spread[1]!.markerLng).toBe(21.1);
    });

    it('test_findCloseMapPointPairs_when_within_20m_should_list_pair', () => {
      const pairs = findCloseMapPointPairs([
        { lat: 50.0, lng: 20.0 },
        { lat: 50.0, lng: 20.0001 },
      ]);
      expect(pairs).toHaveLength(1);
      expect(pairs[0]!.distanceM).toBeLessThanOrEqual(MAP_MARKER_CLUSTER_MAX_M);
    });

    it('test_buildCloseGeocodedAddressPairs_when_two_same_coords_should_return_row_with_addresses', () => {
      const base = {
        count: 1,
        lat: 52.1,
        lng: 21.0,
        wojewodztwo: 'Mazowieckie',
        rows: [] as SheetRow[],
      };
      const pairs = buildCloseGeocodedAddressPairs(
        [{ ...base, address: 'Adres A' }],
        [{ ...base, address: 'Adres B' }],
      );
      expect(pairs).toHaveLength(1);
      expect(pairs[0]!.adresA).toBe('Adres A');
      expect(pairs[0]!.adresB).toBe('Adres B');
      expect(pairs[0]!.odlegloscM).toBe(0);
    });
  });

  describe('address search helpers', () => {
    it('test_normalizeForAddressSearch_when_diacritics_should_fold_and_lower', () => {
      expect(normalizeForAddressSearch('Łódź')).toBe('lodz');
      expect(normalizeForAddressSearch('  WaWa  ')).toBe('wawa');
    });

    it('test_normalizeForAddressSearch_when_al_pl_sw_should_match_map_form', () => {
      expect(normalizeForAddressSearch('51-602 Wrocław al. Kochanowskiego 33')).toBe(
        normalizeForAddressSearch('51-602 Wrocław Kochanowskiego 33'),
      );
      expect(normalizeForAddressSearch('50-252 Wrocław Św. Wincentego 1')).toBe(
        normalizeForAddressSearch('50-252 Wrocław Świętego Wincentego 1'),
      );
    });

    it('test_addressMatchesSearch_when_partial_city_should_match', () => {
      expect(addressMatchesSearch('62-320 Miłosław os. Władysława Łokietka 18', 'miloslaw')).toBe(true);
      expect(addressMatchesSearch('62-320 Miłosław os. Władysława Łokietka 18', 'lokietka')).toBe(true);
    });

    it('test_addressMatchesSearch_when_empty_query_should_match_all', () => {
      expect(addressMatchesSearch('ul. Test 1', '   ')).toBe(true);
      expect(addressMatchesSearch('ul. Test 1', '')).toBe(true);
    });

    it('test_addressMatchesSearch_when_no_substring_should_be_false', () => {
      expect(addressMatchesSearch('62-320 Miłosław', 'Warszawa')).toBe(false);
    });

    it('test_mapPointMatchesSearch_when_query_in_podmiot_should_match', () => {
      expect(
        mapPointMatchesSearch('00-001 Warszawa ul. Inna 1', ['Biedronka SA'], 'biedronka'),
      ).toBe(true);
    });

    it('test_uniquePodmiotyHandloweFromRows_when_rows_given_should_deduplicate_column_a', () => {
      const rows = [
        makeSheetRow({ podmiotHandlowy: 'ACME Sp. z o.o.', sklep: 'Sklep A' }),
        makeSheetRow({ podmiotHandlowy: 'ACME Sp. z o.o.', sklep: 'Sklep B' }),
        makeSheetRow({ podmiotHandlowy: 'Inna firma', sklep: '' }),
        makeSheetRow({ podmiotHandlowy: '  ', sklep: 'Tylko sklep' }),
      ];
      expect(uniquePodmiotyHandloweFromRows(rows)).toEqual(['ACME Sp. z o.o.', 'Inna firma']);
    });

    it('test_mapPointMatchesSearch_when_query_in_sklep_should_match', () => {
      expect(
        mapPointMatchesSearch('00-001 Warszawa ul. Inna 1', ['PH', 'Sklep przy Rynku'], 'rynku'),
      ).toBe(true);
    });

    it('test_podwykoOptionMatchesSearch_when_fragment_in_label_or_dane_should_match', () => {
      expect(
        podwykoOptionMatchesSearch('BLUECARGO', 'BLUECARGO Sp. ul. Rajska 1, Kraków', 'blue'),
      ).toBe(true);
      expect(
        podwykoOptionMatchesSearch('BLUECARGO', 'BLUECARGO Sp. ul. Rajska 1, Kraków', 'carg'),
      ).toBe(true);
      expect(
        podwykoOptionMatchesSearch('BLUECARGO', 'BLUECARGO Sp. ul. Rajska 1, Kraków', 'rajska'),
      ).toBe(true);
      expect(podwykoOptionMatchesSearch('Janex', 'Janex — pełne dane', 'janex')).toBe(true);
      expect(podwykoOptionMatchesSearch('Janex', 'Janex — pełne dane', 'pelne')).toBe(true);
    });

    it('test_podwykoOptionMatchesSearch_when_no_match_should_be_false', () => {
      expect(podwykoOptionMatchesSearch('BLUECARGO', 'Kraków', 'warszawa')).toBe(false);
    });

    it('test_podwykoOptionMatchesSearch_when_empty_query_should_match_all', () => {
      expect(podwykoOptionMatchesSearch('A', 'B', '')).toBe(true);
    });

    it('test_mapPointMatchesSearch_when_query_not_in_any_field_should_be_false', () => {
      expect(
        mapPointMatchesSearch('62-320 Miłosław Leśna 1', ['Firma X'], 'Warszawa'),
      ).toBe(false);
    });

    it('test_mapPointMatchesSearch_when_empty_query_should_match_all', () => {
      expect(mapPointMatchesSearch('x', [], '  ')).toBe(true);
    });
  });

  describe('zbiorka filter', () => {
    it('test_classifyMapPointZbiorka_when_reczna_and_maszyna_should_return_obie', () => {
      expect(classifyMapPointZbiorka('Ręczna / Maszyna')).toBe('obie');
    });

    it('test_classifyMapPointZbiorka_when_only_reczna_should_return_reczna', () => {
      expect(classifyMapPointZbiorka('Ręczna')).toBe('reczna');
    });

    it('test_classifyMapPointZbiorka_when_only_maszyna_should_return_maszyna', () => {
      expect(classifyMapPointZbiorka('Maszyna')).toBe('maszyna');
    });

    it('test_mapPointMatchesZbiorkaFilter_when_wszystkie_should_match_any_point', () => {
      expect(mapPointMatchesZbiorkaFilter('Ręczna / Maszyna', 'wszystkie')).toBe(true);
      expect(mapPointMatchesZbiorkaFilter('Ręczna', 'wszystkie')).toBe(true);
      expect(mapPointMatchesZbiorkaFilter(undefined, 'wszystkie')).toBe(true);
    });

    it('test_mapPointMatchesZbiorkaFilter_when_obie_should_match_both_modes_only', () => {
      expect(mapPointMatchesZbiorkaFilter('Ręczna / Maszyna', 'obie')).toBe(true);
      expect(mapPointMatchesZbiorkaFilter('Ręczna', 'obie')).toBe(false);
      expect(mapPointMatchesZbiorkaFilter('Maszyna', 'obie')).toBe(false);
    });

    it('test_mapPointMatchesZbiorkaFilter_when_reczna_mode_should_match_reczna_only', () => {
      expect(mapPointMatchesZbiorkaFilter('Ręczna', 'reczna')).toBe(true);
      expect(mapPointMatchesZbiorkaFilter('Ręczna / Maszyna', 'reczna')).toBe(false);
    });

    it('test_mapPointMatchesZbiorkaFilter_when_maszyna_mode_should_match_maszyna_only', () => {
      expect(mapPointMatchesZbiorkaFilter('Maszyna', 'maszyna')).toBe(true);
      expect(mapPointMatchesZbiorkaFilter('Ręczna / Maszyna', 'maszyna')).toBe(false);
    });
  });

  describe('wg harmonogramu filter', () => {
    it('test_normalizeWgHarmonogramu_when_tak_nie_should_normalize', () => {
      expect(normalizeWgHarmonogramu('tak')).toBe('tak');
      expect(normalizeWgHarmonogramu(' Tak ')).toBe('tak');
      expect(normalizeWgHarmonogramu('NIE')).toBe('nie');
      expect(normalizeWgHarmonogramu('')).toBe('');
      expect(normalizeWgHarmonogramu('może')).toBe('');
    });

    it('test_mapPointMatchesWgHarmonogramuFilter_when_modes_should_match', () => {
      expect(mapPointMatchesWgHarmonogramuFilter('tak', 'wszystkie')).toBe(true);
      expect(mapPointMatchesWgHarmonogramuFilter('', 'wszystkie')).toBe(true);
      expect(mapPointMatchesWgHarmonogramuFilter('tak', 'tak')).toBe(true);
      expect(mapPointMatchesWgHarmonogramuFilter('nie', 'tak')).toBe(false);
      expect(mapPointMatchesWgHarmonogramuFilter('nie', 'nie')).toBe(true);
      expect(mapPointMatchesWgHarmonogramuFilter(undefined, 'nie')).toBe(false);
    });

    it('test_buildMapHtml_when_odebrane_z_harmonogramu_row_should_embed_flag_and_collection_filter', () => {
      const geo: GeocodedAddress[] = [
        {
          address: 'Adres odebrane',
          count: 2,
          lat: 52.1,
          lng: 21.0,
          wojewodztwo: 'Mazowieckie',
          wgHarmonogramu: 'tak',
          rows: [
            makeSheetRow({
              numerPlomby: 'ODEBRANA',
              zbiorka: 'Maszyna',
              wgHarmonogramu: 'tak',
              dniHarmonogramu: 'pn',
              dataZamknieciaWorka: '07.08.2026',
            }),
            makeSheetRow({
              numerPlomby: 'BIEZACA',
              zbiorka: 'Ręczna',
              wgHarmonogramu: 'nie',
              dniHarmonogramu: '',
              dataZamknieciaWorka: '10.09.2026',
            }),
          ],
        },
      ];
      const html = buildMapHtml(geo, [], 'https://example.com/woj.json');
      expect(html).toContain('sealRowsForCollection');
      expect(html).toContain('"odebraneZHarmonogramu":true');
      expect(html).toContain('"odebraneZHarmonogramu":false');
      expect(html).toContain('ODEBRANA');
      expect(html).toContain('BIEZACA');
      // Fallback jak resolveCollectibleSealCount: puste sealRows → total (p.count), nie 0
      expect(html).toContain('resolveCollectibleSealCount(p.sealRows, total)');
    });

    it('test_buildMapHtml_when_harmonogram_data_present_should_embed_filter_controls', () => {
      const geo: GeocodedAddress[] = [
        {
          address: 'Adres tak',
          count: 1,
          lat: 52.1,
          lng: 21.0,
          wojewodztwo: 'Mazowieckie',
          wgHarmonogramu: 'tak',
          rows: [],
        },
        {
          address: 'Adres nie',
          count: 1,
          lat: 52.2,
          lng: 21.1,
          wojewodztwo: 'Mazowieckie',
          wgHarmonogramu: 'nie',
          rows: [],
        },
      ];
      const html = buildMapHtml(geo, [], 'https://example.com/woj.json');
      expect(html).toContain('map-harmonogram-filter');
      expect(html).toContain('Wg harmonogramu');
      expect(html).toContain('mapPointMatchesWgHarmonogramuFilterMap');
      expect(html).toContain('name="map-harmonogram-filter"');
      expect(html).toContain('value="tak"');
      expect(html).toContain('value="nie"');
    });

    it('test_buildMapHtml_when_harmonogram_should_embed_popup_tak_nie_or_brak', () => {
      const html = buildMapHtml(
        [
          {
            address: 'Adres tak',
            count: 1,
            lat: 52.1,
            lng: 21.0,
            wojewodztwo: 'Mazowieckie',
            wgHarmonogramu: 'tak',
            rows: [],
          },
        ],
        [],
        'https://example.com/woj.json',
      );
      expect(html).toContain('popup-harmonogram');
      expect(html).toContain("Harmonogram: ' + harmLabel");
      expect(html).toContain("harmNorm === 'tak' ? 'tak'");
      expect(html).toContain("harmNorm === 'nie' ? 'nie' : 'brak wartości'");
    });

    it('test_buildMapHtml_when_harmonogram_tak_with_firma_should_append_firma_in_popup_logic', () => {
      const html = buildMapHtml(
        [
          {
            address: 'Adres tak',
            count: 1,
            lat: 52.1,
            lng: 21.0,
            wojewodztwo: 'Mazowieckie',
            wgHarmonogramu: 'tak',
            firmaTransportowa: 'Janex Transport',
            rows: [],
          },
        ],
        [],
        'https://example.com/woj.json',
      );
      expect(html).toContain('firmaTransportowa');
      expect(html).toContain("harmNorm === 'tak' && p.firmaTransportowa");
      expect(html).toContain("'tak - ' + escapeHtmlMap(p.firmaTransportowa)");
      expect(html).toContain('Janex Transport');
    });

    it('test_buildMapHtml_when_no_harmonogram_data_should_omit_filter_controls', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('showHarmonogramFilter = false');
    });
  });

  describe('automatyka TMS filter', () => {
    it('test_mapPointMatchesAutomatykaTmsFilter_when_modes_should_match', () => {
      expect(mapPointMatchesAutomatykaTmsFilter('Tak', 'wszystkie')).toBe(true);
      expect(mapPointMatchesAutomatykaTmsFilter('', 'wszystkie')).toBe(true);
      expect(mapPointMatchesAutomatykaTmsFilter('Tak', 'tak')).toBe(true);
      expect(mapPointMatchesAutomatykaTmsFilter('Nie', 'tak')).toBe(false);
      expect(mapPointMatchesAutomatykaTmsFilter('Nie', 'nie')).toBe(true);
      expect(mapPointMatchesAutomatykaTmsFilter(undefined, 'nie')).toBe(false);
      expect(mapPointMatchesAutomatykaTmsFilter('może', 'tak')).toBe(false);
    });

    it('test_buildMapHtml_when_automatyka_tms_present_should_embed_filter_popup_and_value', () => {
      const html = buildMapHtml(
        [
          {
            address: 'Adres tak',
            count: 1,
            lat: 52.1,
            lng: 21.0,
            wojewodztwo: 'Mazowieckie',
            automatykaTms: 'tak',
            rows: [],
          },
          {
            address: 'Adres nie',
            count: 1,
            lat: 52.2,
            lng: 21.1,
            wojewodztwo: 'Mazowieckie',
            automatykaTms: 'nie',
            rows: [],
          },
        ],
        [],
        'https://example.com/woj.json',
      );
      expect(html).toContain('showAutomatykaFilter = true');
      expect(html).toContain('map-automatyka-filter');
      expect(html).toContain('Automatyka TMS');
      expect(html).toContain('name="map-automatyka-filter"');
      expect(html).toContain('mapPointMatchesAutomatykaTmsFilterMap');
      expect(html).toContain('input[name="map-automatyka-filter"][value="wszystkie"]');
      expect(html).toContain('"automatykaTms":"tak"');
      expect(html).toContain('"automatykaTms":"nie"');
      expect(html).toContain('popup-automatyka-tms');
      expect(html).toContain("Automatyka TMS: ' + autoLabel");
      expect(html).toContain("autoNorm === 'tak' ? 'tak'");
      expect(html).toContain("autoNorm === 'nie' ? 'nie' : 'brak wartości'");
    });

    it('test_buildMapHtml_when_no_automatyka_tms_data_should_omit_filter_controls', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('showAutomatykaFilter = false');
    });
  });

  describe('wojewodztwo filter', () => {
    it('test_normalizeWojewodztwoLabel_when_empty_should_return_nieznane', () => {
      expect(normalizeWojewodztwoLabel('')).toBe('Nieznane');
      expect(normalizeWojewodztwoLabel('  ')).toBe('Nieznane');
      expect(normalizeWojewodztwoLabel(undefined)).toBe('Nieznane');
      expect(normalizeWojewodztwoLabel('Do uzupełnienia')).toBe('Nieznane');
      expect(normalizeWojewodztwoLabel(' Mazowieckie ')).toBe('Mazowieckie');
    });

    it('test_normalizeWojewodztwoLabel_when_mixed_case_should_unify_casing', () => {
      expect(normalizeWojewodztwoLabel('Kujawsko-Pomorskie')).toBe('Kujawsko-pomorskie');
      expect(normalizeWojewodztwoLabel('kujawsko-pomorskie')).toBe('Kujawsko-pomorskie');
      expect(normalizeWojewodztwoLabel('KUJAWSKO-POMORSKIE')).toBe('Kujawsko-pomorskie');
      expect(normalizeWojewodztwoLabel('Warmińsko-Mazurskie')).toBe('Warmińsko-mazurskie');
      expect(normalizeWojewodztwoLabel('ŚLĄSKIE')).toBe('Śląskie');
    });

    it('test_normalizeWojewodztwoLabel_when_missing_diacritics_should_map_to_official', () => {
      expect(normalizeWojewodztwoLabel('Swietokrzyskie')).toBe('Świętokrzyskie');
      expect(normalizeWojewodztwoLabel('Malopolskie')).toBe('Małopolskie');
      expect(normalizeWojewodztwoLabel('Lodzkie')).toBe('Łódzkie');
      expect(normalizeWojewodztwoLabel('Slaskie')).toBe('Śląskie');
    });

    it('test_uniqueWojewodztwaFromMapPoints_when_duplicates_should_dedupe_and_sort_pl', () => {
      expect(
        uniqueWojewodztwaFromMapPoints([
          { woj: 'Śląskie' },
          { woj: 'Mazowieckie' },
          { woj: 'Mazowieckie' },
          { woj: '' },
          { woj: 'Wielkopolskie' },
        ]),
      ).toEqual(['Mazowieckie', 'Nieznane', 'Śląskie', 'Wielkopolskie']);
    });

    it('test_uniqueWojewodztwaFromMapPoints_when_case_variants_should_dedupe', () => {
      expect(
        uniqueWojewodztwaFromMapPoints([
          { woj: 'Kujawsko-Pomorskie' },
          { woj: 'Kujawsko-pomorskie' },
          { woj: 'kujawsko-pomorskie' },
        ]),
      ).toEqual(['Kujawsko-pomorskie']);
    });

    it('test_mapPointMatchesWojewodztwoFilter_when_wszystkie_should_match_any', () => {
      expect(mapPointMatchesWojewodztwoFilter('Mazowieckie', 'wszystkie')).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter('', 'wszystkie')).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter(undefined, '')).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter('Mazowieckie', [])).toBe(true);
    });

    it('test_mapPointMatchesWojewodztwoFilter_when_selected_should_match_exact_label', () => {
      expect(mapPointMatchesWojewodztwoFilter('Mazowieckie', 'Mazowieckie')).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter('Wielkopolskie', 'Mazowieckie')).toBe(false);
      expect(mapPointMatchesWojewodztwoFilter('', 'Nieznane')).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter(undefined, 'Nieznane')).toBe(true);
    });

    it('test_mapPointMatchesWojewodztwoFilter_when_case_differs_should_still_match', () => {
      expect(mapPointMatchesWojewodztwoFilter('Kujawsko-Pomorskie', 'Kujawsko-pomorskie')).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter('kujawsko-pomorskie', ['Kujawsko-Pomorskie'])).toBe(true);
    });

    it('test_mapPointMatchesWojewodztwoFilter_when_multi_selected_should_match_any_of_them', () => {
      expect(mapPointMatchesWojewodztwoFilter('Mazowieckie', ['Mazowieckie', 'Wielkopolskie'])).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter('Wielkopolskie', ['Mazowieckie', 'Wielkopolskie'])).toBe(true);
      expect(mapPointMatchesWojewodztwoFilter('Małopolskie', ['Mazowieckie', 'Wielkopolskie'])).toBe(false);
    });

    it('test_formatWojewodztwoFilterSummary_when_none_one_many_should_format', () => {
      expect(formatWojewodztwoFilterSummary([])).toBe('Wszystkie');
      expect(formatWojewodztwoFilterSummary(['Mazowieckie'])).toBe('Mazowieckie');
      expect(formatWojewodztwoFilterSummary(['Mazowieckie', 'Wielkopolskie'])).toBe('2 wybrane');
    });

    it('test_buildMapHtml_when_multiple_wojewodztwa_should_embed_filter_dropdown', () => {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      expect(html).toContain('showWojewodztwoFilter = true');
      expect(html).toContain('map-wojewodztwo-filter');
      expect(html).toContain('map-wojewodztwo-dropdown');
      expect(html).toContain('map-wojewodztwo-toggle');
      expect(html).toContain('map-wojewodztwo-menu');
      expect(html).toContain('map-wojewodztwo-clear');
      expect(html).toContain('Wyczyść filtr');
      expect(html).toContain('clearWojewodztwoFilter');
      expect(html).toContain('Województwo');
      expect(html).toContain('mapPointMatchesWojewodztwoFilterMap');
      expect(html).toContain('getWojewodztwoFilterSelection');
      expect(html).toContain('name="map-wojewodztwo-filter"');
      expect(html).toContain('type="checkbox"');
      expect(html).toContain('aria-multiselectable="true"');
      expect(html).toContain('Mazowieckie');
      expect(html).toContain('Wielkopolskie');
      expect(html).toContain('Małopolskie');
    });

    it('test_mapPointMatchesPrzewoznikFilter_when_empty_should_show_all', () => {
      expect(mapPointMatchesPrzewoznikFilter('GPW', [], '')).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('', [], '')).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter(undefined, ['wszystkie'], '  ')).toBe(true);
    });

    it('test_mapPointMatchesPrzewoznikFilter_when_category_selected_should_match_normalized_name', () => {
      expect(mapPointMatchesPrzewoznikFilter('GPW', ['gpw'], '')).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter(' gpw ', ['GPW'], '')).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('Janex', ['gpw'], '')).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter('', ['gpw'], '')).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter(undefined, ['gpw', 'janex'], '')).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter('Janex', ['gpw', 'janex'], '')).toBe(true);
    });

    it('test_mapPointMatchesPrzewoznikFilter_when_query_and_category_should_require_both', () => {
      expect(mapPointMatchesPrzewoznikFilter('Blue Cargo', [], 'cargo')).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('Blue Cargo', [], 'janex')).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter('Blue Cargo', ['blue cargo'], 'blue')).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('Janex', ['blue cargo', 'janex'], 'blue')).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter('', [], 'gpw')).toBe(false);
    });

    it('test_mapPointMatchesPrzewoznikFilter_when_never_had_transport_and_brak_selected_should_match', () => {
      const key = brakPrzewoznikaFilterKey();
      expect(brakPrzewoznikaFilterLabel()).toBe('Brak przewoźnika');
      expect(mapPointMatchesPrzewoznikFilter('', [key], '', true)).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter(undefined, [key], '', true)).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('', [key, 'gpw'], '', true)).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('GPW', [key], '', false)).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter('', [key], '', false)).toBe(false);
    });

    it('test_mapPointMatchesPrzewoznikFilter_when_never_had_transport_and_named_carrier_should_hide', () => {
      expect(mapPointMatchesPrzewoznikFilter('', ['gpw'], '', true)).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter('GPW', ['gpw'], '', false)).toBe(true);
    });

    it('test_mapPointMatchesPrzewoznikFilter_when_never_had_transport_and_query_should_match_label', () => {
      const key = brakPrzewoznikaFilterKey();
      expect(mapPointMatchesPrzewoznikFilter('', [], '', true)).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('', [], 'brak', true)).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('', [], 'przewoźnika', true)).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('', [], 'gpw', true)).toBe(false);
      expect(mapPointMatchesPrzewoznikFilter('', [key], 'brak', true)).toBe(true);
      expect(mapPointMatchesPrzewoznikFilter('', [key], 'gpw', true)).toBe(false);
    });

    it('test_uniquePrzewoznicy_when_same_name_differs_by_case_should_keep_one_category', () => {
      expect(uniquePrzewoznicy([' gpw ', 'GPW', '', 'Janex', 'janex'])).toEqual([
        { key: 'gpw', label: 'gpw' },
        { key: 'janex', label: 'Janex' },
      ]);
    });

    it('test_buildMapHtml_when_transport_url_given_should_embed_przewoznik_filter', () => {
      const html = buildMapHtml(
        sampleGeocoded(),
        [],
        'https://example.com/woj.json',
        [],
        [],
        { templateBase64: 'UEsDBA==', podwykoOptions: [] },
        'https://script.google.com/macros/s/test/exec',
      );
      expect(html).toContain('map-przewoznik-filter');
      expect(html).toContain('map-przewoznik-search');
      expect(html).toContain('Ostatni przewoźnik');
      expect(html).toContain('Szukaj przewoźnika…');
      expect(html).toContain('var przewoznikFilterHtml = transportApiEnabled');
      expect(html).toContain('mapPointMatchesPrzewoznikNow');
      expect(html).toContain('renderPrzewoznikFilterOptions');
      expect(html).toContain('clearPrzewoznikFilter');
      expect(html).toContain('__transportDatesOk');
      expect(html).toContain('uniquePrzewoznicy');
      expect(html).toContain('brakPrzewoznikaFilterKey');
      expect(html).toContain('Brak przewoźnika');
      expect(html).toContain('pointNeverHadTransport');
      expect(html).toContain(PIN_BORDER_NO_TRANSPORT);
      expect(html).toContain(PIN_RING_NO_TRANSPORT);
      const render = html.slice(
        html.indexOf('function renderPrzewoznikFilterOptions'),
        html.indexOf('function clearPrzewoznikFilter'),
      );
      expect(render.indexOf('brakPrzewoznikaFilterLabel()')).toBeLessThan(
        render.indexOf('for (var j = 0; j < items.length'),
      );
    });

    it('test_buildMapHtml_when_single_wojewodztwo_should_omit_filter', () => {
      const geo: GeocodedAddress[] = [
        {
          address: 'Adres A',
          count: 1,
          lat: 52.1,
          lng: 21.0,
          wojewodztwo: 'Mazowieckie',
          rows: [],
        },
        {
          address: 'Adres B',
          count: 1,
          lat: 52.2,
          lng: 21.1,
          wojewodztwo: 'Mazowieckie',
          rows: [],
        },
      ];
      const html = buildMapHtml(geo, [], 'https://example.com/woj.json');
      expect(html).toContain('showWojewodztwoFilter = false');
    });
  });

  describe('defaultDateZaladunkuYmd', () => {
    it('test_defaultDateZaladunkuYmd_when_friday_after_4am_should_be_next_monday', () => {
      expect(defaultDateZaladunkuYmd(new Date(2026, 5, 5, 10, 0, 0))).toBe('2026-06-08');
    });

    it('test_defaultDateZaladunkuYmd_when_friday_before_4am_should_be_today', () => {
      expect(defaultDateZaladunkuYmd(new Date(2026, 5, 5, 2, 0, 0))).toBe('2026-06-05');
    });

    it('test_defaultDateZaladunkuYmd_when_saturday_should_be_next_monday', () => {
      expect(defaultDateZaladunkuYmd(new Date(2026, 5, 6, 15, 0, 0))).toBe('2026-06-08');
    });

    it('test_defaultDateZaladunkuYmd_when_sunday_should_be_next_monday', () => {
      expect(defaultDateZaladunkuYmd(new Date(2026, 5, 7, 2, 0, 0))).toBe('2026-06-08');
    });

    it('test_defaultDateZaladunkuYmd_when_weekday_before_4am_should_be_today', () => {
      expect(defaultDateZaladunkuYmd(new Date(2026, 5, 4, 2, 0, 0))).toBe('2026-06-04');
    });

    it('test_defaultDateZaladunkuYmd_when_weekday_after_4am_should_be_tomorrow', () => {
      expect(defaultDateZaladunkuYmd(new Date(2026, 5, 4, 10, 0, 0))).toBe('2026-06-05');
    });
  });

  describe('filename helpers', () => {
    it('test_formatTimestampForFileName_when_winter_utc_should_use_europe_warsaw_cet', () => {
      const date = new Date('2026-02-25T17:05:06Z');
      expect(formatTimestampForFileName(date)).toBe('2026-02-25_18-05-06');
    });

    it('test_formatTimestampForFileName_when_summer_utc_should_use_europe_warsaw_cest', () => {
      const date = new Date('2026-07-25T17:05:06Z');
      expect(formatTimestampForFileName(date)).toBe('2026-07-25_19-05-06');
    });

    it('test_buildMapFileName_when_date_given_should_start_with_mapa_and_end_with_html', () => {
      const date = new Date('2026-02-25T17:05:06Z');
      const filename = buildMapFileName(date);
      expect(filename).toBe('mapa_2026-02-25_18-05-06.html');
    });

    it('test_formatGeneratedAtLabel_when_winter_utc_should_use_europe_warsaw', () => {
      expect(formatGeneratedAtLabel(new Date('2026-02-25T17:05:06Z'))).toBe('25.02.2026, 18:05:06');
    });
  });

  describe('buildMapHtml', () => {
    it('test_buildMapHtml_when_geocoded_data_given_should_embed_leaflet_and_geojson_url', () => {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      expect(html).toContain('rel="icon" href="./favicon.svg"');
      expect(html).not.toContain('generatedAt.addTo(map)');
      expect(html).toContain('leaflet@1.9.4');
      expect(html).toContain('leaflet.markercluster@1.5.3');
      expect(html).toContain('L.markerClusterGroup');
      expect(html).toContain('dm-cluster-inner');
      expect(html).toContain('setMarkerVisible');
      expect(html).toContain('map-cluster-toggle');
      expect(html).toContain('Grupuj nachodzące punkty');
      expect(html).toContain('applyClusteringMode');
      expect(html).toContain('isClusteringEnabled');
      expect(html).toContain('maxClusterRadius: 16');
      expect(html).toContain('var PIN_UNCLUSTER_ZOOM = 15');
      expect(html).toContain('disableClusteringAtZoom: PIN_UNCLUSTER_ZOOM');
      expect(html).toContain('dominantPinKolor');
      expect(html).toContain('pinKolor');
      expect(html).toContain('https://example.com/woj.json');
      expect(html).toContain('const adresy =');
      expect(html).toContain('Liczba wystąpień');
      expect(html).toContain('map-address-search');
      expect(html).toContain('applyAddressSearch');
      expect(html).toContain('mapPointMatchesSearchMap');
      expect(html).toContain('wojBoundsByKey');
      expect(html).toContain('scheduleSearchViewport');
      expect(html).toContain('map.setView([one.lat, one.lng]');
      expect(html).toContain(String(MAP_SEARCH_SINGLE_MATCH_ZOOM));
      expect(html).toContain(JSON.stringify(MAP_SEARCH_FIT_PADDING));
      expect(html).toContain('zoomControl: false');
      expect(html).toContain('map-zoom-in');
      expect(html).toContain('map-search-input-row');
      expect(html).toContain('tile.openstreetmap.org/{z}/{x}/{y}.png');
    });

    it('test_buildMapHtml_when_map_rendered_should_embed_search_panel_collapse', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('id="map-search-collapse"');
      expect(html).toContain('id="map-search-body"');
      expect(html).toContain('setSearchPanelCollapsed');
      expect(html).toContain('arkusz-mapa-search-panel-collapsed');
      expect(html).toContain('.map-search-panel.is-collapsed .map-search-body');
      expect(html).toContain('Zwiń menu');
      expect(html).toContain('Rozwiń menu');
    });

    it('test_buildMapHtml_when_zbiorka_data_present_should_embed_zbiorka_filter_controls', () => {
      const geo: GeocodedAddress[] = [
        {
          address: 'Adres obie',
          count: 1,
          lat: 52.1,
          lng: 21.0,
          wojewodztwo: 'Mazowieckie',
          zbiorka: 'Ręczna / Maszyna',
          rows: [],
        },
        {
          address: 'Adres reczna',
          count: 1,
          lat: 52.2,
          lng: 21.1,
          wojewodztwo: 'Mazowieckie',
          zbiorka: 'Ręczna',
          rows: [],
        },
      ];
      const html = buildMapHtml(geo, [], 'https://example.com/woj.json');
      expect(html).toContain('map-zbiorka-filter');
      expect(html).toContain('mapPointMatchesZbiorkaFilterMap');
      expect(html).toContain('setMarkerClickable');
      expect(html).toContain("pointerEvents = clickable ? '' : 'none'");
      expect(html).toContain('value="wszystkie" checked');
      expect(html).toContain('Wszystkie punkty');
      expect(html).toContain('Tylko ręczna');
      expect(html).toContain('Tylko maszynowa');
    });

    it('test_buildMapHtml_when_points_given_should_embed_filter_point_count_below_filters', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('map-clear-all-filters');
      expect(html).toContain('Wyczyść wszystkie filtry');
      expect(html).toContain('clearAllMapFilters');
      expect(html).toMatch(
        /clusterToggleHtml \+\s*'<button type="button" id="map-clear-all-filters" class="map-clear-all-filters">Wyczyść wszystkie filtry<\/button>' \+\s*'<div id="map-filter-count" class="map-filter-count" role="status" aria-live="polite">Widoczne: 0 szt\.<\/div>'/,
      );
      expect(html).toContain('var filterCount = 0');
      expect(html).toContain('filterCount++');
      expect(html).toContain("countEl.textContent = 'Widoczne: ' + filterCount + ' szt.'");
      expect(html).not.toContain("position: 'bottomleft'");
    });

    it('test_buildMapHtml_when_two_close_points_should_embed_markerLat_markerLng', () => {
      const close: GeocodedAddress[] = [
        {
          address: 'Adres A',
          count: 1,
          lat: 52.1,
          lng: 21.0,
          wojewodztwo: 'Mazowieckie',
          rows: [],
        },
        {
          address: 'Adres B',
          count: 1,
          lat: 52.1,
          lng: 21.0,
          wojewodztwo: 'Mazowieckie',
          rows: [],
        },
      ];
      const html = buildMapHtml(close, [], 'https://example.com/woj.json');
      expect(html).toContain('"markerLat"');
      expect(html).toContain('"markerLng"');
      expect(html).toContain('p.markerLat, p.markerLng');
      expect(html).toContain('function layoutCoincidentPins()');
      expect(html).toContain(`var PIN_SEPARATE_ZOOM = ${PIN_SEPARATE_ZOOM}`);
      expect(html).toContain('var separateAtStreetZoom = zoom >= PIN_SEPARATE_ZOOM');
      expect(html).toContain('if (separateAtStreetZoom && n > 1)');
      expect(html).not.toContain('individualsVisible');
      expect(html).toContain('pos = separateOverlappingPoints(pos, minDist)');
      expect(html).not.toMatch(/__name\s*\(/);
      expect(html).toContain(`var PIN_ICON_PX = ${PIN_ICON_PX}`);
      expect(html).toContain(`var PIN_GAP_PX = ${PIN_GAP_PX}`);
      const src = html.slice(
        html.indexOf('function separateOverlappingPoints'),
        html.indexOf('function layoutCoincidentPins'),
      );
      const separate = runInNewContext(`${src}\nseparateOverlappingPoints;`) as typeof separateOverlappingPoints;
      const minDistance = PIN_ICON_PX + PIN_GAP_PX;
      const packed = Array.from({ length: 40 }, (_, index) => ({
        x: (index % 8) * 4,
        y: Math.floor(index / 8) * 4,
      }));
      const placed = separate(packed, minDistance);
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          expect(Math.hypot(placed[j]!.x - placed[i]!.x, placed[j]!.y - placed[i]!.y)).toBeGreaterThanOrEqual(
            minDistance - 0.01,
          );
        }
      }
    });

    it('test_buildMapHtml_when_geocoded_data_given_should_embed_addresses_and_counts', () => {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      expect(html).toContain('62-320 Miłosław os. Władysława Łokietka 18');
      expect(html).toContain('"count":5');
      expect(html).toContain('"woj":"Wielkopolskie"');
      expect(html).toContain('"confidence":"uncertain"');
      expect(html).toContain('Wynik niepewny');
      expect(html).not.toContain('#D40418');
    });

    it('test_buildMapHtml_when_rows_have_podmiot_and_sklep_should_embed_searchLabels', () => {
      const geo: GeocodedAddress[] = [
        {
          address: '00-001 Warszawa Przykładowa 1',
          count: 1,
          lat: 52.1,
          lng: 21.0,
          wojewodztwo: 'Mazowieckie',
          rows: [
            makeSheetRow({
              podmiotHandlowy: 'ACME Sp. z o.o.',
              sklep: 'Sklep przy dworcu',
            }),
          ],
        },
      ];
      const html = buildMapHtml(geo, [], 'https://example.com/woj.json');
      expect(html).toContain('"searchLabels"');
      expect(html).toContain('"podmiotyHandlowe"');
      expect(html).toContain('"podmiotyHandlowe":["ACME Sp. z o.o."]');
      expect(html).toContain('ACME Sp. z o.o.');
      expect(html).toContain('Sklep przy dworcu');
      expect(html).toContain('popup-podmiot');
      expect(html).toContain('p.podmiotyHandlowe.join');
    });

    it('test_buildMapHtml_when_ok_confidence_should_use_green_pin', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('"confidence":"ok"');
      expect(html).toContain('function kolorPinezki(count)');
      expect(html).toContain('#198754');
      expect(html).toContain('palettePin');
    });

    it('test_buildMapHtml_when_zero_bags_should_embed_light_blue_pin_color_and_legend', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('if (count <= 0) return colorZeroBags');
      expect(html).toContain('#cce5ff');
      expect(html).toContain("style=\"background:' + colorZeroBags + '\"></span> 0</li>");
    });

    it('test_buildMapHtml_when_ok_no_postcode_given_should_use_green_pin_and_status_in_popup', () => {
      const noPostcode = [
        {
          address: '62-320 Miłosław Leśna 10',
          count: 1,
          lat: 52.2,
          lng: 17.5,
          wojewodztwo: 'Wielkopolskie',
          rows: [],
        },
      ];
      const html = buildMapHtml([], [], 'https://example.com/woj.json', [], noPostcode);
      expect(html).toContain('"confidence":"ok_no_postcode"');
      expect(html).toContain('#97F0C7');
      expect(html).toContain('Bez kodu w wyniku');
    });

    it('test_buildMapHtml_when_city_only_geocoded_given_should_use_green_pin_and_status_in_popup', () => {
      const cityOnly = [
        {
          address: '00-001 Warszawa',
          count: 1,
          lat: 52.23,
          lng: 21.01,
          wojewodztwo: 'Mazowieckie',
          rows: [],
        },
      ];
      const html = buildMapHtml([], [], 'https://example.com/woj.json', cityOnly);
      expect(html).toContain('"confidence":"city_only"');
      expect(html).toContain("p.confidence === 'city_only'");
      expect(html).toContain('Tylko kod+miasto');
      expect(html).toContain('#97F0C7');
      expect(html).not.toContain('paletteUncertain');
    });

    it('test_buildMapHtml_when_no_points_should_embed_no_count_legend', () => {
      const html = buildMapHtml([], [], 'https://example.com/woj.json');
      expect(html).not.toContain('Jakość adresu');
      expect(html).toContain('const hasCountLegend = false');
    });

    it('test_buildMapHtml_when_points_present_should_not_embed_address_quality_legend', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).not.toContain('Jakość adresu');
      expect(html).toContain('const hasCountLegend = true');
    });

    it('test_buildMapHtml_when_word_embed_given_should_include_generuj_and_docxtemplater', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [
          { label: 'Janex', dane: 'Janex — pełne dane' },
          { label: 'Trans-Pol', dane: 'TRANS-POL Sp. z o.o.' },
        ],
      });
      expect(html).toContain('docxtemplater@3.50.0');
      expect(html).toContain('ensureDocxLibrariesLoaded');
      expect(html).toContain('prewarmDocxTemplateCache');
      expect(html).toContain('rebuildDocPreparedLists');
      expect(html).toContain('Generuj dokument');
      expect(html).toContain('PODWYKOLISTA');
      expect(html).toContain('Janex');
      expect(html).toContain('pełne dane');
      expect(html).toContain('buildDocxDownloadName');
      expect(html).toContain('dzPlik');
      expect(html).toContain('doc-combobox-input');
      expect(html).toContain('id="doc-val-przewoznik"');
      expect(html).toContain('podwykoOptionMatchesQuery');
      expect(html).toContain('placeholder="Wpisz fragment nazwy lub danych…"');
      expect(html).toContain('id="doc-inp-data-zaladunku"');
      expect(html).toContain('id="doc-inp-numer-zlecenia"');
      expect(html).toContain('id="doc-inp-komentarz-1"');
      expect(html).toContain('id="doc-inp-komentarz-2"');
      expect(html).toContain('id="doc-chk-bez-listy-plomb"');
      expect(html).toContain('Bez listy plomb');
      expect(html).toContain('buildListaPlombPlaceholderLines');
      expect(html).toContain('isDocBezListyPlombChecked');
      expect(html).toContain('komentarz1');
      expect(html).toContain('komentarz2');
      expect(html).toContain('numer_zlecenia_transportowego');
      expect(html).toContain('defaultDateZaladunkuYmd');
      expect(html).toContain('loadDocModalData');
      expect(html).toContain('loadBulkDocModalData');
      expect(html).toContain('runBulkDocGenerate');
      expect(html).toContain('openBulkDocModal');
      expect(html).toContain('map-bulk-panel');
      expect(html).toContain('map-bulk-bags');
      expect(html).toContain('sumBulkBagsToCollect');
      expect(html).toContain('Worki do odebrania: 0');
      expect(html).toContain('colorBulkSelected');
      expect(html).toContain('applyMarkerDisplayIcon');
      expect(html).toContain('Zaznaczenie zbiorcze');
      expect(html).toContain('Zaznacz do zbiorczego protokołu');
      expect(html).toContain('map-auto-bulk-toggle');
      expect(html).toContain('Automatyczne zbiorcze zaznaczanie');
      expect(html).toContain('handleMarkerPrimaryClick');
      expect(html).toContain('setAutoBulkMode');
      expect(html).toContain('openBulkRatesModal');
      expect(html).toContain('runBulkRatesSave');
      expect(html).toContain('closeBulkRatesModal');
      expect(html).toContain("setTransportDatesLoading(true, 'Zapisuję stawki…')");
      expect(html).toContain('finishBulkRatesSave');
      expect(html).toContain("showMapNotice(");
      expect(html).toContain("Zapisano stawki dla ' + savedCount + ' sklepów.");
      expect(html).toContain("mode: target === 'harmonogram' ? 'saveRateHarmonogram' : 'saveRate'");
      expect(html).toContain('appendTransportRow');
      expect(html).toContain('id="bolecin-aw-modal"');
      expect(html).toContain('Nr rejestracyjny');
      expect(html).toContain('Okno awizacji');
      expect(html).toContain('Rodzaj transportu');
      expect(html).toContain('id="bolecin-aw-worki"');
      expect(html).toContain('function iloscWorkowFromAwizacja_');
      expect(html).toContain('function assignBulkBolecinAwizacja_');
      expect(html).toContain('bolecinWorki');
      expect(html).toContain('bolecinAdres');
      expect(html).not.toContain('data-bolecin-worki');
      expect(html).not.toContain('workiByPoint');
      expect(html).toContain('__bolecinAwizacjaForm');
      expect(html).toContain('miejsceZrzutuDane');
      expect(html).toContain('bolecinError');
      expect(html).toContain('Generuj bez awizacji');
      expect(html).toContain('Dodaj awizację');
      expect(html).toContain('awizujBolecin');
      expect(html).toContain('function isBolecinPlace');
      expect(html).toContain('function offerBolecinAwizacja_');
      expect(html).toContain('filterSealRowsByMinClosureDate');
      expect(html).toContain('buildDocListsFromSealRows');
      expect(html).toContain('function aggregateRodzajZbiorkiFromSealRows');
      expect(html).toContain("rodzaj_zbiorki: rodzajZbiorki ? (' ' + rodzajZbiorki) : ''");
      expect(html).toContain('rodzajZbiorki: aggregateRodzajZbiorkiFromSealRows(job.filteredSeals)');
      expect(html).toContain('rodzajZbiorki: aggregateRodzajZbiorkiFromSealRows(filteredSeals)');
      expect(html).not.toContain('rodzaj_zbiorki: p.rodzaj_zbiorki');
      expect(html).not.toContain('rodzajZbiorki: p.rodzaj_zbiorki');
      expect(html).toContain('doc-filter-info');
      expect(html).toContain('transportApiEnabled');
      expect(html).toContain(functionSourceForBrowser(defaultDateZaladunkuYmd));
    });

    it('test_buildMapHtml_when_word_embed_given_should_inject_proposeRouteName', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [],
      });
      expect(html).toContain(routeNameBrowserScript().trim());
      expect(html).toContain('function proposeRouteName');
    });

    it('test_buildMapHtml_when_word_embed_given_should_not_inject_esbuild_keepNames_helper', () => {
      // Regresja: puste pole „Nazwa trasy” bo `ReferenceError: __name is not defined`.
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      expect(html).not.toMatch(/__name\s*\(/);
      expect(html).not.toContain('add=__name');
    });

    it('test_buildMapHtml_when_word_embed_given_should_eval_injected_route_name_proposal', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const start = html.indexOf('function namesBlockingNewRoute');
      const end = html.indexOf("var lastRouteName = ''");
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const injected = html.slice(start, end);
      const context: { result?: unknown } = {};
      runInNewContext(
        `${injected}
result = proposeRouteName(
  namesBlockingNewRoute(['Papirus-21.09.26-01', 'Geodis - 23.09.2026'], ''),
  'GPW',
  '2026-09-23'
);`,
        context,
      );
      expect(context.result).toBe('GPW-23.09.26-01');
    });

    function loadAwizacjaNotice() {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const noticeStart = html.indexOf('function showMapNotice(');
      const noticeEnd = html.indexOf('function loadBulkTransportDates(');
      const plainStart = html.indexOf('function bolecinErrorPlain_(');
      const plainEnd = html.indexOf('function iloscWorkowFromAwizacja_(');
      expect(noticeStart).toBeGreaterThan(-1);
      expect(noticeEnd).toBeGreaterThan(noticeStart);
      expect(plainStart).toBeGreaterThan(-1);
      expect(plainEnd).toBeGreaterThan(plainStart);

      const classes = new Set<string>();
      const cards: Array<{ code?: string; summary?: string; effect?: string; technical?: string }> = [];
      const notice = {
        hidden: true,
        classList: {
          add(name: string) { classes.add(name); },
          remove(...names: string[]) { names.forEach((name) => classes.delete(name)); },
          contains(name: string) { return classes.has(name); },
        },
        setAttribute() {},
      };
      const text = { textContent: '' };
      const close = { hidden: true, attrs: {} as Record<string, string>, onclick: undefined as (() => void) | undefined };
      const timers: Array<() => void> = [];
      const sandbox: Record<string, unknown> = {
        document: {
          getElementById(id: string) {
            if (id === 'map-app-notice') return notice;
            if (id === 'map-app-notice-text') return text;
            if (id === 'map-app-notice-close') return close;
            return null;
          },
        },
        window: {
          setTimeout(fn: () => void) {
            timers.push(fn);
            return timers.length;
          },
          clearTimeout() {},
          __bolecinAwizacjaChoice: null,
        },
        showMapFormError_(
          code: string,
          summary: string,
          effect: string,
          _place: string,
          technical: string,
        ) {
          cards.push({ code, summary, effect, technical });
        },
        __api: null,
      };
      close.attrs = {};
      Object.assign(close, {
        getAttribute(name: string) {
          return Object.prototype.hasOwnProperty.call(close.attrs, name) ? close.attrs[name] : null;
        },
        setAttribute(name: string, value: string) {
          close.attrs[name] = value;
        },
      });
      runInNewContext(
        `var mapNoticeHideTimer = 0;
${html.slice(noticeStart, noticeEnd)}
${html.slice(plainStart, plainEnd)}
__api = { showAwizacjaNotice_: showAwizacjaNotice_ };`,
        sandbox,
      );
      const api = sandbox.__api as { showAwizacjaNotice_: (...args: unknown[]) => void };
      return { api, notice, text, close, timers, classes, cards };
    }

    it('test_showAwizacjaNotice_when_bolecin_sheets_id_missing_should_show_error_card_and_keep_success_notice', () => {
      const { api, notice, text, timers, classes, cards } = loadAwizacjaNotice();
      api.showAwizacjaNotice_(
        'Wygenerowano 1 protokołów.',
        'Error: Brak Script property BOLECIN_SHEETS_ID — ustaw ID arkusza Bolęcin',
        { add: true },
      );
      expect(cards).toHaveLength(1);
      expect(cards[0]?.code).toBe('MAP-E-BOLECIN');
      expect(cards[0]?.summary).toContain('Awizacja nie weszła do arkusza Bolęcin.');
      expect(cards[0]?.effect).toContain('W skrypcie mapy brakuje właściwości BOLECIN_SHEETS_ID.');
      expect(cards[0]?.effect).not.toContain('Error:');
      expect(cards[0]?.technical).toContain('BOLECIN_SHEETS_ID');
      expect(notice.hidden).toBe(false);
      expect(classes.has('is-ok')).toBe(true);
      expect(classes.has('is-error')).toBe(false);
      expect(classes.has('is-persist')).toBe(false);
      expect(timers).toHaveLength(1);
      expect(text.textContent).toBe('Wygenerowano 1 protokołów.');
      expect(text.textContent).not.toContain('Error:');
    });

    it('test_showMapErrorCard_when_shown_should_stay_until_dismissed_and_copy_a_debug_report', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('id="map-error-stack"');
      expect(html).toContain('pointer-events: none');
      expect(html).toContain('.map-error-card {\n      pointer-events: auto');
      expect(html).toContain('Możesz dalej pracować na mapie.');

      const start = html.indexOf('function mapErrorOneLine_(');
      const end = html.indexOf('var mapNoticeHideTimer');
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);

      function createNode() {
        const node: {
          children: ReturnType<typeof createNode>[];
          parentNode: ReturnType<typeof createNode> | null;
          hidden: boolean;
          className: string;
          textContent: string;
          value: string;
          selected: boolean;
          listeners: Record<string, () => void>;
          appendChild: (child: ReturnType<typeof createNode>) => ReturnType<typeof createNode>;
          removeChild: (child: ReturnType<typeof createNode>) => void;
          addEventListener: (type: string, fn: () => void) => void;
          focus: () => void;
          select: () => void;
          querySelector: (sel: string) => ReturnType<typeof createNode> | null;
        } = {
          children: [],
          parentNode: null,
          hidden: false,
          className: '',
          textContent: '',
          value: '',
          selected: false,
          listeners: {},
          appendChild(child) {
            child.parentNode = node;
            node.children.push(child);
            return child;
          },
          removeChild(child) {
            const index = node.children.indexOf(child);
            if (index >= 0) node.children.splice(index, 1);
            child.parentNode = null;
          },
          addEventListener(type, fn) {
            node.listeners[type] = fn;
          },
          focus() {},
          select() {
            node.selected = true;
          },
          querySelector(sel) {
            const className = sel.slice(1);
            const walk = (current: typeof node): typeof node | null => {
              if (current !== node && current.className.split(/\s+/).includes(className)) return current;
              for (const child of current.children) {
                const found = walk(child);
                if (found) return found;
              }
              return null;
            };
            return walk(node);
          },
        };
        return node;
      }

      const stack = createNode();
      stack.hidden = true;
      const copied: string[] = [];
      const sandbox: Record<string, unknown> = {
        document: {
          getElementById(id: string) {
            return id === 'map-error-stack' ? stack : null;
          },
          createElement() {
            return createNode();
          },
        },
        navigator: {
          clipboard: {
            writeText(text: string) {
              copied.push(text);
              const promise = {
                then(fn: () => void) {
                  fn();
                  return promise;
                },
                catch() {
                  return promise;
                },
              };
              return promise;
            },
          },
        },
        window: { alert() {} },
      };
      runInNewContext(
        `${html.slice(start, end)}
showMapErrorCard({
  code: 'MAP-E-TRANSPORT-DATES',
  summary: 'Nie udało się pobrać ostatnich dat transportu.',
  effect: 'Pinezki są bez ostatniego odbioru.',
  place: 'map/browser/errorsApi.ts loadBulkTransportDates',
  technical: 'Failed to fetch'
});`,
        sandbox,
      );

      expect(stack.hidden).toBe(false);
      expect(stack.children).toHaveLength(1);
      const card = stack.children[0];
      expect(card.children[0].textContent).toBe('Nie udało się pobrać ostatnich dat transportu.');
      expect(card.children[1].textContent).toBe('Pinezki są bez ostatniego odbioru.');
      expect(card.children[2].textContent).toBe('Możesz dalej pracować na mapie.');
      const field = card.children[3].children[0];
      expect(field.value).toBe(
        [
          'ARKUSZ-MAPA-ERROR',
          'kod: MAP-E-TRANSPORT-DATES',
          'miejsce: map/browser/errorsApi.ts loadBulkTransportDates',
          'objaw: Nie udało się pobrać ostatnich dat transportu.',
          'skutek: Pinezki są bez ostatniego odbioru.',
          'technicznie: Failed to fetch',
        ].join('\n'),
      );
      card.children[4].children[0].listeners.click();
      expect(copied).toEqual([field.value]);
      expect(field.selected).toBe(true);
      card.children[4].children[1].listeners.click();
      expect(stack.children).toHaveLength(0);
      expect(stack.hidden).toBe(true);
    });

    function protocolHtml() {
      return buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
    }

    it('test_runDocGenerate_when_register_save_fails_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      const start = html.indexOf('if (manualNumer) {');
      const end = html.indexOf('var numerManual = numEl', start);
      const body = html.slice(start, end);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      expect(body.split("code: 'MAP-E-REGISTER-SAVE'").length - 1).toBe(4);
      expect(body).toContain('Dokument pobrany, ale zapis w arkuszu nie powiódł się.');
      expect(body).toContain('Dokument pobrany, ale nie udało się zapisać transportu w arkuszu.');
      expect(body).toContain('Nie udało się zapisać transportu w arkuszu.');
      expect(body).toContain("place: 'map/browser/docGenerate.ts runDocGenerate'");
      expect(body).toContain("String(resp && resp.error ? resp.error : 'błąd API')");
      expect(body).toContain('String(err && err.message || err)');
      expect(body).not.toContain('showMapNotice(');
    });

    it('test_finishWithNumber_when_number_word_libs_or_render_fails_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      const start = html.indexOf('function finishWithNumber(');
      const end = html.indexOf('if (transportApiEnabled)', start);
      const body = html.slice(start, end);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      expect(body).toContain("code: 'MAP-E-NO-NUMBER'");
      expect(body).toContain('Brak numeru zlecenia transportowego.');
      expect(body).toContain("code: 'MAP-E-DOC-RENDER'");
      expect(body).toContain('Nie udało się utworzyć dokumentu.');
      expect(body).toContain("code: 'MAP-E-WORD-LIBS'");
      expect(body).toContain('Nie udało się załadować bibliotek Word (PizZip/docxtemplater).');
      expect(body).toContain("place: 'map/browser/docGenerate.ts finishWithNumber'");
      expect(body).toContain('String(err && err.message || err)');
      expect(body).not.toContain('showMapNotice(');
    });

    it('test_runBulkDocGenerate_when_some_protocols_or_word_libs_fail_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      const start = html.indexOf('function runBulkDocGenerate(');
      const end = html.indexOf('function runDocGenerate(');
      const body = html.slice(start, end);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      expect(body).toContain("code: 'MAP-E-BULK-GENERATE'");
      expect(body).toContain('Część protokołów zbiorczych się nie udała.');
      expect(body).toContain('Nie udało się wygenerować protokołów zbiorczych.');
      expect(body).toContain('Word nie powstał, wiersz rejestru mógł już wejść');
      expect(body).toContain('rejestr nie zapisany');
      expect(body).toContain("code: 'MAP-E-WORD-LIBS'");
      expect(body).toContain("place: 'map/browser/docGenerate.ts runBulkDocGenerate'");
      expect(body).toContain('showAwizacjaNotice_(head, bolecinError, null, false)');
      expect(body).not.toContain('head +=');
      expect(body).not.toContain('showMapNotice(');
    });

    it('test_runBulkDocGenerate_when_error_is_not_word_libs_should_not_report_word_libs', () => {
      const html = protocolHtml();
      const body = html.slice(html.indexOf('function runBulkDocGenerate('), html.indexOf('function runDocGenerate('));
      expect(body).toMatch(/\}, function \(libsErr\) \{\s*console\.error\(libsErr\);\s*showMapErrorCard\(\{\s*code: 'MAP-E-WORD-LIBS'/);
      expect(body).not.toMatch(/\.catch\(function \(err\) \{\s*console\.error\(err\);\s*showMapErrorCard\(\{\s*code: 'MAP-E-WORD-LIBS'/);
      expect(body.split("docGenerateCrashed_(err, 'map/browser/docGenerate.ts runBulkDocGenerate')").length - 1).toBe(2);
    });

    it('test_runDocGenerate_manual_number_when_word_failed_should_not_say_document_downloaded', () => {
      const html = protocolHtml();
      const finish = html.slice(html.indexOf('function finishWithNumber('), html.indexOf('if (transportApiEnabled) {', html.indexOf('function finishWithNumber(')));
      expect(finish).toMatch(/renderDocxAndDownload\([^)]*\);\s*return true;/);
      expect(finish.split('return false;').length - 1).toBe(3);
      const manual = html.slice(html.indexOf('if (manualNumer) {'), html.indexOf('var numerManual = numEl'));
      expect(manual).toContain('var docDownloaded = skipWord ? Promise.resolve(false) : finishWithNumber(numerWpisany, true);');
      expect(manual.split('docDownloaded.then(function (downloaded) {').length - 1).toBe(2);
      expect(manual).toContain("(downloaded ? 'Dokument pobrany.\\n' : '') + 'Zapisano transport: ' + numerWpisany");
      expect(manual).toContain('Protokół też się nie pobrał (przyczyna na osobnej karcie).');
    });

    it('test_save_excel_button_when_present_should_write_register_without_word', () => {
      const html = protocolHtml();
      expect(html).toContain('id="doc-btn-save-excel"');
      expect(html).toContain('Tylko zapisz w Excelu');
      expect(html).toContain('Tylko zapisz w Excelu (wszystkie)');
      expect(html).toContain('window.__docSkipWord = true');
      expect(html).toContain('function wantsSkipWord_()');
      const bulk = html.slice(html.indexOf('function runBulkDocGenerate('), html.indexOf('function runDocGenerate('));
      expect(bulk).toContain('appendTransportRow(transportPayload)');
      expect(bulk).toContain("skipWord ? Promise.resolve() : ensureDocxLibrariesLoaded()");
      expect(bulk).toContain('if (!skipWord)');
      expect(bulk).toContain("Zapisano w Excelu: ' + generated");
      const singleStart = html.indexOf('function runDocGenerate(');
      const single = html.slice(singleStart, html.indexOf('if (wordDocEnabled)', singleStart));
      expect(single).toContain("showAwizacjaNotice_('Zapisano w Excelu: ' + numerWpisany");
      expect(single).toContain("showAwizacjaNotice_('Zapisano w Excelu: ' + String(resp.numer || '')");
      expect(single).toContain('assignBolecinAwizacja_(transportPayload, form.mdOpt)');
      expect(single).toContain('assignRouteBody(transportPayload, form.routeFields)');
    });

    type ExcelSaveCalls = {
      append: Array<Record<string, unknown>>;
      render: string[];
      libs: number;
      notices: unknown[][];
      closed: number;
      cleared: number;
      cards: Array<{ code?: string; summary?: string; effect?: string }>;
      cutoffs: string[];
    };

    function loadExcelSaveHarness(options?: { offerBolecin?: boolean; appendResult?: { ok: boolean; numer?: string; error?: string; bolecinError?: string } }) {
      const calls: ExcelSaveCalls = {
        append: [],
        render: [],
        libs: 0,
        notices: [],
        closed: 0,
        cleared: 0,
        cards: [],
        cutoffs: [],
      };
      const button = () => ({ disabled: false, onclick: null as null | (() => void) });
      const els: Record<string, { disabled?: boolean; hidden?: boolean; textContent?: string; value?: string; onclick?: (() => void) | null }> = {
        'doc-btn-ok': button(),
        'doc-btn-save-excel': button(),
        'doc-btn-cancel': button(),
        'doc-modal': {},
        'doc-inp-numer-zlecenia': { value: '' },
        'doc-filter-info': { textContent: '' },
      };
      const point = {
        adres: '62-320 Miłosław Leśna 1',
        podmiotHandlowy: 'PH Sp.',
        sklep: 'Sklep 1',
        sealRows: [{ numerPlomby: 'A' }],
      };
      const windowState: Record<string, unknown> = {
        __docSkipWord: false,
        __docModalMode: 'single',
        __docModalDataReady: true,
        __currentDocPointIdx: 0,
        __docPreviewNumer: '1460',
        __docFilteredSeals: point.sealRows,
        __docPreparedLists: null,
        __bolecinAwizacjaChoice: null,
        __docBulkPointJobs: [],
        setTimeout(fn: () => void) {
          fn();
          return 1;
        },
      };
      const form = {
        pr: 'dane-przewoznika',
        md: 'dane-dostawy',
        prOpt: { label: 'GPW' },
        mdOpt: { label: 'BIOSYSTEM' },
        dz: '04.12.2026',
        dzPlik: '04.12.26',
        komentarz1: 'komentarz 1',
        komentarz2: 'komentarz 2',
        routeFields: { nazwaTrasy: 'GPW-04.12.26-01', stawkaTrasy: '100' },
      };
      const appendResult = options?.appendResult ?? { ok: true, numer: '1500' };
      const sandbox: Record<string, unknown> = {
        window: windowState,
        document: {
          getElementById(id: string) {
            return els[id] ?? null;
          },
          querySelectorAll() {
            return [];
          },
        },
        console,
        Promise,
        transportApiEnabled: true,
        wordDocEnabled: true,
        adresy: [point, { ...point, adres: 'Drugie 2', sklep: 'Sklep 2' }],
        formForGenerate: () => form,
        offerBolecinAwizacja_: () => options?.offerBolecin === true && !windowState.__bolecinAwizacjaChoice,
        resolveRouteFieldsBeforeSave: (fields: unknown) => Promise.resolve(fields),
        aggregateRodzajZbiorkiFromSealRows: () => 'manualna',
        iloscWorkowFromAwizacja_: (count: number) => count,
        assignRouteBody(payload: Record<string, unknown>, fields: { nazwaTrasy?: string; stawkaTrasy?: string } | null) {
          if (!fields) return;
          payload.nazwaTrasy = fields.nazwaTrasy;
          payload.stawkaTrasy = fields.stawkaTrasy;
        },
        assignBolecinAwizacja_(payload: Record<string, unknown>) {
          const choice = windowState.__bolecinAwizacjaChoice as { add?: boolean; okno?: string } | null;
          if (!choice || !choice.add) return;
          payload.awizujBolecin = true;
          payload.oknoAwizacji = choice.okno || '';
        },
        assignBulkBolecinAwizacja_(payload: Record<string, unknown>, mdOpt: unknown) {
          (sandbox.assignBolecinAwizacja_ as (payload: Record<string, unknown>, mdOpt: unknown) => void)(payload, mdOpt);
        },
        isManualTransportNumer(inputValue: string, previewNumer: string) {
          const value = String(inputValue || '').trim();
          return value !== '' && value !== String(previewNumer || '');
        },
        appendTransportRow(payload: Record<string, unknown>) {
          calls.append.push({ ...payload });
          return Promise.resolve(appendResult);
        },
        rememberRouteAfterSuccessfulSave() {},
        updateTransportCutoffAfterAppend(_point: unknown, dz: string) {
          calls.cutoffs.push(dz);
        },
        showAwizacjaNotice_(...args: unknown[]) {
          calls.notices.push(args);
        },
        closeDocModal() {
          calls.closed += 1;
        },
        clearBulkSelection() {
          calls.cleared += 1;
        },
        delayMs() {
          return Promise.resolve();
        },
        ensureDocxLibrariesLoaded() {
          calls.libs += 1;
          return Promise.resolve();
        },
        renderDocxAndDownload(_p: unknown, _pr: unknown, _md: unknown, _prOpt: unknown, _dz: unknown, _dzPlik: unknown, numer: string) {
          calls.render.push(numer);
        },
        rebuildDocPreparedLists() {},
        buildDocListsFromSealRows() {
          return { lista: '1' };
        },
        setTransportDatesLoading() {},
        mapApiErrorCard_(report: { code?: string; summary?: string; effect?: string }) {
          calls.cards.push(report);
        },
        showMapFormError_() {},
        showMapErrorCard(report: { code?: string; summary?: string; effect?: string }) {
          calls.cards.push(report);
        },
        docGenerateCrashed_(err: unknown) {
          throw err;
        },
        initDocComboboxes() {},
        initDayMultiPickers() {},
        closeBulkRatesModal() {},
        runBulkRatesSave() {},
        syncBulkRatesTargetUi() {},
        validateBulkRatesFields() {},
        closeBolecinAwizacjaModal_() {},
        acceptBolecinAwizacja_() {},
        refreshAllDocPreparedLists() {},
        onRouteCheckboxChange() {},
        onRouteNameInput() {},
        onNowaTrasaClick() {},
        onRouteRateInput() {},
        refreshRouteNameField() {},
      };
      sandbox.formForGenerate_ = sandbox.formForGenerate;
      runInNewContext(docGenerateBrowserScript(), sandbox);
      const runDocGenerate = sandbox.runDocGenerate as () => void;
      return {
        calls,
        els,
        windowState,
        runDocGenerate,
        clickExcel() {
          const btn = els['doc-btn-save-excel'];
          if (!btn?.onclick) throw new Error('Brak przycisku Tylko zapisz w Excelu');
          btn.onclick();
        },
        clickWord() {
          const btn = els['doc-btn-ok'];
          if (!btn?.onclick) throw new Error('Brak przycisku Pobierz .docx');
          btn.onclick();
        },
      };
    }

    async function flushExcelSave() {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    }

    it('test_save_excel_when_single_point_should_append_register_row_without_word', async () => {
      const excel = loadExcelSaveHarness();
      excel.clickExcel();
      await flushExcelSave();
      const word = loadExcelSaveHarness();
      word.clickWord();
      await flushExcelSave();

      expect(excel.calls.append).toEqual(word.calls.append);
      expect(excel.calls.append[0]).toMatchObject({
        numer: '',
        adresSklepu: '62-320 Miłosław Leśna 1',
        podmiotHandlowy: 'PH Sp.',
        sklep: 'Sklep 1',
        dataOdbioru: '04.12.2026',
        ktoOdbiera: 'GPW',
        miejsceZrzutu: 'BIOSYSTEM',
        rodzajZbiorki: 'manualna',
        iloscWorkow: 1,
        komentarz1: 'komentarz 1',
        komentarz2: 'komentarz 2',
        nazwaTrasy: 'GPW-04.12.26-01',
        stawkaTrasy: '100',
      });
      expect(excel.calls.render).toEqual([]);
      expect(excel.calls.libs).toBe(0);
      expect(excel.calls.notices[0]?.[0]).toBe('Zapisano w Excelu: 1500');
      expect(excel.calls.closed).toBe(1);
      expect(excel.calls.cutoffs).toEqual(['04.12.2026']);
      expect(word.calls.render).toEqual(['1500']);
      expect(word.calls.libs).toBe(1);
    });

    it('test_save_excel_when_manual_number_should_save_typed_number_without_word', async () => {
      const excel = loadExcelSaveHarness();
      excel.els['doc-inp-numer-zlecenia'].value = '9999';
      excel.clickExcel();
      await flushExcelSave();

      expect(excel.calls.append[0]?.numer).toBe('9999');
      expect(excel.calls.render).toEqual([]);
      expect(excel.calls.libs).toBe(0);
      expect(excel.calls.notices[0]?.[0]).toBe('Zapisano w Excelu: 9999');
    });

    it('test_save_excel_when_manual_number_save_fails_should_not_mention_protocol', async () => {
      const excel = loadExcelSaveHarness({ appendResult: { ok: false, error: 'arkusz zajęty' } });
      excel.els['doc-inp-numer-zlecenia'].value = '9999';
      excel.clickExcel();
      await flushExcelSave();

      expect(excel.calls.append[0]?.numer).toBe('9999');
      expect(excel.calls.render).toEqual([]);
      expect(excel.calls.libs).toBe(0);
      expect(excel.calls.cards[0]?.effect).toBe('Wiersz rejestru transportu może nie być w arkuszu.');
      expect(excel.calls.cards[0]?.effect).not.toContain('Protokół');
    });

    it('test_save_excel_when_bulk_should_append_each_point_without_word', async () => {
      const excel = loadExcelSaveHarness();
      excel.windowState.__docModalMode = 'bulk';
      excel.windowState.__docBulkPointJobs = [
        { pointIdx: 0, filteredSeals: [{ numerPlomby: 'A' }] },
        { pointIdx: 1, filteredSeals: [{ numerPlomby: 'B' }, { numerPlomby: 'C' }] },
      ];
      excel.clickExcel();
      await flushExcelSave();

      expect(excel.calls.append).toHaveLength(2);
      expect(excel.calls.append[0]?.iloscWorkow).toBe(1);
      expect(excel.calls.append[1]?.iloscWorkow).toBe(2);
      expect(excel.calls.append[1]?.adresSklepu).toBe('Drugie 2');
      expect(excel.calls.render).toEqual([]);
      expect(excel.calls.libs).toBe(0);
      expect(excel.calls.notices[0]?.[0]).toBe('Zapisano w Excelu: 2 wiersze.');
      expect(excel.calls.cleared).toBe(1);
      expect(excel.calls.closed).toBe(1);
    });

    it('test_save_excel_when_bolecin_awizacja_accepted_should_keep_skip_word_and_mark_awizacja', async () => {
      const excel = loadExcelSaveHarness({ offerBolecin: true });
      excel.clickExcel();
      await flushExcelSave();
      expect(excel.calls.append).toHaveLength(0);
      expect(excel.windowState.__docSkipWord).toBe(true);

      excel.windowState.__bolecinAwizacjaChoice = { add: true, okno: '8:00–12:00' };
      excel.runDocGenerate();
      await flushExcelSave();

      expect(excel.calls.append).toHaveLength(1);
      expect(excel.calls.append[0]).toMatchObject({ awizujBolecin: true, oknoAwizacji: '8:00–12:00' });
      expect(excel.calls.render).toEqual([]);
      expect(excel.calls.libs).toBe(0);
      expect(excel.calls.notices[0]?.[0]).toBe('Zapisano w Excelu: 1500');
    });

    it('test_setDocModalMode_when_transport_api_missing_should_hide_excel_button', () => {
      const src = docModalBrowserScript();
      const fnSrc = src.slice(src.indexOf('function setDocModalMode'), src.indexOf('function preparePointDocSeals'));
      const excelBtn = { hidden: false, textContent: '' };
      const ctx = {
        transportApiEnabled: true,
        window: { __bulkDocPointIdxs: [0, 1], __docModalMode: '' },
        document: {
          getElementById(id: string) {
            if (id === 'doc-btn-save-excel') return excelBtn;
            if (id === 'doc-btn-ok') return { textContent: '' };
            return { hidden: false, textContent: '' };
          },
        },
      };
      const setMode = runInNewContext(`${fnSrc}\nsetDocModalMode;`, ctx) as (mode: string) => void;
      setMode('single');
      expect(excelBtn.hidden).toBe(false);
      expect(excelBtn.textContent).toBe('Tylko zapisz w Excelu');
      ctx.transportApiEnabled = false;
      setMode('bulk');
      expect(excelBtn.hidden).toBe(true);
      expect(excelBtn.textContent).toBe('Tylko zapisz w Excelu (wszystkie)');
    });

    it('test_ensureDocxLibrariesLoaded_when_script_fails_should_load_again_on_next_call', async () => {
      const html = protocolHtml();
      const src = html.slice(html.indexOf('var docxLibsPromise = null;'), html.indexOf('function sanitizeFileNamePart('));
      type FakeScript = {
        src: string;
        parentNode: { removeChild: (s: FakeScript) => void } | null;
        onload: (() => void) | null;
        onerror: (() => void) | null;
        setAttribute: (name: string, value: string) => void;
        getAttribute: (name: string) => string | null;
      };
      const inHead: FakeScript[] = [];
      let failNext = true;
      const head = {
        appendChild(s: FakeScript) {
          inHead.push(s);
          s.parentNode = head;
          const fail = failNext;
          failNext = false;
          queueMicrotask(() => (fail ? s.onerror?.() : s.onload?.()));
        },
        removeChild(s: FakeScript) {
          inHead.splice(inHead.indexOf(s), 1);
        },
      };
      const document = {
        head,
        querySelector: (sel: string) => inHead.find((s) => sel === `script[src="${s.src}"]`) ?? null,
        createElement: (): FakeScript => {
          const attrs: Record<string, string> = {};
          return {
            src: '',
            parentNode: null,
            onload: null,
            onerror: null,
            setAttribute: (name, value) => { attrs[name] = value; },
            getAttribute: (name) => attrs[name] ?? null,
          };
        },
      };
      const ensure = runInNewContext(`${src}\nensureDocxLibrariesLoaded;`, { document, Promise }) as () => Promise<void>;

      await expect(ensure()).rejects.toThrow('script: ');
      expect(inHead).toHaveLength(0);
      await expect(ensure()).resolves.toBeUndefined();
      expect(inHead).toHaveLength(3);
    });

    it('test_proposeFreshRouteName_when_name_calculation_fails_should_not_blame_fetch', () => {
      const html = protocolHtml();
      const body = html.slice(html.indexOf('function proposeFreshRouteName('), html.indexOf('function resolveRouteFieldsBeforeSave('));
      expect(body).toContain('Nie udało się pobrać zajętych nazw tras.');
      expect(body).toContain("failFresh(err && err.message || err, null, 'Nie udało się wyliczyć nazwy nowej trasy.')");
    });

    it('test_loadBulkTransportDates_when_fetch_or_ok_false_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      const body = html.slice(
        html.indexOf('function loadBulkTransportDates('),
        html.indexOf('function podwykoOptionMatchesQuery('),
      );
      expect(body.split("code: 'MAP-E-TRANSPORT-DATES'").length - 1).toBe(2);
      expect(body).toContain('Nie udało się pobrać ostatnich dat transportu.');
      expect(body).toContain('Pinezki są bez ostatniego odbioru. Filtr worków nie odcina starych dat.');
      expect(body).toContain("place: 'map/browser/errorsApi.ts loadBulkTransportDates'");
      expect(body).toContain("String(resp && resp.error ? resp.error : 'ok: false')");
      expect(body).toContain('String(err && err.message || err)');
      expect(body).toContain('window.__transportDatesLoaded = true');
      expect(body).toContain("fetchTransportGetRetry_({ action: 'bulkLastTransportDates' })");
      expect(body).toContain("'MAP-E-MARKER-REFRESH'");
      expect(body).toContain('pinezki się nie odświeżyły');
    });

    it('test_loadDocModalData_when_preview_fails_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      const single = html.slice(
        html.indexOf('function loadDocModalData('),
        html.indexOf('function findPodwykoIdxByLabel('),
      );
      const bulk = html.slice(
        html.indexOf('function loadBulkDocModalData('),
        html.indexOf('function loadDocModalData('),
      );
      expect(single.split("code: 'MAP-E-DOC-NUMBER'").length - 1).toBe(2);
      expect(single).toContain('Nie udało się pobrać numeru protokołu.');
      expect(single).toContain('Nie udało się pobrać danych transportu do protokołu.');
      expect(single).toContain("place: 'map/browser/docModal.ts loadDocModalData'");
      expect(single).not.toContain('Nie udało się pobrać danych transportu —');
      expect(bulk.split("code: 'MAP-E-BULK-DOC-NUMBER'").length - 1).toBe(2);
      expect(bulk).toContain('Nie udało się podejrzeć numeru protokołów zbiorczych.');
      expect(bulk).toContain("place: 'map/browser/docModal.ts loadBulkDocModalData'");
      expect(bulk).toContain("finishBulkLoading('')");
      expect(bulk).toContain("fetchTransportGetRetry_({ action: 'previewNumber' })");
      expect(single).toContain("fetchTransportGetRetry_({ action: 'modalData'");
    });

    it('test_route_name_and_rate_when_lookup_fails_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      const rate = html.slice(
        html.indexOf('function lookupRouteRateNow('),
        html.indexOf('function applyShownRouteName('),
      );
      const fresh = html.slice(
        html.indexOf('function proposeFreshRouteName('),
        html.indexOf('function resolveRouteFieldsBeforeSave('),
      );
      const resolve = html.slice(
        html.indexOf('function resolveRouteFieldsBeforeSave('),
        html.indexOf('function miejsceIsBolecin_('),
      );
      expect(rate).toContain("code: 'MAP-E-ROUTE-RATE'");
      expect(rate).toContain('Nie udało się pobrać stawki trasy.');
      expect(rate).toContain("place: 'map/browser/routeForm.ts lookupRouteRateNow'");
      expect(rate).toContain('if (ticket !== routeRateRequest) return;');
      expect(fresh).toContain("code: 'MAP-E-ROUTE-NAME-FRESH'");
      expect(fresh).toContain('Zapis przerwany, żeby nie nadać numeru, który już jest.');
      expect(fresh).toContain("place: 'map/browser/routeForm.ts proposeFreshRouteName'");
      expect(fresh).not.toContain('return fromNames([]);');
      expect(resolve).toContain('if (proposal == null) return null;');
      expect(resolve).toContain("code: 'MAP-E-ROUTE-FULL'");
      expect(resolve).not.toContain('alert(');
    });

    it('test_readMapJson_when_body_is_not_json_should_keep_the_caller_effect_and_switch_the_code', () => {
      const html = protocolHtml();
      const reader = html.slice(html.indexOf('function readMapJson_('), html.indexOf('function mapApiErrorCard_('));
      const chooser = html.slice(html.indexOf('function mapApiErrorCard_('), html.indexOf('var mapNoticeHideTimer'));
      expect(reader).toContain('notJson: true');
      expect(reader).toContain('res.status === 401');
      expect(chooser).toContain("notJson ? 'MAP-E-NOT-JSON'");
      expect(chooser).toContain('resp.status === 401');
      expect(reader).toContain('mapHtmlSnippet_(body)');
      const snippetSrc = html.slice(
        html.indexOf('function mapHtmlSnippet_('),
        html.indexOf('function readMapJson_('),
      );
      const snippet = runInNewContext(`${snippetSrc}\nmapHtmlSnippet_;`) as (body: string) => string;
      const page =
        '<!DOCTYPE html><html><head><title>Error</title><style>body{color:red}</style></head><body><p>Exception: Service Spreadsheets failed while accessing document</p></body></html>';
      const shown = snippet(page);
      expect(shown).toContain('Exception: Service Spreadsheets failed while accessing document');
      expect(shown).not.toContain('<!DOCTYPE');
      expect(shown).not.toContain('<head>');
      expect(html).toContain('return readMapJson_(res)');
      expect(html).toContain("partial ? 'MAP-E-BULK-RATES-PARTIAL' : 'MAP-E-BULK-RATES'");
      expect(html).toContain("data-status-source");
      expect(html).toContain("code: 'MAP-E-AUTH-MISMATCH'");
      expect(html).not.toContain('hasło Pages i Worker się różnią. Skontaktuj się z administratorem.');
    });

    it('test_mapApiErrorCard_when_proxy_auth_mismatch_should_not_show_second_card', () => {
      const html = protocolHtml();
      const chooser = html.slice(html.indexOf('function mapApiErrorCard_('), html.indexOf('var mapNoticeHideTimer'));
      const shown: unknown[] = [];
      const card = runInNewContext(`${chooser}\nmapApiErrorCard_;`, {
        showMapErrorCard: (r: unknown) => shown.push(r),
      }) as (report: object, resp: object | null, err: object | null) => void;

      card({ code: 'MAP-E-TRANSPORT-DATES' }, { ok: false, error: 'proxy_auth_mismatch' }, null);
      card({ code: 'MAP-E-TRANSPORT-DATES' }, { ok: false, error: 'boom' }, null);

      expect(shown).toHaveLength(1);
    });

    it('test_docGenerateCrashed_when_called_should_unlock_button_and_show_card', () => {
      const html = protocolHtml();
      const src = html.slice(html.indexOf('function docGenerateCrashed_('), html.indexOf('function miejsceIsBolecin_('));
      const okBtn = { disabled: true };
      const loading: unknown[] = [];
      const shown: Array<{ code: string; place: string; technical: string }> = [];
      const crashed = runInNewContext(`${src}\ndocGenerateCrashed_;`, {
        console: { error: () => undefined },
        document: { getElementById: (id: string) => (id === 'doc-btn-ok' ? okBtn : null) },
        setTransportDatesLoading: (...args: unknown[]) => loading.push(args),
        showMapErrorCard: (r: { code: string; place: string; technical: string }) => shown.push(r),
      }) as (err: Error, place: string) => void;

      crashed(new Error('boom'), 'map/browser/docGenerate.ts runDocGenerate');

      expect(okBtn.disabled).toBe(false);
      expect(loading).toEqual([[false]]);
      expect(shown).toEqual([
        expect.objectContaining({ code: 'MAP-E-DOC-GENERATE', place: 'map/browser/docGenerate.ts runDocGenerate', technical: 'boom' }),
      ]);
    });

    function loadSetMarkerVisible(clustered: boolean) {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      const src = html.slice(html.indexOf('function setMarkerVisible('), html.indexOf('function applyClusteringMode('));
      const inCluster = new Set<object>();
      const onMap = new Set<object>();
      const fn = runInNewContext(`${src}\nsetMarkerVisible;`, {
        isClusteringEnabled: () => clustered,
        markersCluster: {
          hasLayer: (m: object) => inCluster.has(m),
          removeLayer: (m: object) => inCluster.delete(m),
        },
        map: {
          hasLayer: (m: object) => onMap.has(m),
          removeLayer: (m: object) => onMap.delete(m),
        },
      }) as (marker: object, on: boolean, adds: object[], removals: object[]) => void;
      const marker = (): { addTo: () => void } => {
        const m = { addTo: () => onMap.add(m) };
        return m;
      };
      return { fn, inCluster, onMap, marker };
    }

    it('test_setMarkerVisible_when_clustered_should_batch_adds_for_new_markers', () => {
      const { fn, marker } = loadSetMarkerVisible(true);
      const adds: object[] = [];
      const removals: object[] = [];
      const a = marker();
      const b = marker();
      fn(a, true, adds, removals);
      fn(b, true, adds, removals);
      expect(adds).toEqual([a, b]);
      expect(removals).toEqual([]);
    });

    it('test_setMarkerVisible_when_already_in_cluster_should_do_nothing', () => {
      const { fn, inCluster, marker } = loadSetMarkerVisible(true);
      const a = marker();
      inCluster.add(a);
      const adds: object[] = [];
      const removals: object[] = [];
      fn(a, true, adds, removals);
      expect(adds).toEqual([]);
      expect(removals).toEqual([]);
      expect(inCluster.has(a)).toBe(true);
    });

    it('test_setMarkerVisible_when_hidden_from_cluster_should_batch_removal', () => {
      const { fn, inCluster, marker } = loadSetMarkerVisible(true);
      const a = marker();
      inCluster.add(a);
      const adds: object[] = [];
      const removals: object[] = [];
      fn(a, false, adds, removals);
      expect(removals).toEqual([a]);
      expect(adds).toEqual([]);
    });

    it('test_setMarkerVisible_when_clustering_turned_off_should_move_marker_to_map', () => {
      const { fn, inCluster, onMap, marker } = loadSetMarkerVisible(false);
      const a = marker();
      inCluster.add(a);
      fn(a, true, [], []);
      expect(inCluster.has(a)).toBe(false);
      expect(onMap.has(a)).toBe(true);
    });

    it('test_applyMarkerDisplayIcon_when_look_unchanged_should_skip_setIcon', () => {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      const src = html.slice(html.indexOf('function applyMarkerDisplayIcon('), html.indexOf('function clusterLabelColor('));
      const apply = runInNewContext(`${src}\napplyMarkerDisplayIcon;`, {
        isBulkPointSelected: () => false,
        colorBulkSelected: '#000',
        pointNeverHadTransport: () => false,
        pinIcon: (fill: string, highlighted: boolean) => ({ fill, highlighted }),
      }) as (entry: object, highlight: boolean) => void;
      const setIcon = vi.fn();
      const entry = { pointIdx: 0, kolor: '#97F0C7', marker: { options: {}, setIcon } };
      apply(entry, false);
      apply(entry, false);
      apply(entry, true);
      expect(setIcon).toHaveBeenCalledTimes(2);
      expect(setIcon).toHaveBeenLastCalledWith({ fill: '#97F0C7', highlighted: true });
    });

    it('test_applyMarkerDisplayIcon_when_shop_never_had_transport_should_use_red_border', () => {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      const src = html.slice(html.indexOf('function applyMarkerDisplayIcon('), html.indexOf('function clusterLabelColor('));
      let never = true;
      const apply = runInNewContext(`${src}\napplyMarkerDisplayIcon;`, {
        isBulkPointSelected: () => false,
        colorBulkSelected: '#000',
        pointNeverHadTransport: () => never,
        pinIcon: (fill: string, highlighted: boolean, noTransport: boolean) => ({ fill, highlighted, noTransport }),
      }) as (entry: object, highlight: boolean) => void;
      const setIcon = vi.fn();
      const entry = { pointIdx: 0, kolor: '#97F0C7', marker: { options: {}, setIcon } };
      apply(entry, false);
      never = false;
      apply(entry, false);
      expect(setIcon).toHaveBeenCalledTimes(2);
      expect(setIcon).toHaveBeenNthCalledWith(1, { fill: '#97F0C7', highlighted: false, noTransport: true });
      expect(setIcon).toHaveBeenLastCalledWith({ fill: '#97F0C7', highlighted: false, noTransport: false });
    });

    it('test_buildMapHtml_should_leave_clustering_off_by_default_and_debounce_search_input', () => {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      expect(html).toContain('id="map-cluster-toggle"');
      expect(html).not.toContain('id="map-cluster-toggle" checked');
      expect(html).toContain(`searchInputTimer = setTimeout(applyAddressSearch, ${MAP_SEARCH_INPUT_DEBOUNCE_MS});`);
      expect(html).not.toContain("addEventListener('input', applyAddressSearch)");
    });

    it('test_isClusteringEnabled_when_map_first_opens_should_read_unchecked_toggle', () => {
      const html = buildMapHtml(sampleGeocoded(), sampleUncertainGeocoded(), 'https://example.com/woj.json');
      const tag = html.match(/<input\b[^>]*\bid="map-cluster-toggle"[^>]*>/);
      expect(tag).not.toBeNull();
      const checked = tag![0]
        .replace(/^<input\b/i, '')
        .replace(/\/?>$/, '')
        .trim()
        .split(/\s+/)
        .some((attr) => attr === 'checked' || attr.startsWith('checked='));
      const enabledSrc = html.slice(
        html.indexOf('function isClusteringEnabled('),
        html.indexOf('function setMarkerVisible('),
      );
      const modeSrc = html.slice(html.indexOf('function applyClusteringMode('), html.indexOf('var markerEntries'));
      const addLayer = vi.fn();
      const loaded = runInNewContext(
        `${enabledSrc}\n${modeSrc}\n({ isClusteringEnabled: isClusteringEnabled, applyClusteringMode: applyClusteringMode });`,
        {
          document: {
            getElementById: (id: string) => (id === 'map-cluster-toggle' ? { checked } : null),
          },
          map: { hasLayer: () => false, addLayer, removeLayer: vi.fn() },
          markersCluster: {},
          applyAddressSearch: vi.fn(),
        },
      ) as { isClusteringEnabled: () => boolean; applyClusteringMode: () => void };

      expect(checked).toBe(false);
      expect(loaded.isClusteringEnabled()).toBe(false);
      loaded.applyClusteringMode();
      expect(addLayer).not.toHaveBeenCalled();
    });

    it('test_buildMapHtml_route_fields_then_should_be_caught_in_single_and_bulk_generate', () => {
      const html = protocolHtml();
      expect(html).toContain(".catch(function (err) { docGenerateCrashed_(err, 'map/browser/docGenerate.ts runDocGenerate'); });");
      expect(html).toContain(".catch(function (err) { docGenerateCrashed_(err, 'map/browser/docGenerate.ts runBulkDocGenerate'); });");
    });

    it('test_buildMapHtml_point_doc_should_embed_only_miejsce_zaladunku', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).toContain('"doc":{"miejsce_zaladunku":');
      expect(html).not.toContain('"lista_plomb_xml"');
      expect(html).not.toContain('"lista_plomb"');
      expect(html).not.toContain('"plomby"');
    });

    it('test_buildMapHtml_should_inject_mapSharedBrowserScript', () => {
      expect(protocolHtml()).toContain(mapSharedBrowserScript());
    });

    const sharedFunctionNames = [...mapSharedBrowserScript().matchAll(/^function (\w+)\(/gm)].map((m) => m[1]);

    it('test_mapSharedBrowserScript_should_declare_seal_list_and_address_helpers', () => {
      expect(sharedFunctionNames).toEqual(
        expect.arrayContaining([
          'buildDocListaPlombFields',
          'resolveTransportLastForPoint',
          'addressWithCommaAfterLocality',
          'isBolecinPlace',
          'podwykoOptionMatchesSearch',
        ]),
      );
    });

    it.each(sharedFunctionNames)('test_buildMapHtml_shared_function_%s_declared_once', (name) => {
      const declarations = protocolHtml().split(`function ${name}(`).length - 1;
      expect(declarations).toBe(1);
    });

    describe('mapSharedBrowserScript VM', () => {
    function loadShared(): Record<string, (...args: unknown[]) => unknown> {
      const sandbox: Record<string, unknown> = {};
      runInNewContext(
        `${mapSharedBrowserScript()}
__api = { ${sharedFunctionNames.map((n) => `${n}: ${n}`).join(', ')} };`,
        sandbox,
      );
      return sandbox.__api as Record<string, (...args: unknown[]) => unknown>;
    }

    /** Wynik z innego realm VM → zwykły obiekt do porównania. */
    function plain(value: unknown): unknown {
      return JSON.parse(JSON.stringify(value));
    }

    const docSealRows = [
      { numerPlomby: ' 1001 ', dataZamknieciaWorka: '2026-06-03', zbiorka: 'Ręczna' },
      { numerPlomby: '1002', dataZamknieciaWorka: '15.06.2026', zbiorka: 'Maszyna' },
      { numerPlomby: '1003', dataZamknieciaWorka: '46190', zbiorka: 'Recz' },
      { numerPlomby: '1004', dataZamknieciaWorka: '2026-13-40', zbiorka: '' },
      { numerPlomby: '', dataZamknieciaWorka: '01.06.2026', zbiorka: 'Ręczna' },
      { numerPlomby: 'A<&>"', dataZamknieciaWorka: '', zbiorka: 'Maszyna' },
    ];

    it('test_mapSharedBrowserScript_buildDocListaPlombFields_should_match_ts', () => {
      expect(plain(loadShared().buildDocListaPlombFields(docSealRows, { withoutListaPlomb: false }))).toEqual(
        buildDocListaPlombFields(docSealRows as SheetRow[], { withoutListaPlomb: false }),
      );
    });

    it('test_mapSharedBrowserScript_buildDocListaPlombFields_without_list_should_match_ts', () => {
      expect(plain(loadShared().buildDocListaPlombFields(docSealRows, { withoutListaPlomb: true }))).toEqual(
        buildDocListaPlombFields(docSealRows as SheetRow[], { withoutListaPlomb: true }),
      );
    });

    it('test_mapSharedBrowserScript_filterSealRowsByMinClosureDate_should_match_ts', () => {
      const cutoff = Date.UTC(2026, 5, 10);
      expect(plain(loadShared().filterSealRowsByMinClosureDate(docSealRows, cutoff))).toEqual(
        filterSealRowsByMinClosureDate(docSealRows, cutoff),
      );
    });

    it('test_mapSharedBrowserScript_resolveCollectibleSealCount_should_match_ts', () => {
      const api = loadShared();
      const rows = [{ odebraneZHarmonogramu: true }, {}, { odebraneZHarmonogramu: false }];
      expect(api.resolveCollectibleSealCount(rows, 9)).toBe(resolveCollectibleSealCount(rows, 9));
      expect(api.resolveCollectibleSealCount([], 9)).toBe(resolveCollectibleSealCount([], 9));
      expect(api.resolveCollectibleSealCount(undefined, 4)).toBe(4);
    });

    it('test_mapSharedBrowserScript_resolveTransportLastForPoint_should_match_ts', () => {
      const adres = '00-001 Warszawa ul. Testowa 1';
      const keyA = buildTransportShopKey('Firma A', adres);
      const keyB = buildTransportShopKey('Firma B', adres);
      const byKey = { [keyA]: Date.UTC(2026, 5, 1), [keyB]: Date.UTC(2026, 5, 10) };
      const ktoByKey = { [keyB]: 'Kierowca B' };
      const point = { podmiotHandlowy: 'Firma A', podmiotyHandlowe: ['Firma B', 'firma a'], adres };
      expect(plain(loadShared().resolveTransportLastForPoint(point, byKey, ktoByKey))).toEqual(
        resolveTransportLastForPoint(point, byKey, ktoByKey),
      );
      expect(loadShared().resolveTransportLastForPoint(point, undefined, undefined)).toBeNull();
    });

    it.each([
      ['62-320 Miłosław ul. Leśna 1', 'Miłosław'],
      ['65-001 Zielona Góra Wrocławska 5', ''],
      ['63-000 Środa Wielkopolska Kórnicka 2', ''],
      ['33-300 Nowy Sącz Lwowska 1', 'Nowy Sącz'],
      ['55-200 Oława, Rynek 1', 'Oława'],
      ['ul. Bez Kodu 7', ''],
      ['', 'Gdzieś'],
    ])('test_mapSharedBrowserScript_addressWithCommaAfterLocality_%s_should_match_ts', (adres, miasto) => {
      expect(loadShared().addressWithCommaAfterLocality(adres, miasto)).toBe(
        addressWithCommaAfterLocality(adres, miasto),
      );
    });

    it('test_mapSharedBrowserScript_addressWithCommaAfterLocality_when_null_input_should_return_empty', () => {
      expect(loadShared().addressWithCommaAfterLocality(null, null)).toBe('');
    });

    it.each(['Bolęcin', 'BIOSYSTEM S.A.', 'Bolecin ', 'Kraków', ''])(
      'test_mapSharedBrowserScript_isBolecinPlace_%s_should_match_ts',
      (text) => {
        expect(loadShared().isBolecinPlace(text)).toBe(isBolecinPlace(text));
      },
    );

    it('test_mapSharedBrowserScript_podwykoOptionMatchesSearch_should_match_ts', () => {
      const api = loadShared();
      for (const q of ['', 'trans', 'NIP 123', 'żółw']) {
        expect(api.podwykoOptionMatchesSearch('Trans-Pol', 'Trans-Pol Sp. z o.o. NIP 1234567890', q)).toBe(
          podwykoOptionMatchesSearch('Trans-Pol', 'Trans-Pol Sp. z o.o. NIP 1234567890', q),
        );
      }
    });

    it('test_mapSharedBrowserScript_classifyMapPointZbiorka_when_reczna_without_polish_letter_should_return_reczna', () => {
      const api = loadShared();
      expect(api.classifyMapPointZbiorka('Reczna')).toBe('reczna');
      expect(api.classifyMapPointZbiorka('Reczna / Maszyna')).toBe('obie');
    });

    it('test_mapSharedBrowserScript_normalizeForAddressSearch_should_match_ts', () => {
      const input = 'ul. Św.Jana  5, ŁÓDŹ al. gen. Andersa';
      expect(loadShared().normalizeForAddressSearch(input)).toBe(normalizeForAddressSearch(input));
    });

    it('test_mapSharedBrowserScript_mapPointMatchesSearch_when_label_matches_should_return_true', () => {
      expect(loadShared().mapPointMatchesSearch('Leśna 1', ['Żabka Polska'], 'zabka')).toBe(true);
    });

    it('test_mapSharedBrowserScript_buildTransportShopKey_should_match_ts', () => {
      expect(loadShared().buildTransportShopKey('Żabka', 'ul. Leśna 1')).toBe(
        buildTransportShopKey('Żabka', 'ul. Leśna 1'),
      );
    });

    it('test_mapSharedBrowserScript_filters_should_match_ts', () => {
      const api = loadShared();
      expect(api.mapPointMatchesZbiorkaFilter('Ręczna / Maszyna', 'obie')).toBe(
        mapPointMatchesZbiorkaFilter('Ręczna / Maszyna', 'obie'),
      );
      expect(api.mapPointMatchesWgHarmonogramuFilter(' TAK ', 'tak')).toBe(true);
      expect(api.mapPointMatchesWojewodztwoFilter('swietokrzyskie', ['Świętokrzyskie'])).toBe(true);
      expect(api.mapPointMatchesPrzewoznikFilter('GPW', ['gpw'], 'gp')).toBe(
        mapPointMatchesPrzewoznikFilter('GPW', ['gpw'], 'gp'),
      );
      const brakKey = brakPrzewoznikaFilterKey();
      expect(api.brakPrzewoznikaFilterKey()).toBe(brakKey);
      expect(api.mapPointMatchesPrzewoznikFilter('', [brakKey], 'brak', true)).toBe(
        mapPointMatchesPrzewoznikFilter('', [brakKey], 'brak', true),
      );
      expect(plain(api.uniquePrzewoznicy(['Janex', 'janex', 'GPW']))).toEqual(
        uniquePrzewoznicy(['Janex', 'janex', 'GPW']),
      );
    });

    it('test_mapSharedBrowserScript_normalizeWojewodztwoLabel_should_match_ts', () => {
      const api = loadShared();
      for (const raw of ['swietokrzyskie', 'KUJAWSKO-POMORSKIE', '', 'do uzupełnienia', 'Inne']) {
        expect(api.normalizeWojewodztwoLabel(raw)).toBe(normalizeWojewodztwoLabel(raw));
      }
    });

    it('test_mapSharedBrowserScript_formatWojewodztwoFilterSummary_should_match_ts', () => {
      const selected = ['Mazowieckie', 'Śląskie'];
      expect(loadShared().formatWojewodztwoFilterSummary(selected)).toBe(formatWojewodztwoFilterSummary(selected));
    });

    it('test_mapSharedBrowserScript_defaultDateZaladunkuYmd_friday_afternoon_should_return_monday', () => {
      expect(loadShared().defaultDateZaladunkuYmd(new Date(2026, 5, 5, 10, 0, 0))).toBe('2026-06-08');
    });

    it('test_mapSharedBrowserScript_parseDataZamknieciaWorkaToSortMs_two_digit_year_should_match_ts', () => {
      expect(loadShared().parseDataZamknieciaWorkaToSortMs('13.08.26')).toBe(
        parseDataZamknieciaWorkaToSortMs('13.08.26'),
      );
    });

    it('test_mapSharedBrowserScript_formatRodzajZbiorkiForDoc_recz_should_return_reczna', () => {
      expect(loadShared().formatRodzajZbiorkiForDoc('Recz')).toBe(formatRodzajZbiorkiForDoc('Recz'));
      expect(loadShared().formatRodzajZbiorkiForDoc('Recz')).toBe('ręczna');
    });

    it('test_mapSharedBrowserScript_aggregateRodzajZbiorkiFromSealRows_should_match_ts', () => {
      const rows = [
        { numerPlomby: '1', zbiorka: 'Recz' },
        { numerPlomby: '2', zbiorka: 'Maszyna' },
        { numerPlomby: '', zbiorka: 'Ręczna' },
      ];
      expect(loadShared().aggregateRodzajZbiorkiFromSealRows(rows)).toBe(aggregateRodzajZbiorkiFromSealRows(rows));
      expect(loadShared().aggregateRodzajZbiorkiFromSealRows(rows)).toBe('ręczna i automatyczna');
    });
    });

    it('test_prewarm_and_voivodeship_when_they_fail_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      const prewarm = html.slice(
        html.indexOf('function prewarmDocxTemplateCache('),
        html.indexOf('var docxLibsPromise'),
      );
      expect(prewarm).toContain("code: 'MAP-E-TEMPLATE-BYTES'");
      expect(prewarm).toContain('Szablon Word jest uszkodzony.');
      expect(prewarm).toContain("place: 'map/browser/docxRender.ts prewarmDocxTemplateCache'");
      expect(html).toContain("code: 'MAP-E-VOIVODESHIP'");
      expect(html).toContain('Nie udało się wczytać granic województw.');
      expect(html).toContain("place: 'map/browser/bootstrap.ts fetch geoJsonUrl (granice województw)'");
      expect(html).not.toContain('fetchWojewodztwaGeoJson');
      expect(html).toMatch(/\.then\(function\(res\) \{\s*if \(!res\.ok\) throw new Error\('HTTP ' \+ res\.status\);\s*return res\.json\(\);/);
      expect(html).toContain('Nie załadowano granic województw.');
    });

    it('test_map_guards_when_user_is_blocked_should_show_dismissible_error_card', () => {
      const html = protocolHtml();
      expect(html).not.toContain("alert('Poczekaj");
      expect(html).not.toContain("alert('Brak");
      expect(html).not.toContain("alert('Wybierz");
      expect(html).not.toContain("alert('Błąd");
      expect(html).not.toContain("alert('Nieprawidłowa");
      expect(html).not.toContain("alert('Tryb");
      expect(html).not.toContain("alert('Zaznacz");
      expect(html).toContain("'MAP-E-TRANSPORT-WAIT'");
      expect(html).toContain("'MAP-E-DOC-FORM'");
      expect(html).toContain("'MAP-E-DOC-DATE'");
      expect(html).toContain("'MAP-E-DOC-WAIT'");
      expect(html).toContain("'MAP-E-BULK-OFFLINE'");
      expect(html).toContain("'MAP-E-BULK-EMPTY'");
      expect(html).toContain("'MAP-E-DOC-POINT'");
      expect(html).toContain("'MAP-E-BULK-SELECT'");
      expect(html).toContain("'MAP-E-RATES-OFFLINE'");
      expect(html).toContain("'MAP-E-RATES-NO-ADDRESS'");
      expect(html).toContain("'MAP-E-BULK-RATES-FORM'");
      expect(html).toContain("'MAP-E-BOLECIN'");
    });

    it('test_showAwizacjaNotice_when_awizacja_saved_should_hide_success_notice', () => {
      const { api, notice, text, close, timers, classes, cards } = loadAwizacjaNotice();
      api.showAwizacjaNotice_('Wygenerowano 1 protokołów.', '', { add: true });
      expect(cards).toHaveLength(0);
      expect(notice.hidden).toBe(false);
      expect(classes.has('is-persist')).toBe(false);
      expect(classes.has('is-ok')).toBe(true);
      expect(close.hidden).toBe(true);
      expect(timers).toHaveLength(1);
      expect(text.textContent).toContain('Awizacja dopisana do arkusza Bolęcin.');
      timers[0]();
      expect(notice.hidden).toBe(true);
    });

    it('test_assignBulkBolecinAwizacja_when_many_protocols_should_sum_bags_into_one_row', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const start = html.indexOf('function joinAwizacjaLabels_(');
      const end = html.indexOf('function fillBolecinAwizacjaSummary_(');
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const sandbox: Record<string, unknown> = {
        adresy: [
          { adres: 'ul. B 2', podmiotHandlowy: 'Firma B' },
          { adres: 'ul. A 1', podmiotHandlowy: 'Firma A' },
          { adres: 'ul. B 2', podmiotHandlowy: 'Firma B' },
        ],
        window: {
          __docBulkPointJobs: [
            { pointIdx: 0, filteredSeals: [{}, {}] },
            { pointIdx: 1, filteredSeals: [{}, {}, {}] },
            { pointIdx: 2, filteredSeals: [{}] },
          ],
          __bolecinAwizacjaChoice: {
            add: true,
            nr: 'WX9',
            okno: '8-12',
            rodzaj: 'bus',
            worki: '9',
          },
        },
        aggregateRodzajZbiorkiFromSealRows(rows: unknown[]) {
          return rows.length > 2 ? 'mechaniczna' : 'ręczna';
        },
        miejsceIsBolecin_() {
          return true;
        },
      };
      runInNewContext(
        `${html.slice(start, end)}
__api = {
  assignBulkBolecinAwizacja_: assignBulkBolecinAwizacja_,
  collectBulkAwizacjaParts_: collectBulkAwizacjaParts_
};`,
        sandbox,
      );
      const api = sandbox.__api as {
        assignBulkBolecinAwizacja_: (payload: Record<string, unknown>, mdOpt: { dane: string }) => void;
        collectBulkAwizacjaParts_: () => { rodzaj: string; worki: string };
      };
      expect(api.collectBulkAwizacjaParts_()).toEqual({
        rodzaj: 'ręczna; mechaniczna',
        worki: '6',
      });
      const payload: Record<string, unknown> = { iloscWorkow: 2, adresSklepu: 'ul. B 2' };
      api.assignBulkBolecinAwizacja_(payload, { dane: 'Biosystem Bolęcin' });
      expect(payload.awizujBolecin).toBe(true);
      expect(payload.iloscWorkow).toBe(2);
      expect(payload.bolecinAdres).toBe('');
      expect(payload.bolecinNazwa).toBe('');
      expect(payload.bolecinWorki).toBe('9');
      expect(payload.awizacja).toBe('WX9');
      (sandbox.window as { __bolecinAwizacjaChoice: { worki: string } }).__bolecinAwizacjaChoice.worki = '';
      const fallback: Record<string, unknown> = {};
      api.assignBulkBolecinAwizacja_(fallback, { dane: 'Bolęcin' });
      expect(fallback.bolecinWorki).toBe('6');
    });

    function bolecinInputTag(html: string, id: string): string {
      const match = html.match(new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`));
      expect(match, id).toBeTruthy();
      return match?.[0] ?? '';
    }

    it('test_buildMapHtml_when_bolecin_modal_rendered_should_include_empty_address_and_name_inputs', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const blockAt = html.indexOf('Z protokołu do arkusza Bolęcin');
      expect(blockAt).toBeGreaterThan(-1);
      for (const id of ['bolecin-aw-adres', 'bolecin-aw-nazwa']) {
        const tag = bolecinInputTag(html, id);
        expect(tag).toContain('maxlength="500"');
        expect(tag).not.toMatch(/\bvalue=/);
        expect(tag).not.toContain('Miłosław');
        expect(tag).not.toContain('Surowieckiego');
        expect(html.indexOf(`id="${id}"`)).toBeLessThan(blockAt);
      }
      expect(html).toMatch(/<label\b[^>]*\bfor="bolecin-aw-adres"[^>]*>\s*Adres odbioru\s*<\/label>/);
      expect(html).toMatch(/<label\b[^>]*\bfor="bolecin-aw-nazwa"[^>]*>\s*Nazwa kontrahenta\s*<\/label>/);
    });

    type BolecinEl = {
      value: string;
      textContent: string;
      children: BolecinEl[];
      innerHTML: string;
      appendChild: (child: BolecinEl) => BolecinEl;
    };

    function bolecinEl(value = ''): BolecinEl {
      const el: BolecinEl = {
        value,
        textContent: '',
        children: [],
        get innerHTML() {
          return '';
        },
        set innerHTML(next: string) {
          if (next === '') el.children = [];
        },
        appendChild(child: BolecinEl) {
          el.children.push(child);
          return child;
        },
      };
      return el;
    }

    function bolecinFlatText(node: BolecinEl): string {
      return node.textContent + node.children.map((child) => bolecinFlatText(child)).join('');
    }

    function loadBolecinAwizacja() {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const start = html.indexOf('function joinAwizacjaLabels_(');
      const end = html.indexOf('function formForGenerate_(');
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const els: Record<string, BolecinEl> = {
        'bolecin-aw-summary': bolecinEl(),
        'bolecin-aw-worki': bolecinEl(),
        'bolecin-aw-hint': bolecinEl(),
        'bolecin-aw-worki-hint': bolecinEl(),
        'bolecin-aw-adres': bolecinEl(),
        'bolecin-aw-nazwa': bolecinEl(),
        'bolecin-aw-adres-label': bolecinEl(),
        'bolecin-aw-nazwa-label': bolecinEl(),
        'bolecin-aw-nr': bolecinEl(),
        'bolecin-aw-okno': bolecinEl(),
        'bolecin-aw-transport': bolecinEl(),
      };
      const sandbox: Record<string, unknown> = {
        adresy: [] as Array<{ adres?: string; podmiotHandlowy?: string }>,
        document: {
          getElementById(id: string) {
            return els[id] ?? null;
          },
          createElement() {
            return bolecinEl();
          },
          createTextNode(text: string) {
            const node = bolecinEl();
            node.textContent = String(text);
            return node;
          },
        },
        window: {
          __docBulkPointJobs: [] as Array<{ pointIdx: number; filteredSeals: unknown[] }>,
          __bolecinAwizacjaChoice: null as Record<string, unknown> | null,
          __docModalMode: '',
          __currentDocPointIdx: 0,
          __docFilteredSeals: [] as unknown[],
        },
        aggregateRodzajZbiorkiFromSealRows(rows: unknown[]) {
          return rows.length > 2 ? 'mechaniczna' : 'ręczna';
        },
        miejsceIsBolecin_() {
          return true;
        },
      };
      runInNewContext(
        `${html.slice(start, end)}
__api = {
  assignBolecinAwizacja_: assignBolecinAwizacja_,
  assignBulkBolecinAwizacja_: assignBulkBolecinAwizacja_,
  collectBulkAwizacjaParts_: collectBulkAwizacjaParts_,
  readBolecinAwizacjaInputs_: readBolecinAwizacjaInputs_,
  fillBolecinAwizacjaSummary_: fillBolecinAwizacjaSummary_
};`,
        sandbox,
      );
      const api = sandbox.__api as {
        assignBolecinAwizacja_: (payload: Record<string, unknown>, mdOpt: { dane: string }) => void;
        assignBulkBolecinAwizacja_: (payload: Record<string, unknown>, mdOpt: { dane: string }) => void;
        collectBulkAwizacjaParts_: () => { rodzaj: string; worki: string };
        readBolecinAwizacjaInputs_: () => {
          add: boolean;
          nr: string;
          okno: string;
          rodzaj: string;
          worki: string;
          adres: string;
          nazwa: string;
        };
        fillBolecinAwizacjaSummary_: (form: {
          dz: string;
          prOpt: { label: string };
          mdOpt: { label: string };
        }) => void;
      };
      return { api, sandbox, els };
    }

    it('test_readBolecinAwizacjaInputs_when_fields_empty_should_return_blank_address_and_name', () => {
      const { api } = loadBolecinAwizacja();
      expect(api.readBolecinAwizacjaInputs_()).toEqual({
        add: true,
        nr: '',
        okno: '',
        rodzaj: '',
        worki: '',
        adres: '',
        nazwa: '',
      });
    });

    it('test_assignBolecinAwizacja_when_fields_empty_should_send_blank_bolecin_address_and_keep_shop_fields', () => {
      const { api, sandbox } = loadBolecinAwizacja();
      const choice = api.readBolecinAwizacjaInputs_();
      (sandbox.window as { __bolecinAwizacjaChoice: typeof choice }).__bolecinAwizacjaChoice = choice;
      const payload: Record<string, unknown> = {
        adresSklepu: 'ul. Sklep 1',
        podmiotHandlowy: 'Sklep SA',
        iloscWorkow: 4,
      };
      api.assignBolecinAwizacja_(payload, { dane: 'Bolęcin' });
      expect(payload.bolecinAdres).toBe('');
      expect(payload.bolecinNazwa).toBe('');
      expect(payload.adresSklepu).toBe('ul. Sklep 1');
      expect(payload.podmiotHandlowy).toBe('Sklep SA');
      expect(payload.awizujBolecin).toBe(true);
    });

    it('test_assignBolecinAwizacja_when_fields_typed_should_send_typed_address_and_name', () => {
      const { api, sandbox, els } = loadBolecinAwizacja();
      els['bolecin-aw-adres'].value = 'Magazyn 9';
      els['bolecin-aw-nazwa'].value = 'Firma Z';
      els['bolecin-aw-nr'].value = 'WX1';
      const choice = api.readBolecinAwizacjaInputs_();
      (sandbox.window as { __bolecinAwizacjaChoice: typeof choice }).__bolecinAwizacjaChoice = choice;
      const payload: Record<string, unknown> = {
        adresSklepu: 'ul. Sklep 1',
        podmiotHandlowy: 'Sklep SA',
      };
      api.assignBolecinAwizacja_(payload, { dane: 'Biosystem Bolęcin' });
      expect(payload.bolecinAdres).toBe('Magazyn 9');
      expect(payload.bolecinNazwa).toBe('Firma Z');
      expect(payload.adresSklepu).toBe('ul. Sklep 1');
      expect(payload.podmiotHandlowy).toBe('Sklep SA');
      expect(payload.awizacja).toBe('WX1');
    });

    it('test_assignBulkBolecinAwizacja_when_manual_fields_empty_should_not_copy_joined_point_labels', () => {
      const { api, sandbox } = loadBolecinAwizacja();
      sandbox.adresy = [
        { adres: 'ul. B 2', podmiotHandlowy: 'Firma B' },
        { adres: 'ul. A 1', podmiotHandlowy: 'Firma A' },
      ];
      const win = sandbox.window as {
        __docBulkPointJobs: Array<{ pointIdx: number; filteredSeals: unknown[] }>;
        __bolecinAwizacjaChoice: Record<string, unknown> | null;
      };
      win.__docBulkPointJobs = [
        { pointIdx: 0, filteredSeals: [{}, {}] },
        { pointIdx: 1, filteredSeals: [{}, {}, {}] },
        { pointIdx: 0, filteredSeals: [{}] },
      ];
      win.__bolecinAwizacjaChoice = api.readBolecinAwizacjaInputs_();
      const payload: Record<string, unknown> = { adresSklepu: 'ul. B 2', podmiotHandlowy: 'Firma B' };
      api.assignBulkBolecinAwizacja_(payload, { dane: 'Bolęcin' });
      expect(payload.bolecinAdres).toBe('');
      expect(payload.bolecinNazwa).toBe('');
      expect(payload.bolecinRodzajZbiorki).toBe('ręczna; mechaniczna');
      expect(payload.bolecinWorki).toBe('6');
      expect(payload.adresSklepu).toBe('ul. B 2');
      expect(payload.podmiotHandlowy).toBe('Firma B');
    });

    it('test_fillBolecinAwizacjaSummary_when_opened_should_leave_address_inputs_empty', () => {
      const { api, sandbox, els } = loadBolecinAwizacja();
      const form = {
        dz: '10.10.2026',
        prOpt: { label: 'Janex' },
        mdOpt: { label: 'Bolęcin' },
      };
      const win = sandbox.window as {
        __docModalMode: string;
        __currentDocPointIdx: number;
        __docFilteredSeals: unknown[];
        __docBulkPointJobs: Array<{ pointIdx: number; filteredSeals: unknown[] }>;
      };
      sandbox.adresy = [
        { adres: 'ul. Sklep 1', podmiotHandlowy: 'Sklep SA' },
        { adres: 'ul. A 1', podmiotHandlowy: 'Firma A' },
      ];
      win.__docModalMode = 'single';
      win.__currentDocPointIdx = 0;
      win.__docFilteredSeals = [{}, {}];
      els['bolecin-aw-adres'].value = 'zostawione z punktu';
      els['bolecin-aw-nazwa'].value = 'zostawiona nazwa';
      els['bolecin-aw-adres-label'].textContent = 'STARY';
      els['bolecin-aw-nazwa-label'].textContent = 'STARY';
      api.fillBolecinAwizacjaSummary_(form);
      expect(els['bolecin-aw-adres'].value).toBe('');
      expect(els['bolecin-aw-nazwa'].value).toBe('');
      expect(els['bolecin-aw-adres-label'].textContent).toBe('Adres odbioru');
      expect(els['bolecin-aw-nazwa-label'].textContent).toBe('Nazwa kontrahenta');
      expect(els['bolecin-aw-summary'].children.map((line) => bolecinFlatText(line))).toEqual([
        'Rodzaj zbiórki: ręczna',
        'Data odbioru: 10.10.2026',
        'Kto odbiera: Janex',
        'Miejsce zrzutu: Bolęcin',
      ]);

      win.__docModalMode = 'bulk';
      win.__docBulkPointJobs = [
        { pointIdx: 0, filteredSeals: [{}] },
        { pointIdx: 1, filteredSeals: [{}, {}, {}] },
      ];
      els['bolecin-aw-adres'].value = 'ul. Sklep 1; ul. A 1';
      els['bolecin-aw-nazwa'].value = 'Sklep SA; Firma A';
      api.fillBolecinAwizacjaSummary_(form);
      expect(els['bolecin-aw-adres'].value).toBe('');
      expect(els['bolecin-aw-nazwa'].value).toBe('');
      expect(els['bolecin-aw-adres-label'].textContent).toBe('Adresy odbioru');
      expect(els['bolecin-aw-nazwa-label'].textContent).toBe('Nazwy kontrahentów');
      expect(els['bolecin-aw-summary'].children.map((line) => bolecinFlatText(line))).toEqual([
        'Rodzaj zbiórki: ręczna; mechaniczna',
        'Protokoły: 2',
        'Data odbioru: 10.10.2026',
        'Kto odbiera: Janex',
        'Miejsce zrzutu: Bolęcin',
      ]);
    });

    it('test_buildMapHtml_when_route_name_fetch_fails_should_still_clear_loading_indicator', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const refresh = html.slice(
        html.indexOf('function refreshRouteNameField('),
        html.indexOf('function onRouteCheckboxChange('),
      );
      const loadingOn = refresh.indexOf('setRouteNameFieldLoading(true)');
      const catchFail = refresh.indexOf(".catch(function (err) {");
      const loadingOff = refresh.indexOf('setRouteNameFieldLoading(false)');
      expect(loadingOn).toBeGreaterThan(-1);
      expect(catchFail).toBeGreaterThan(loadingOn);
      expect(loadingOff).toBeGreaterThan(catchFail);
      expect(refresh).toContain("code: 'MAP-E-ROUTE-NAME'");
      expect(refresh).toContain('names.failed');
      expect(refresh).not.toContain('return [];');
      // try/catch wokół namesBlocking/propose — wyjątek nie proponuje numeru z pustej listy.
      expect(refresh).toContain('catch (eOcc)');
      expect(refresh).toContain('catch (eProp)');
    });

    it('test_buildMapHtml_when_route_name_loading_should_use_own_depth_not_shared_map_loader', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [],
      }, 'https://script.google.com/macros/s/test/exec');
      const sync = html.slice(
        html.indexOf('function syncMapLoaderUi('),
        html.indexOf('function setTransportDatesLoading('),
      );
      expect(sync).toContain('mapLoaderDepth > 0 || routeNameFieldLoadDepth > 0');
      expect(sync).toContain('Ładowanie nazwy trasy…');
      const refresh = html.slice(
        html.indexOf('function refreshRouteNameField('),
        html.indexOf('function onRouteCheckboxChange('),
      );
      expect(refresh).not.toContain('setTransportDatesLoading');
      expect(refresh).toContain('setRouteNameFieldLoading(true)');
    });

    it('test_buildMapHtml_when_word_embed_missing_should_omit_proposeRouteName', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      expect(html).not.toContain('function proposeRouteName');
      expect(html).not.toContain('function routeBodyFields');
      expect(html).not.toContain('id="doc-chk-odbior-z-trasy"');
      expect(html).not.toContain("var lastRouteName = ''");
    });

    it('test_buildMapHtml_when_word_embed_given_should_add_route_fields_without_touching_word', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'gpw', dane: 'GPW dane do Worda' }],
      }, 'https://script.google.com/macros/s/test/exec');
      expect(html).toContain(routeProtocolBrowserScript().trim());
      expect(html).toContain('id="doc-chk-odbior-z-trasy"');
      expect(html).toContain('Odbiór z trasy');
      expect(html).toContain('id="doc-route-fields" hidden');
      expect(html).toContain('id="doc-inp-trasa"');
      expect(html).toContain('id="doc-btn-nowa-trasa"');
      expect(html).toContain('id="doc-route-continue-hint"');
      expect(html).toContain('id="doc-inp-stawka-trasy"');
      expect(html).toContain('map-bulk-rates');
      expect(html).toContain('Ustaw stawki');
      expect(html).toContain('id="bulk-rates-modal"');
      expect(html).toContain('id="bulk-rates-podwykonawca"');
      expect(html).toContain('id="bulk-rates-podjazd"');
      expect(html).toContain('id="bulk-rates-worek"');
      expect(html).toContain('id="bulk-rates-trasa"');
      expect(html).toContain('id="bulk-rates-kwota-trasy"');
      expect(html).toContain('id="bulk-rates-trasa-wrap"');
      expect(html).toContain('id="bulk-rates-od-kiedy"');
      expect(html).toContain('name="bulk-rates-target"');
      expect(html).toContain('value="harmonogram"');
      expect(html).toContain('isValidBulkRateAmount');
      expect(html).toContain('validateBulkRatesFields');
      expect(html).toContain('setBulkRateFieldInvalid');
      expect(html).toContain('input.is-invalid');
      expect(html).toContain("bulkField.addEventListener('input', validateBulkRatesFields)");
      expect(html).toContain('payload.nazwaTrasy');
      expect(html).toContain('payload.kwotaTrasy');
      expect(html).toContain('if (!validateBulkRatesFields()) {');
      expect(html).toContain("'MAP-E-BULK-RATES-FORM'");
      expect(html).toContain('id="bulk-rates-dni"');
      expect(html).toContain('id="bulk-rates-dni-toggle"');
      expect(html).toContain('data-day-multi="bulk-rates-dni"');
      expect(html).toContain('function setDayMultiValue');
      expect(html).toContain("initDayMultiPickers(['bulk-rates-dni'])");
      expect(html).toContain("mode: target === 'harmonogram' ? 'saveRateHarmonogram' : 'saveRate'");
      expect(html).toContain('dniOdbiorow');
      expect(html).toContain("var lastRouteName = ''");
      expect(html).toContain("var routeNameMode = 'continue'");
      expect(html).toContain("var routeRateBaseline = ''");
      expect(html).toContain('function routeRateConflictsWithExisting');
      const rateGuardHits = html.split('resolveRouteFieldsBeforeSave(form.routeFields)').length - 1;
      expect(rateGuardHits).toBe(2);
      expect(html).toContain("var lastRouteRate = ''");
      expect(html).not.toContain("localStorage.setItem('lastRouteName'");
      expect(html).not.toContain('localStorage.getItem(\'lastRouteName\'');

      const checkbox = html.slice(
        html.indexOf('function onRouteCheckboxChange('),
        html.indexOf('function onRouteNameInput('),
      );
      expect(checkbox).not.toContain('appendTransportRow');
      expect(checkbox).not.toContain('localStorage');

      const contractor = html.slice(
        html.indexOf('function contractorShortNameForRoute('),
        html.indexOf('function pickupDateForRoute('),
      );
      expect(contractor).toContain('opt.label');
      expect(contractor).toContain('findPodwykoIdxByLabel');
      expect(contractor).not.toContain('.dane');

      const refresh = html.slice(
        html.indexOf('function refreshRouteNameField('),
        html.indexOf('function onRouteCheckboxChange('),
      );
      expect(refresh.indexOf('lastRouteName')).toBeGreaterThan(-1);
      expect(refresh.indexOf('lastRouteName')).toBeLessThan(refresh.indexOf('proposeRouteName'));
      expect(refresh).toContain('sessionContinuesSameContractor');
      expect(refresh).toContain('namesBlockingNewRoute');
      expect(refresh).toContain('routeNameMissingDepsHint');
      expect(html).toContain('Najpierw wybierz kto odbiera');
      expect(html).toContain('Uzupełnij datę załadunku');
      expect(refresh).toContain("fetchTransportGetRetry_({ action: 'routeNameProposal' })");
      expect(refresh).toContain('setRouteNameFieldLoading(true)');
      expect(refresh).toContain('routeNameProposeTicket');
      expect(refresh).toContain('setRouteNameFieldLoading(false)');
      expect(refresh).not.toContain('setTransportDatesLoading');
      expect(html).toContain('function syncMapLoaderUi');
      expect(html).toContain('routeNameFieldLoadDepth');
      expect(html).toContain('Ładowanie nazwy trasy…');
      expect(html).toContain("action: 'routeRateByName'");
      expect(html).toContain('routeNameProposeTicket');
      expect(html).toContain('function sessionContinuesSameContractor');
      expect(html).toContain('function routeNameBelongsToContractor');
      const sessionContinue = html.slice(
        html.indexOf('function sessionContinuesSameContractor('),
        html.indexOf('function refreshRouteNameField('),
      );
      expect(sessionContinue).toContain('routeNameBelongsToContractor');
      const routeNameLoading = html.slice(
        html.indexOf('function setRouteNameFieldLoading('),
        html.indexOf('function refreshRouteNameField('),
      );
      expect(routeNameLoading).toContain('syncMapLoaderUi');
      const applyShown = html.slice(
        html.indexOf('function applyShownRouteName('),
        html.indexOf('function updateRouteSessionUi('),
      );
      expect(applyShown).toContain("!next.trim() && String(nameEl.value || '').trim()");
      const lookupNow = html.slice(
        html.indexOf('function lookupRouteRateNow('),
        html.indexOf('function applyShownRouteName('),
      );
      expect(lookupNow).toContain('routeRateToKeep');
      expect(lookupNow).not.toContain("rateEl.value = ''");

      const payloadHits = html.split('assignRouteBody(transportPayload, form.routeFields)').length - 1;
      expect(payloadHits).toBe(2);
      expect(html).toContain('rememberRouteAfterSuccessfulSave(form.routeFields)');
      const bulk = html.slice(html.indexOf('function runBulkDocGenerate('), html.indexOf('function runDocGenerate('));
      expect(bulk).toContain("numer: ''");
      expect(bulk).toContain('assignRouteBody(transportPayload, form.routeFields)');
      expect(bulk).toContain('appendTransportRow(transportPayload)');

      const renderStart = html.indexOf('doc.render({');
      const renderBlock = html.slice(renderStart, html.indexOf('});', renderStart));
      expect(renderBlock).not.toContain('trasa');
      expect(renderBlock).not.toContain('stawka');

      const docxPath = join(dirname(fileURLToPath(import.meta.url)), '../docs/pusty.docx');
      const hash = createHash('sha256').update(readFileSync(docxPath)).digest('hex');
      expect(hash).toBe('e0189d70ce3c1c90f52f74c487549872b094a23bab7a6ce02f491dde5be8e16d');
    });

    it('test_buildTransportShopKey_when_podmiot_and_adres_given_should_normalize_like_transport_sheet', () => {
      expect(buildTransportShopKey('Firma SA', '00-001 Warszawa ul. Testowa 1')).toBe(
        'firma sa\u000000-001 warszawa testowa 1',
      );
      expect(buildTransportShopKey('Żabka', 'Kraków')).toBe('zabka\u0000krakow');
      expect(buildTransportShopKey('PH', '51-602 Wrocław al. Kochanowskiego 33')).toBe(
        buildTransportShopKey('PH', '51-602 Wrocław Kochanowskiego 33'),
      );
    });

    it('test_resolveTransportCutoffMsForPoint_when_podmiot_mismatch_should_return_null', () => {
      const adres = '62-320 Miłosław ul. Leśna 1';
      const byKey = {
        [buildTransportShopKey('Inny Podmiot', adres)]: Date.UTC(2026, 5, 10),
      };
      expect(
        resolveTransportCutoffMsForPoint({ podmiotHandlowy: 'PH SA', adres }, byKey),
      ).toBeNull();
    });

    it('test_resolveTransportCutoffMsForPoint_when_multiple_podmioty_should_use_latest_transport', () => {
      const adres = '00-001 Warszawa ul. Testowa 1';
      const byKey = {
        [buildTransportShopKey('Firma A', adres)]: Date.UTC(2026, 5, 1),
        [buildTransportShopKey('Firma B', adres)]: Date.UTC(2026, 5, 10),
      };
      expect(
        resolveTransportCutoffMsForPoint(
          { podmiotHandlowy: 'Firma A', podmiotyHandlowe: ['Firma B'], adres },
          byKey,
        ),
      ).toBe(Date.UTC(2026, 5, 10));
    });

    it('test_resolveTransportLastForPoint_when_multiple_podmioty_should_return_latest_with_kto_odbiera', () => {
      const adres = '00-001 Warszawa ul. Testowa 1';
      const keyA = buildTransportShopKey('Firma A', adres);
      const keyB = buildTransportShopKey('Firma B', adres);
      const byKey = { [keyA]: Date.UTC(2026, 5, 1), [keyB]: Date.UTC(2026, 5, 10) };
      const ktoByKey = { [keyA]: 'Kierowca A', [keyB]: 'Kierowca B' };
      expect(
        resolveTransportLastForPoint(
          { podmiotHandlowy: 'Firma A', podmiotyHandlowe: ['Firma B'], adres },
          byKey,
          ktoByKey,
        ),
      ).toEqual({ ms: Date.UTC(2026, 5, 10), ktoOdbiera: 'Kierowca B' });
    });

    it('test_resolveTransportLastForPoint_when_kto_map_missing_should_return_empty_kto', () => {
      const adres = '00-001 Warszawa ul. Testowa 1';
      const byKey = { [buildTransportShopKey('Firma A', adres)]: Date.UTC(2026, 5, 1) };
      expect(resolveTransportLastForPoint({ podmiotHandlowy: 'Firma A', adres }, byKey)).toEqual({
        ms: Date.UTC(2026, 5, 1),
        ktoOdbiera: '',
      });
    });

    it('test_filterSealRows_when_last_transport_june10_should_keep_june10_and_later_dmy', () => {
      const cutoff = Date.UTC(2026, 5, 10);
      const rows = [
        { numerPlomby: 'old1', dataZamknieciaWorka: '01.06.2026', zbiorka: '' },
        { numerPlomby: 'old2', dataZamknieciaWorka: '05.06.2026', zbiorka: '' },
        { numerPlomby: 'same', dataZamknieciaWorka: '10.06.2026', zbiorka: '' },
        { numerPlomby: 'new', dataZamknieciaWorka: '15.06.2026', zbiorka: '' },
      ];
      const filtered = filterSealRowsByMinClosureDate(rows, cutoff);
      expect(filtered.map((r) => r.numerPlomby)).toEqual(['same', 'new']);
    });

    it('test_buildMapHtml_when_transport_url_given_should_embed_bulk_dates_loader', () => {
      const html = buildMapHtml(
        sampleGeocoded(),
        [],
        'https://example.com/woj.json',
        [],
        [],
        { templateBase64: 'UEsDBA==', podwykoOptions: [] },
        'https://script.google.com/macros/s/test/exec',
      );
      expect(html).toContain('loadBulkTransportDates');
      expect(html).toContain('bulkLastTransportDates');
      expect(html).toContain('map-transport-loader');
      expect(html).toContain('map-transport-loader-logo');
      expect(html).toContain('src="./favicon.svg"');
      expect(html).toContain('map-logo-pulse');
      expect(html).toContain('Pobieranie danych transportu');
      expect(html).toContain('Ładowanie danych dokumentu');
      expect(html).toContain('Ładowanie nazwy trasy');
      expect(html).toContain('setRouteNameFieldLoading');
      expect(html).toContain('Generowanie dokumentu');
      expect(html).toContain('setTransportDatesLoading');
      expect(html).toContain('refreshAllMarkerDisplaysAfterTransport');
      expect(html).toContain('applyMarkerTransportIcon');
      expect(html).toContain('applyMarkerTransportDisplay');
      expect(html).toContain('return refreshAllMarkerDisplaysAfterTransport()');
      expect(html).toContain('applyMarkerTransportIcon(markerEntries[i])');
      expect(html).toContain(".bindPopup('')");
      expect(html).toContain('!map.hasLayer(markersCluster)');
      expect(html).toContain('markersCluster.refreshClusters()');
      expect(html).toContain('Worki do odebrania');
      expect(html).toContain('Ostatni transport');
      expect(html).toContain('Ostatni odbiór');
      expect(html).toContain('lastKtoOdbiera');
      expect(html).toContain('__transportKtoOdbieraByKey');
      expect(html).toContain('getPointTransportLastInfo');
      expect(html).toContain('Wszystkie worki');
      expect(html).not.toContain('Nie odebrane');
      expect(html).toContain('btn-gen-doc:disabled');
      expect(html).toContain('data-bulk-locked');
      expect(html).toContain("#doc-btn-ok:disabled");
      expect(html).toContain("#bolecin-aw-add:disabled");
      expect(html).toContain('wirePopupControls');
    });

    it('test_buildMapHtml_when_transport_url_given_should_embed_api_and_enable_flag', () => {
      const html = buildMapHtml(
        sampleGeocoded(),
        [],
        'https://example.com/woj.json',
        [],
        [],
        { templateBase64: 'UEsDBA==', podwykoOptions: [] },
        'https://script.google.com/macros/s/test/exec',
      );
      expect(html).toContain('const transportApiEnabled = true');
      expect(html).toContain('https://script.google.com/macros/s/test/exec');
      expect(html).toContain('TRANSPORT_WEBAPP_URL');
    });

    it('test_buildMapHtml_when_no_transport_url_should_not_embed_transport_loader', () => {
      const html = buildMapHtml(
        sampleGeocoded(),
        [],
        'https://example.com/woj.json',
        [],
        [],
        { templateBase64: 'UEsDBA==', podwykoOptions: [] },
      );
      expect(html).not.toContain('id="map-transport-loader"');
      expect(html).toContain('const transportApiEnabled = false');
    });

    it('test_buildMapHtml_when_geocoded_has_rows_should_embed_sealRows_and_podmiot', () => {
      const geocoded: GeocodedAddress[] = [
        {
          address: '62-320 Miłosław Leśna 1',
          count: 2,
          lat: 52.2,
          lng: 17.4,
          wojewodztwo: 'Wielkopolskie',
          rows: [
            makeSheetRow({
              podmiotHandlowy: 'PH Sp.',
              sklep: 'Sklep A',
              numerPlomby: '7001',
              dataZamknieciaWorka: '2026-06-10',
            }),
          ],
        },
      ];
      const html = buildMapHtml(geocoded, [], 'https://example.com/woj.json');
      expect(html).toContain('"podmiotHandlowy":"PH Sp."');
      expect(html).toContain('"sklep":"Sklep A"');
      expect(html).toContain('"sealRows"');
      expect(html).toContain('"numerPlomby":"7001"');
    });
  });

  describe('route orchestration VM', () => {
    type FakeEl = {
      value: string;
      checked: boolean;
      hidden: boolean;
      placeholder: string;
      textContent: string;
      attrs: Record<string, string>;
      setAttribute: (name: string, value: string) => void;
      removeAttribute: (name: string) => void;
      getAttribute: (name: string) => string | null;
    };

    type OrchestrationApi = {
      syncMapLoaderUi: (messageForTransport: string | null) => void;
      setTransportDatesLoading: (loading: boolean, message?: string) => void;
      setRouteNameFieldLoading: (on: boolean) => void;
      applyShownRouteName: (shown: string) => void;
      resetRouteFormForOpen: () => void;
      refreshRouteNameField: () => void;
      getState: () => {
        mapLoaderDepth: number;
        routeNameFieldLoadDepth: number;
        mapLoaderLastMessage: string;
        routeNameProposeTicket: number;
        routeNameTouched: boolean;
      };
      setRouteNameTouched: (value: boolean) => void;
      setRouteNameMode: (mode: string) => void;
      setLastRouteName: (name: string) => void;
      setContractor: (name: string) => void;
      lookupRouteRateCalls: string[];
      pendingFetches: Array<(resp: { ok?: boolean; names?: string[] }) => void>;
    };

    function sliceHtml(html: string, start: string, end: string): string {
      const a = html.indexOf(start);
      const b = html.indexOf(end);
      if (a < 0 || b < 0 || b <= a) {
        throw new Error(`Nie znaleziono wycinka: ${start} … ${end}`);
      }
      return html.slice(a, b);
    }

    function fakeEl(init: Partial<FakeEl> = {}): FakeEl {
      const attrs: Record<string, string> = { ...(init.attrs ?? {}) };
      const el: FakeEl = {
        value: init.value ?? '',
        checked: init.checked ?? false,
        hidden: init.hidden ?? false,
        placeholder: init.placeholder ?? '',
        textContent: init.textContent ?? '',
        attrs,
        setAttribute(name: string, value: string) {
          attrs[name] = value;
          if (name === 'hidden') el.hidden = true;
          if (name === 'aria-busy') attrs['aria-busy'] = value;
        },
        removeAttribute(name: string) {
          delete attrs[name];
          if (name === 'hidden') el.hidden = false;
        },
        getAttribute(name: string) {
          return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
        },
      };
      return el;
    }

    type DocActionButton = {
      disabled: boolean;
      getAttribute: (name: string) => string | null;
    };

    function loadOrchestration(): {
      api: OrchestrationApi;
      els: Record<string, FakeEl>;
      docOk: { disabled: boolean };
      awAdd: { disabled: boolean };
      genFree: DocActionButton;
      genLocked: DocActionButton;
    } {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW dane' }],
      }, 'https://script.google.com/macros/s/test/exec');

      const els: Record<string, FakeEl> = {
        'map-transport-loader': fakeEl({ hidden: true, attrs: { 'aria-busy': 'false' } }),
        'map-transport-loader-label': fakeEl({ textContent: 'Pobieranie danych transportu…' }),
        'doc-chk-odbior-z-trasy': fakeEl({ checked: true }),
        'doc-route-fields': fakeEl({ hidden: true, attrs: { hidden: '' } }),
        'doc-inp-trasa': fakeEl({ value: '', placeholder: '' }),
        'doc-inp-stawka-trasy': fakeEl({ value: '' }),
        'doc-btn-nowa-trasa': fakeEl({ hidden: true }),
        'doc-route-continue-hint': fakeEl({ hidden: true, textContent: '' }),
      };

      const pendingFetches: Array<(resp: { ok?: boolean; names?: string[] }) => void> = [];
      const lookupRouteRateCalls: string[] = [];
      const docOk = { disabled: false };
      const awAdd = { disabled: false };
      const genFree: DocActionButton = { disabled: false, getAttribute: () => null };
      const genLocked: DocActionButton = {
        disabled: true,
        getAttribute: (name: string) => (name === 'data-bulk-locked' ? '1' : null),
      };

      const sandbox: Record<string, unknown> = {
        Promise,
        document: {
          getElementById(id: string) {
            if (id === 'doc-btn-ok') return docOk;
            if (id === 'bolecin-aw-add') return awAdd;
            return els[id] ?? null;
          },
          querySelectorAll(selector: string) {
            return selector === '.btn-gen-doc' ? [genFree, genLocked] : [];
          },
        },
        window: {
          clearTimeout() {},
          setTimeout(fn: () => void) {
            fn();
            return 1;
          },
        },
        fetchTransportGet() {
          return new Promise<{ ok?: boolean; names?: string[] }>((resolve) => {
            pendingFetches.push(resolve);
          });
        },
        __api: null,
      };
      sandbox.fetchTransportGetRetry_ = sandbox.fetchTransportGet;

      const script = `
${routeNameBrowserScript()}
${routeProtocolBrowserScript()}
var mapLoaderDepth = 0;
var routeNameFieldLoadDepth = 0;
var mapLoaderLastMessage = 'Pobieranie danych transportu…';
var lastRouteName = '';
var lastRouteRate = '';
var routeNameMode = 'continue';
var routeRateBaseline = '';
var routeRateBaselineName = '';
var routeNameTouched = false;
var routeRateTouched = false;
var routeRateRequest = 0;
var routeRateTimer = 0;
var routeNameProposeTicket = 0;
var transportApiEnabled = true;
var lookupRouteRateCalls = [];
var harnessContractor = 'GPW';
function lookupRouteRate(name) {
  lookupRouteRateCalls.push(String(name == null ? '' : name));
}
function updateRouteSessionUi() {}
function contractorShortNameForRoute() { return harnessContractor; }
function pickupDateForRoute() { return '2026-09-23'; }
function isRouteChecked() {
  var el = document.getElementById('doc-chk-odbior-z-trasy');
  return !!(el && el.checked);
}
${sliceHtml(html, 'function syncMapLoaderUi(', 'function setTransportDatesLoading(')}
${sliceHtml(html, 'function setTransportDatesLoading(', 'function loadBulkTransportDates(')}
${sliceHtml(html, 'function setRouteFieldsVisible(', 'function readRouteNameInput(')}
${sliceHtml(html, 'function readRouteNameInput(', 'function readRouteRateInput(')}
${sliceHtml(html, 'function readRouteRateInput(', 'function contractorShortNameForRoute(')}
${sliceHtml(html, 'function routeNameMissingDepsHint(', 'function resetRouteFormForOpen(')}
${sliceHtml(html, 'function resetRouteFormForOpen(', 'function lookupRouteRate(')}
${sliceHtml(html, 'function applyShownRouteName(', 'function updateRouteSessionUi(')}
${sliceHtml(html, 'function setRouteNameFieldLoading(', 'function sessionContinuesSameContractor(')}
${sliceHtml(html, 'function sessionContinuesSameContractor(', 'function refreshRouteNameField(')}
${sliceHtml(html, 'function refreshRouteNameField(', 'function onNowaTrasaClick(')}
__api = {
  syncMapLoaderUi: syncMapLoaderUi,
  setTransportDatesLoading: setTransportDatesLoading,
  setRouteNameFieldLoading: setRouteNameFieldLoading,
  applyShownRouteName: applyShownRouteName,
  resetRouteFormForOpen: resetRouteFormForOpen,
  refreshRouteNameField: refreshRouteNameField,
  getState: function () {
    return {
      mapLoaderDepth: mapLoaderDepth,
      routeNameFieldLoadDepth: routeNameFieldLoadDepth,
      mapLoaderLastMessage: mapLoaderLastMessage,
      routeNameProposeTicket: routeNameProposeTicket,
      routeNameTouched: routeNameTouched
    };
  },
  setRouteNameTouched: function (value) { routeNameTouched = !!value; },
  setRouteNameMode: function (mode) { routeNameMode = String(mode); },
  setLastRouteName: function (name) { lastRouteName = String(name == null ? '' : name); },
  setContractor: function (name) { harnessContractor = String(name == null ? '' : name); },
  lookupRouteRateCalls: lookupRouteRateCalls
};
`;
      runInNewContext(script, sandbox);
      const api = sandbox.__api as Omit<OrchestrationApi, 'pendingFetches'> | null;
      if (!api) {
        throw new Error('Harness nie wystawił API orkiestracji trasy');
      }
      return {
        api: { ...api, pendingFetches, lookupRouteRateCalls: api.lookupRouteRateCalls },
        els,
        docOk,
        awAdd,
        genFree,
        genLocked,
      };
    }

    async function flushFetch(): Promise<void> {
      await new Promise<void>((resolve) => setImmediate(resolve));
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    it('test_syncMapLoaderUi_when_loader_on_should_block_generate_and_download_until_idle', () => {
      const { api, docOk, awAdd, genFree, genLocked } = loadOrchestration();

      api.setTransportDatesLoading(true, 'Pobieranie danych transportu…');
      expect(docOk.disabled).toBe(true);
      expect(awAdd.disabled).toBe(true);
      expect(genFree.disabled).toBe(true);
      expect(genLocked.disabled).toBe(true);

      api.setRouteNameFieldLoading(true);
      api.setTransportDatesLoading(false);
      expect(docOk.disabled).toBe(true);
      expect(awAdd.disabled).toBe(true);
      expect(genFree.disabled).toBe(true);

      api.setRouteNameFieldLoading(false);
      expect(docOk.disabled).toBe(false);
      expect(awAdd.disabled).toBe(false);
      expect(genFree.disabled).toBe(false);
      expect(genLocked.disabled).toBe(true);
    });

    it('test_syncMapLoaderUi_when_route_load_ends_should_restore_transport_message', () => {
      const { api, els } = loadOrchestration();
      const loader = els['map-transport-loader'];
      const label = els['map-transport-loader-label'];

      api.setTransportDatesLoading(true, 'Pobieranie danych transportu…');
      expect(loader.hidden).toBe(false);
      expect(label.textContent).toBe('Pobieranie danych transportu…');

      api.setRouteNameFieldLoading(true);
      expect(api.getState().routeNameFieldLoadDepth).toBe(1);
      expect(label.textContent).toBe('Ładowanie nazwy trasy…');
      expect(loader.hidden).toBe(false);

      api.setRouteNameFieldLoading(false);
      expect(api.getState().routeNameFieldLoadDepth).toBe(0);
      expect(api.getState().mapLoaderDepth).toBe(1);
      expect(label.textContent).toBe('Pobieranie danych transportu…');
      expect(loader.hidden).toBe(false);
    });

    it('test_applyShownRouteName_when_empty_proposal_should_not_overwrite_existing_name', () => {
      const { api, els } = loadOrchestration();
      const nameEl = els['doc-inp-trasa'];
      nameEl.value = 'GPW-23.09.26-01';

      api.applyShownRouteName('');
      expect(nameEl.value).toBe('GPW-23.09.26-01');

      api.applyShownRouteName('   ');
      expect(nameEl.value).toBe('GPW-23.09.26-01');

      api.applyShownRouteName('GPW-23.09.26-02');
      expect(nameEl.value).toBe('GPW-23.09.26-02');
    });

    it('test_applyShownRouteName_when_touched_should_leave_input', () => {
      const { api, els } = loadOrchestration();
      const nameEl = els['doc-inp-trasa'];
      nameEl.value = 'reczna';
      api.setRouteNameTouched(true);

      api.applyShownRouteName('GPW-23.09.26-01');
      expect(nameEl.value).toBe('reczna');
    });

    it('test_resetRouteFormForOpen_when_route_loader_active_should_clear_depth_and_hide_overlay', () => {
      const { api, els } = loadOrchestration();
      const loader = els['map-transport-loader'];
      const nameEl = els['doc-inp-trasa'];
      const rateEl = els['doc-inp-stawka-trasy'];
      const chk = els['doc-chk-odbior-z-trasy'];

      api.setRouteNameFieldLoading(true);
      api.setRouteNameFieldLoading(true);
      nameEl.value = 'GPW-01';
      nameEl.placeholder = 'Ładowanie nazwy trasy…';
      rateEl.value = '150';
      chk.checked = true;
      expect(loader.hidden).toBe(false);
      expect(api.getState().routeNameFieldLoadDepth).toBe(2);
      const ticketBefore = api.getState().routeNameProposeTicket;

      api.resetRouteFormForOpen();

      expect(api.getState().routeNameFieldLoadDepth).toBe(0);
      expect(api.getState().routeNameProposeTicket).toBe(ticketBefore + 1);
      expect(loader.hidden).toBe(true);
      expect(loader.getAttribute('aria-busy')).toBe('false');
      expect(nameEl.value).toBe('');
      expect(nameEl.placeholder).toBe('');
      expect(nameEl.getAttribute('aria-busy')).toBeNull();
      expect(rateEl.value).toBe('');
      expect(chk.checked).toBe(false);
      expect(els['doc-route-fields'].getAttribute('hidden')).toBe('');
    });

    it('test_refreshRouteNameField_when_stale_ticket_should_not_apply_proposal', async () => {
      const { api, els } = loadOrchestration();
      const nameEl = els['doc-inp-trasa'];
      api.setRouteNameMode('new');

      api.refreshRouteNameField();
      expect(api.pendingFetches).toHaveLength(1);
      expect(api.getState().routeNameFieldLoadDepth).toBe(1);

      api.refreshRouteNameField();
      expect(api.pendingFetches).toHaveLength(2);
      expect(api.getState().routeNameFieldLoadDepth).toBe(2);

      // Starszy fetch: gdyby się zastosował, zaproponowałby -02; ticket musi go odrzucić.
      api.pendingFetches[0]({ ok: true, names: ['GPW-23.09.26-01'] });
      await flushFetch();
      expect(nameEl.value).toBe('');
      expect(api.getState().routeNameFieldLoadDepth).toBe(1);

      api.pendingFetches[1]({ ok: true, names: [] });
      await flushFetch();
      expect(nameEl.value).toBe('GPW-23.09.26-01');
      expect(api.getState().routeNameFieldLoadDepth).toBe(0);
    });

    it('test_refreshRouteNameField_when_reset_invalidates_ticket_should_keep_cleared_name', async () => {
      const { api, els } = loadOrchestration();
      const nameEl = els['doc-inp-trasa'];
      api.setRouteNameMode('new');

      api.refreshRouteNameField();
      expect(api.pendingFetches).toHaveLength(1);

      api.resetRouteFormForOpen();
      expect(nameEl.value).toBe('');
      expect(api.getState().routeNameFieldLoadDepth).toBe(0);

      api.pendingFetches[0]({ ok: true, names: [] });
      await flushFetch();
      expect(nameEl.value).toBe('');
    });

    it('test_refreshRouteNameField_when_same_contractor_continue_should_reuse_session_name', () => {
      const { api, els } = loadOrchestration();
      const nameEl = els['doc-inp-trasa'];
      const rateEl = els['doc-inp-stawka-trasy'];
      api.setLastRouteName('GPW-23.09.26-01');
      api.setContractor('GPW');
      api.setRouteNameMode('continue');
      rateEl.value = '120';

      api.refreshRouteNameField();

      expect(api.pendingFetches).toHaveLength(0);
      expect(nameEl.value).toBe('GPW-23.09.26-01');
      expect(rateEl.value).toBe('120');
    });

    it('test_refreshRouteNameField_when_other_contractor_should_propose_new_name', async () => {
      const { api, els } = loadOrchestration();
      const nameEl = els['doc-inp-trasa'];
      const rateEl = els['doc-inp-stawka-trasy'];
      api.setLastRouteName('papitus-24.10.26-01');
      api.setContractor('Geodis');
      api.setRouteNameMode('continue');
      rateEl.value = '120';

      api.refreshRouteNameField();
      expect(api.pendingFetches).toHaveLength(1);
      expect(rateEl.value).toBe('');

      api.pendingFetches[0]({ ok: true, names: [] });
      await flushFetch();
      expect(nameEl.value).toBe('Geodis-23.09.26-01');
      expect(nameEl.value).not.toBe('papitus-24.10.26-01');
    });

    it('test_refreshRouteNameField_when_switch_back_to_session_contractor_should_reuse_again', async () => {
      const { api, els } = loadOrchestration();
      const nameEl = els['doc-inp-trasa'];
      api.setLastRouteName('papitus-24.10.26-01');
      api.setContractor('Geodis');
      api.setRouteNameMode('continue');

      api.refreshRouteNameField();
      api.pendingFetches[0]({ ok: true, names: [] });
      await flushFetch();
      expect(nameEl.value).toBe('Geodis-23.09.26-01');

      const fetchesBefore = api.pendingFetches.length;
      api.setContractor('papitus');
      api.refreshRouteNameField();
      expect(api.pendingFetches).toHaveLength(fetchesBefore);
      expect(nameEl.value).toBe('papitus-24.10.26-01');
    });
  });

  describe('contractorShortNameForRoute VM', () => {
    type FakeEl = {
      value: string;
      setAttribute?: (name: string, value: string) => void;
      removeAttribute?: (name: string) => void;
      getAttribute?: (name: string) => string | null;
    };

    type ContractorApi = {
      contractorShortNameForRoute: () => string;
      proposeRouteName: (occupied: string[], contractor: string, date: string) => string;
    };

    function sliceHtml(html: string, start: string, end: string): string {
      const a = html.indexOf(start);
      const b = html.indexOf(end);
      if (a < 0 || b < 0 || b <= a) {
        throw new Error(`Nie znaleziono wycinka: ${start} … ${end}`);
      }
      return html.slice(a, b);
    }

    function fakeEl(value = ''): FakeEl {
      return { value };
    }

    function loadContractorShortName(): {
      api: ContractorApi;
      els: Record<string, FakeEl>;
    } {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [
          { label: 'GPW', dane: 'GPW Transport Sp. z o.o.' },
          { label: 'BLUECARGO', dane: 'BLUECARGO Sp. ul. Rajska 1' },
          { label: 'REDCARGO', dane: 'REDCARGO Sp. ul. Portowa 2' },
          { label: 'Geodis', dane: 'Geodis Poland' },
        ],
      }, 'https://script.google.com/macros/s/test/exec');

      const els: Record<string, FakeEl> = {
        'doc-val-przewoznik': fakeEl(''),
        'doc-sel-przewoznik': fakeEl(''),
      };

      const sandbox: Record<string, unknown> = {
        document: {
          getElementById(id: string) {
            return els[id] ?? null;
          },
        },
        __api: null,
      };

      const podwykoStart = html.indexOf('const PODWYKOLISTA = ');
      const podwykoEnd = html.indexOf(';', podwykoStart) + 1;
      if (podwykoStart < 0 || podwykoEnd <= podwykoStart) {
        throw new Error('Nie znaleziono PODWYKOLISTA w HTML');
      }

      const script = `
${html.slice(podwykoStart, podwykoEnd)}
${routeNameBrowserScript()}
${mapSharedBrowserScript()}
${sliceHtml(html, 'function podwykoOptionMatchesQuery(', 'var docComboboxInited = false;')}
${sliceHtml(html, 'function findPodwykoIdxByLabel(', 'function selectDocComboboxOption(')}
${sliceHtml(html, 'function contractorShortNameForRoute(', 'function pickupDateForRoute(')}
__api = {
  contractorShortNameForRoute: contractorShortNameForRoute,
  proposeRouteName: proposeRouteName
};
`;
      runInNewContext(script, sandbox);
      const api = sandbox.__api as ContractorApi | null;
      if (!api) {
        throw new Error('Harness nie wystawił API contractorShortNameForRoute');
      }
      return { api, els };
    }

    it('test_contractorShortNameForRoute_when_valid_index_should_return_label', () => {
      const { api, els } = loadContractorShortName();
      els['doc-val-przewoznik'].value = '0';
      els['doc-sel-przewoznik'].value = '';

      expect(api.contractorShortNameForRoute()).toBe('GPW');
    });

    it('test_contractorShortNameForRoute_when_index_set_should_ignore_visible_text', () => {
      const { api, els } = loadContractorShortName();
      // Ukryty indeks Geodis (3), widoczny tekst sugeruje GPW — indeks wygrywa.
      els['doc-val-przewoznik'].value = '3';
      els['doc-sel-przewoznik'].value = 'GPW';

      expect(api.contractorShortNameForRoute()).toBe('Geodis');
    });

    it('test_contractorShortNameForRoute_when_visible_label_exact_should_resolve_and_set_index', () => {
      const { api, els } = loadContractorShortName();
      els['doc-val-przewoznik'].value = '';
      els['doc-sel-przewoznik'].value = 'BLUECARGO';

      expect(api.contractorShortNameForRoute()).toBe('BLUECARGO');
      expect(els['doc-val-przewoznik'].value).toBe('1');
    });

    it('test_contractorShortNameForRoute_when_normalized_label_should_resolve', () => {
      const { api, els } = loadContractorShortName();
      els['doc-val-przewoznik'].value = '';
      els['doc-sel-przewoznik'].value = 'gpw';

      expect(api.contractorShortNameForRoute()).toBe('GPW');
      expect(els['doc-val-przewoznik'].value).toBe('0');
    });

    it('test_contractorShortNameForRoute_when_unique_partial_match_should_resolve', () => {
      const { api, els } = loadContractorShortName();
      els['doc-val-przewoznik'].value = '';
      els['doc-sel-przewoznik'].value = 'blue';

      expect(api.contractorShortNameForRoute()).toBe('BLUECARGO');
      expect(els['doc-val-przewoznik'].value).toBe('1');
    });

    it('test_contractorShortNameForRoute_when_ambiguous_match_should_return_empty', () => {
      const { api, els } = loadContractorShortName();
      els['doc-val-przewoznik'].value = '';
      // „cargo” pasuje do BLUECARGO i REDCARGO — bez jednoznaczności.
      els['doc-sel-przewoznik'].value = 'cargo';

      expect(api.contractorShortNameForRoute()).toBe('');
      expect(els['doc-val-przewoznik'].value).toBe('');
    });

    it('test_contractorShortNameForRoute_when_unknown_text_should_return_empty', () => {
      const { api, els } = loadContractorShortName();
      els['doc-val-przewoznik'].value = '';
      els['doc-sel-przewoznik'].value = 'NieistniejacyPrzewoznik';

      expect(api.contractorShortNameForRoute()).toBe('');
    });

    it('test_contractorShortNameForRoute_when_wrong_short_name_should_propose_wrong_route_name', () => {
      const { api, els } = loadContractorShortName();
      const date = '2026-09-23';

      els['doc-val-przewoznik'].value = '0';
      els['doc-sel-przewoznik'].value = 'GPW';
      const correct = api.contractorShortNameForRoute();
      expect(correct).toBe('GPW');
      expect(api.proposeRouteName([], correct, date)).toBe('GPW-23.09.26-01');

      // Zły indeks / skrót → prefiks nazwy trasy od innego przewoźnika.
      els['doc-val-przewoznik'].value = '3';
      els['doc-sel-przewoznik'].value = 'GPW';
      const wrong = api.contractorShortNameForRoute();
      expect(wrong).toBe('Geodis');
      expect(api.proposeRouteName([], wrong, date)).toBe('Geodis-23.09.26-01');
      expect(api.proposeRouteName([], wrong, date)).not.toBe(
        api.proposeRouteName([], 'GPW', date),
      );
    });
  });

  describe('resolveRouteFieldsBeforeSave VM', () => {
    type FakeEl = { value: string };

    type ResolveApi = {
      resolveRouteFieldsBeforeSave: (
        fields: { trasa: string; stawkaTrasy: string } | null,
      ) => Promise<{ trasa: string; stawkaTrasy: string } | null>;
      getState: () => {
        routeNameMode: string;
        routeRateBaseline: string;
        routeRateBaselineName: string;
      };
      setExistingRate: (name: string, rate: string) => void;
      setConfirmAnswers: (answers: boolean[]) => void;
      pendingFetches: Array<(resp: { ok?: boolean; names?: string[] }) => void>;
    };

    function sliceHtml(html: string, start: string, end: string): string {
      const a = html.indexOf(start);
      const b = html.indexOf(end);
      if (a < 0 || b < 0 || b <= a) {
        throw new Error(`Nie znaleziono wycinka: ${start} … ${end}`);
      }
      return html.slice(a, b);
    }

    function loadResolveRouteFields(): {
      api: ResolveApi;
      els: Record<string, FakeEl>;
      alerts: string[];
      cards: Array<{ code?: string; summary?: string }>;
    } {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');

      const els: Record<string, FakeEl> = {
        'doc-inp-trasa': { value: 'GPW-23.09.26-01' },
      };
      const alerts: string[] = [];
      const cards: Array<{ code?: string; summary?: string }> = [];
      const confirmAnswers: boolean[] = [];
      const pendingFetches: Array<(resp: { ok?: boolean; names?: string[] }) => void> = [];

      const sandbox: Record<string, unknown> = {
        Promise,
        confirmAnswers,
        document: {
          getElementById(id: string) {
            return els[id] ?? null;
          },
        },
        window: {
          confirm() {
            return confirmAnswers.length > 0 ? !!confirmAnswers.shift() : false;
          },
          setTimeout(fn: () => void) {
            fn();
            return 1;
          },
        },
        alert(msg: string) {
          alerts.push(String(msg));
        },
        showMapErrorCard(report: { code?: string; summary?: string }) {
          cards.push(report || {});
        },
        fetchTransportGet() {
          return new Promise<{ ok?: boolean; names?: string[] }>((resolve) => {
            pendingFetches.push(resolve);
          });
        },
        __api: null,
      };
      sandbox.fetchTransportGetRetry_ = sandbox.fetchTransportGet;

      const script = `
${routeNameBrowserScript()}
${routeProtocolBrowserScript()}
var lastRouteName = '';
var lastRouteRate = '';
var routeNameMode = 'continue';
var routeRateBaseline = '';
var routeRateBaselineName = '';
var transportApiEnabled = true;
function contractorShortNameForRoute() { return 'GPW'; }
function pickupDateForRoute() { return '2026-09-23'; }
${sliceHtml(html, 'function existingRouteRateFor(', 'function askDifferentRouteRate(')}
${sliceHtml(html, 'function askDifferentRouteRate(', 'function proposeFreshRouteName(')}
${sliceHtml(html, 'function proposeFreshRouteName(', 'function resolveRouteFieldsBeforeSave(')}
${sliceHtml(html, 'function resolveRouteFieldsBeforeSave(', 'function runBulkDocGenerate(')}
__api = {
  resolveRouteFieldsBeforeSave: resolveRouteFieldsBeforeSave,
  getState: function () {
    return {
      routeNameMode: routeNameMode,
      routeRateBaseline: routeRateBaseline,
      routeRateBaselineName: routeRateBaselineName
    };
  },
  setExistingRate: function (name, rate) {
    routeRateBaselineName = String(name || '');
    routeRateBaseline = String(rate || '');
  },
  setConfirmAnswers: function (answers) {
    confirmAnswers.length = 0;
    for (var i = 0; i < answers.length; i++) confirmAnswers.push(!!answers[i]);
  }
};
`;
      runInNewContext(script, sandbox);
      const api = sandbox.__api as Omit<ResolveApi, 'pendingFetches'> | null;
      if (!api) {
        throw new Error('Harness nie wystawił API resolveRouteFieldsBeforeSave');
      }
      return {
        api: { ...api, pendingFetches },
        els,
        alerts,
        cards,
      };
    }

    async function flushMicrotasks(): Promise<void> {
      await new Promise<void>((resolve) => setImmediate(resolve));
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    it('test_resolveRouteFieldsBeforeSave_when_no_conflict_should_return_same_fields', async () => {
      const { api } = loadResolveRouteFields();
      api.setExistingRate('GPW-23.09.26-01', '750');
      const fields = { trasa: 'GPW-23.09.26-01', stawkaTrasy: '750' };

      const result = await api.resolveRouteFieldsBeforeSave(fields);
      expect(result).toEqual(fields);
      expect(api.getState().routeNameMode).toBe('continue');
      expect(api.pendingFetches).toHaveLength(0);
    });

    it('test_resolveRouteFieldsBeforeSave_when_null_fields_should_passthrough', async () => {
      const { api } = loadResolveRouteFields();
      expect(await api.resolveRouteFieldsBeforeSave(null)).toBeNull();
    });

    it('test_resolveRouteFieldsBeforeSave_when_cancel_should_return_null', async () => {
      const { api } = loadResolveRouteFields();
      api.setExistingRate('GPW-23.09.26-01', '750');
      api.setConfirmAnswers([false, false]);

      const result = await api.resolveRouteFieldsBeforeSave({
        trasa: 'GPW-23.09.26-01',
        stawkaTrasy: '1010',
      });
      expect(result).toBeNull();
      expect(api.getState().routeNameMode).toBe('continue');
    });

    it('test_resolveRouteFieldsBeforeSave_when_update_all_should_keep_fields', async () => {
      const { api } = loadResolveRouteFields();
      api.setExistingRate('GPW-23.09.26-01', '750');
      api.setConfirmAnswers([false, true]);
      const fields = { trasa: 'GPW-23.09.26-01', stawkaTrasy: '1010' };

      const result = await api.resolveRouteFieldsBeforeSave(fields);
      expect(result).toEqual(fields);
      expect(api.getState().routeNameMode).toBe('continue');
    });

    it('test_resolveRouteFieldsBeforeSave_when_new_route_should_propose_next_name_and_keep_rate', async () => {
      const { api, els } = loadResolveRouteFields();
      api.setExistingRate('GPW-23.09.26-01', '750');
      api.setConfirmAnswers([true]);
      els['doc-inp-trasa'].value = 'GPW-23.09.26-01';

      const pending = api.resolveRouteFieldsBeforeSave({
        trasa: 'GPW-23.09.26-01',
        stawkaTrasy: '1010',
      });
      await flushMicrotasks();
      expect(api.pendingFetches).toHaveLength(1);
      api.pendingFetches[0]({ ok: true, names: ['GPW-23.09.26-01'] });

      const result = await pending;
      expect(result).toEqual({ trasa: 'GPW-23.09.26-02', stawkaTrasy: '1010' });
      expect(els['doc-inp-trasa'].value).toBe('GPW-23.09.26-02');
      expect(api.getState()).toEqual({
        routeNameMode: 'new',
        routeRateBaseline: '',
        routeRateBaselineName: '',
      });
    });

    it('test_resolveRouteFieldsBeforeSave_when_new_route_no_free_number_should_abort', async () => {
      const { api, alerts, cards } = loadResolveRouteFields();
      api.setExistingRate('GPW-23.09.26-01', '750');
      api.setConfirmAnswers([true]);

      const occupied = Array.from({ length: 99 }, (_, i) => {
        const n = String(i + 1).padStart(2, '0');
        return `GPW-23.09.26-${n}`;
      });

      const pending = api.resolveRouteFieldsBeforeSave({
        trasa: 'GPW-23.09.26-01',
        stawkaTrasy: '1010',
      });
      await flushMicrotasks();
      api.pendingFetches[0]({ ok: true, names: occupied });

      const result = await pending;
      expect(result).toBeNull();
      expect(alerts).toEqual([]);
      expect(cards.some((card) => card.code === 'MAP-E-ROUTE-FULL')).toBe(true);
      expect(cards.some((card) => String(card.summary).includes('Brak wolnego numeru'))).toBe(true);
      expect(api.getState().routeNameMode).toBe('continue');
    });
  });

  describe('lookupRouteRateNow race VM', () => {
    type FakeEl = { value: string };

    type LookupApi = {
      lookupRouteRateNow: (name: string) => void;
      bumpRequest: () => void;
      setRouteRateTouched: (value: boolean) => void;
      getState: () => {
        routeRateRequest: number;
        routeRateBaseline: string;
        routeRateBaselineName: string;
      };
      pendingFetches: Array<(resp: LookupResp) => void>;
      rejectFetches: Array<(err: Error) => void>;
      errorCards: Array<{ code?: string }>;
    };

    type LookupResp = {
      ok?: boolean;
      stawka?: string;
      notJson?: boolean;
      status?: number;
      technical?: string;
      error?: string;
    };

    function sliceHtml(html: string, start: string, end: string): string {
      const a = html.indexOf(start);
      const b = html.indexOf(end);
      if (a < 0 || b < 0 || b <= a) {
        throw new Error(`Nie znaleziono wycinka: ${start} … ${end}`);
      }
      return html.slice(a, b);
    }

    function loadLookupRouteRate(): {
      api: LookupApi;
      els: Record<string, FakeEl>;
    } {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');

      const els: Record<string, FakeEl> = {
        'doc-inp-trasa': { value: 'GPW-23.09.26-01' },
        'doc-inp-stawka-trasy': { value: '' },
      };
      const pendingFetches: Array<(resp: LookupResp) => void> = [];
      const rejectFetches: Array<(err: Error) => void> = [];
      const errorCards: Array<{ code?: string }> = [];

      const sandbox: Record<string, unknown> = {
        Promise,
        document: {
          getElementById(id: string) {
            return els[id] ?? null;
          },
        },
        fetchTransportGet() {
          return new Promise<LookupResp>((resolve, reject) => {
            pendingFetches.push(resolve);
            rejectFetches.push(reject);
          });
        },
        mapApiErrorCard_(report: { code?: string }) {
          errorCards.push(report);
        },
        delayMs() {
          return Promise.resolve();
        },
        __api: null,
      };

      const script = `
${routeProtocolBrowserScript()}
var routeRateRequest = 0;
var routeRateTouched = false;
var routeRateBaseline = '';
var routeRateBaselineName = '';
var transportApiEnabled = true;
function setTransportDatesLoading() {}
${sliceHtml(html, 'function lookupRouteRateNow(', 'function applyShownRouteName(')}
__api = {
  lookupRouteRateNow: lookupRouteRateNow,
  bumpRequest: function () { routeRateRequest += 1; },
  setRouteRateTouched: function (value) { routeRateTouched = !!value; },
  getState: function () {
    return {
      routeRateRequest: routeRateRequest,
      routeRateBaseline: routeRateBaseline,
      routeRateBaselineName: routeRateBaselineName
    };
  }
};
`;
      runInNewContext(script, sandbox);
      const api = sandbox.__api as Omit<LookupApi, 'pendingFetches' | 'errorCards'> | null;
      if (!api) {
        throw new Error('Harness nie wystawił API lookupRouteRateNow');
      }
      return { api: { ...api, pendingFetches, rejectFetches, errorCards }, els };
    }

    const deadlineHtml: LookupResp = {
      ok: false,
      error: 'not_json',
      notJson: true,
      status: 500,
      technical: 'HTTP 500: Błąd Kod błędu: DEADLINE_EXCEEDED.',
    };

    it('test_lookupRouteRateNow_when_server_html_500_then_ok_should_retry_once_and_fill_rate', async () => {
      const { api, els } = loadLookupRouteRate();
      api.lookupRouteRateNow('GPW-23.09.26-01');

      api.pendingFetches[0](deadlineHtml);
      await flushMicrotasks();
      expect(api.pendingFetches).toHaveLength(2);

      api.pendingFetches[1]({ ok: true, stawka: '750' });
      await flushMicrotasks();

      expect(els['doc-inp-stawka-trasy'].value).toBe('750');
      expect(api.errorCards).toHaveLength(0);
    });

    it('test_lookupRouteRateNow_when_server_html_500_twice_should_show_one_card', async () => {
      const { api } = loadLookupRouteRate();
      api.lookupRouteRateNow('GPW-23.09.26-01');

      api.pendingFetches[0](deadlineHtml);
      await flushMicrotasks();
      api.pendingFetches[1](deadlineHtml);
      await flushMicrotasks();

      expect(api.pendingFetches).toHaveLength(2);
      expect(api.errorCards.map((card) => card.code)).toEqual(['MAP-E-ROUTE-RATE']);
    });

    it('test_lookupRouteRateNow_when_fetch_fails_then_ok_should_retry_once_and_fill_rate', async () => {
      const { api, els } = loadLookupRouteRate();
      api.lookupRouteRateNow('GPW-23.09.26-01');

      api.rejectFetches[0](new Error('Failed to fetch'));
      await flushMicrotasks();
      expect(api.pendingFetches).toHaveLength(2);

      api.pendingFetches[1]({ ok: true, stawka: '750' });
      await flushMicrotasks();

      expect(els['doc-inp-stawka-trasy'].value).toBe('750');
      expect(api.errorCards).toHaveLength(0);
    });

    it('test_lookupRouteRateNow_when_fetch_fails_twice_should_show_one_card', async () => {
      const { api } = loadLookupRouteRate();
      api.lookupRouteRateNow('GPW-23.09.26-01');

      api.rejectFetches[0](new Error('Failed to fetch'));
      await flushMicrotasks();
      api.rejectFetches[1](new Error('Failed to fetch'));
      await flushMicrotasks();

      expect(api.pendingFetches).toHaveLength(2);
      expect(api.errorCards.map((card) => card.code)).toEqual(['MAP-E-ROUTE-RATE']);
    });

    it('test_lookupRouteRateNow_when_fetch_fails_and_stale_before_retry_should_not_fetch_again', async () => {
      const { api } = loadLookupRouteRate();
      api.lookupRouteRateNow('GPW-23.09.26-01');
      api.bumpRequest();

      api.rejectFetches[0](new Error('Failed to fetch'));
      await flushMicrotasks();

      expect(api.pendingFetches).toHaveLength(1);
      expect(api.errorCards).toHaveLength(0);
    });

    it('test_lookupRouteRateNow_when_ok_false_json_should_not_retry', async () => {
      const { api } = loadLookupRouteRate();
      api.lookupRouteRateNow('GPW-23.09.26-01');

      api.pendingFetches[0]({ ok: false, error: 'unauthorized', status: 401 });
      await flushMicrotasks();

      expect(api.pendingFetches).toHaveLength(1);
    });

    it('test_fetchTransportGetRetry_when_html_500_then_ok_should_retry_once', async () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const src = html.slice(
        html.indexOf('function fetchTransportGetRetry_('),
        html.indexOf('function appendTransportRow('),
      );
      const pending: Array<(resp: { ok?: boolean; notJson?: boolean; status?: number; numer?: string }) => void> = [];
      const sandbox = {
        Promise,
        fetchTransportGet() {
          return new Promise((resolve) => {
            pending.push(resolve);
          });
        },
        delayMs() {
          return Promise.resolve();
        },
      };
      const retry = runInNewContext(`${src}\nfetchTransportGetRetry_;`, sandbox) as (params: {
        action: string;
      }) => Promise<{ ok?: boolean; numer?: string }>;
      const result = retry({ action: 'previewNumber' });
      pending[0]({ ok: false, notJson: true, status: 524 });
      await flushMicrotasks();
      expect(pending).toHaveLength(2);
      pending[1]({ ok: true, numer: '8' });
      await flushMicrotasks();
      expect(await result).toEqual({ ok: true, numer: '8' });
    });

    it('test_fetchTransportGetRetry_when_json_ok_false_should_not_retry', async () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const src = html.slice(
        html.indexOf('function fetchTransportGetRetry_('),
        html.indexOf('function appendTransportRow('),
      );
      const pending: Array<(resp: { ok: boolean; error: string }) => void> = [];
      const sandbox = {
        Promise,
        fetchTransportGet() {
          return new Promise((resolve) => {
            pending.push(resolve);
          });
        },
        delayMs() {
          return Promise.resolve();
        },
      };
      const retry = runInNewContext(`${src}\nfetchTransportGetRetry_;`, sandbox) as (params: {
        action: string;
      }) => Promise<{ ok: boolean; error: string }>;
      const result = retry({ action: 'modalData' });
      pending[0]({ ok: false, error: 'busy' });
      await flushMicrotasks();
      expect(pending).toHaveLength(1);
      expect(await result).toEqual({ ok: false, error: 'busy' });
    });

    it('test_fetchTransportGetRetry_when_fetch_fails_then_ok_should_retry_once', async () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const src = html.slice(
        html.indexOf('function fetchTransportGetRetry_('),
        html.indexOf('function appendTransportRow('),
      );
      const calls: Array<{
        resolve: (resp: { ok: boolean; numer: string }) => void;
        reject: (err: Error) => void;
      }> = [];
      const sandbox = {
        Promise,
        fetchTransportGet() {
          return new Promise((resolve, reject) => {
            calls.push({ resolve, reject });
          });
        },
        delayMs() {
          return Promise.resolve();
        },
      };
      const retry = runInNewContext(`${src}\nfetchTransportGetRetry_;`, sandbox) as (params: {
        action: string;
      }) => Promise<{ ok: boolean; numer: string }>;
      const result = retry({ action: 'previewNumber' });
      calls[0].reject(new Error('Failed to fetch'));
      await flushMicrotasks();
      expect(calls).toHaveLength(2);
      calls[1].resolve({ ok: true, numer: '8' });
      await flushMicrotasks();
      expect(await result).toEqual({ ok: true, numer: '8' });
    });

    it('test_fetchTransportGetRetry_when_fetch_fails_twice_should_reject', async () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const src = html.slice(
        html.indexOf('function fetchTransportGetRetry_('),
        html.indexOf('function appendTransportRow('),
      );
      const calls: Array<{ reject: (err: Error) => void }> = [];
      const sandbox = {
        Promise,
        fetchTransportGet() {
          return new Promise((_resolve, reject) => {
            calls.push({ reject });
          });
        },
        delayMs() {
          return Promise.resolve();
        },
      };
      const retry = runInNewContext(`${src}\nfetchTransportGetRetry_;`, sandbox) as (params: {
        action: string;
      }) => Promise<unknown>;
      const result = retry({ action: 'previewNumber' });
      const settled = expect(result).rejects.toThrow('Failed to fetch');
      calls[0].reject(new Error('Failed to fetch'));
      await flushMicrotasks();
      expect(calls).toHaveLength(2);
      calls[1].reject(new Error('Failed to fetch'));
      await settled;
    });

    function loadAppendTransportRow(): {
      posts: Array<{
        body: string;
        resolve: (resp: Record<string, unknown>) => void;
        reject: (err: Error) => void;
      }>;
      lookups: Array<(resp: Record<string, unknown>) => void>;
      append: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
    } {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json', [], [], {
        templateBase64: 'UEsDBA==',
        podwykoOptions: [{ label: 'GPW', dane: 'GPW' }],
      }, 'https://script.google.com/macros/s/test/exec');
      const src = html.slice(
        html.indexOf('function newProtocolWriteId_('),
        html.indexOf('function setDocModalMode('),
      );
      const posts: Array<{
        body: string;
        resolve: (resp: Record<string, unknown>) => void;
        reject: (err: Error) => void;
      }> = [];
      const lookups: Array<(resp: Record<string, unknown>) => void> = [];
      const sandbox = {
        Promise,
        Date,
        Math,
        JSON,
        TRANSPORT_WEBAPP_URL: 'https://script.google.com/macros/s/test/exec',
        delayMs() {
          return Promise.resolve();
        },
        readMapJson_(res: Record<string, unknown>) {
          return res;
        },
        fetch(_url: string, init: { body: string }) {
          return new Promise((resolve, reject) => {
            posts.push({ body: init.body, resolve, reject });
          });
        },
        fetchTransportGet() {
          return new Promise((resolve) => {
            lookups.push(resolve);
          });
        },
      };
      const append = runInNewContext(`${src}\nappendTransportRow;`, sandbox) as (
        payload: Record<string, unknown>,
      ) => Promise<Record<string, unknown>>;
      return { posts, lookups, append };
    }

    it('test_appendTransportRow_when_fetch_fails_and_write_unknown_should_post_once_more', async () => {
      const api = loadAppendTransportRow();
      const result = api.append({ adresSklepu: '34-236 SIDZINA SIDZINA 1230' });
      api.posts[0].reject(new Error('Failed to fetch'));
      await flushMicrotasks();
      expect(api.lookups).toHaveLength(1);
      expect(api.posts).toHaveLength(1);
      api.lookups[0]({ ok: true, found: false });
      await flushMicrotasks();
      expect(api.posts).toHaveLength(2);
      const firstId = JSON.parse(api.posts[0].body).writeId as string;
      expect(JSON.parse(api.posts[1].body).writeId).toBe(firstId);
      api.posts[1].resolve({ ok: true, numer: '41' });
      await flushMicrotasks();
      expect(await result).toEqual({ ok: true, numer: '41' });
    });

    it('test_appendTransportRow_when_fetch_fails_and_write_found_should_not_post_again', async () => {
      const api = loadAppendTransportRow();
      const result = api.append({ adresSklepu: '34-236 SIDZINA SIDZINA 1230' });
      api.posts[0].reject(new Error('Failed to fetch'));
      await flushMicrotasks();
      api.lookups[0]({ ok: true, found: true, done: true, numer: '41' });
      await flushMicrotasks();
      expect(api.posts).toHaveLength(1);
      expect(await result).toEqual({ ok: true, numer: '41', replay: true });
    });

    it('test_appendTransportRow_when_confirm_is_unknown_action_should_not_post_again', async () => {
      const api = loadAppendTransportRow();
      const result = api.append({ adresSklepu: '34-236 SIDZINA SIDZINA 1230' });
      const settled = expect(result).rejects.toThrow('Failed to fetch');
      api.posts[0].reject(new Error('Failed to fetch'));
      await flushMicrotasks();
      api.lookups[0]({ ok: false, error: 'unknown action' });
      await settled;
      expect(api.posts).toHaveLength(1);
    });

    it('test_appendTransportRow_when_json_ok_false_should_not_retry', async () => {
      const api = loadAppendTransportRow();
      const result = api.append({ adresSklepu: '34-236 SIDZINA SIDZINA 1230' });
      api.posts[0].resolve({ ok: false, error: 'busy' });
      await flushMicrotasks();
      expect(api.lookups).toHaveLength(0);
      expect(api.posts).toHaveLength(1);
      expect(await result).toEqual({ ok: false, error: 'busy' });
    });

    it('test_lookupRouteRateNow_when_stale_before_retry_should_not_fetch_again', async () => {
      const { api } = loadLookupRouteRate();
      api.lookupRouteRateNow('GPW-23.09.26-01');
      api.bumpRequest();

      api.pendingFetches[0](deadlineHtml);
      await flushMicrotasks();

      expect(api.pendingFetches).toHaveLength(1);
      expect(api.errorCards).toHaveLength(0);
    });

    async function flushMicrotasks(): Promise<void> {
      await new Promise<void>((resolve) => setImmediate(resolve));
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    it('test_lookupRouteRateNow_when_response_arrives_should_fill_rate_and_baseline', async () => {
      const { api, els } = loadLookupRouteRate();
      els['doc-inp-trasa'].value = 'GPW-23.09.26-01';

      api.lookupRouteRateNow('GPW-23.09.26-01');
      expect(api.pendingFetches).toHaveLength(1);
      expect(api.getState().routeRateRequest).toBe(1);

      api.pendingFetches[0]({ ok: true, stawka: '750' });
      await flushMicrotasks();

      expect(els['doc-inp-stawka-trasy'].value).toBe('750');
      expect(api.getState().routeRateBaseline).toBe('750');
      expect(api.getState().routeRateBaselineName).toBe('GPW-23.09.26-01');
    });

    it('test_lookupRouteRateNow_when_stale_ticket_should_not_overwrite_newer_rate', async () => {
      const { api, els } = loadLookupRouteRate();
      els['doc-inp-trasa'].value = 'GPW-23.09.26-01';
      api.lookupRouteRateNow('GPW-23.09.26-01');

      els['doc-inp-trasa'].value = 'GPW-23.09.26-02';
      api.lookupRouteRateNow('GPW-23.09.26-02');
      expect(api.pendingFetches).toHaveLength(2);
      expect(api.getState().routeRateRequest).toBe(2);

      // Starszy fetch kończy się później — ticket 1 ≠ routeRateRequest 2.
      api.pendingFetches[0]({ ok: true, stawka: '111' });
      await flushMicrotasks();
      expect(els['doc-inp-stawka-trasy'].value).toBe('');

      api.pendingFetches[1]({ ok: true, stawka: '222' });
      await flushMicrotasks();
      expect(els['doc-inp-stawka-trasy'].value).toBe('222');
      expect(api.getState().routeRateBaseline).toBe('222');
      expect(api.getState().routeRateBaselineName).toBe('GPW-23.09.26-02');
    });

    it('test_lookupRouteRateNow_when_name_changed_during_flight_should_ignore_response', async () => {
      const { api, els } = loadLookupRouteRate();
      els['doc-inp-trasa'].value = 'GPW-23.09.26-01';
      api.lookupRouteRateNow('GPW-23.09.26-01');
      expect(api.pendingFetches).toHaveLength(1);

      els['doc-inp-trasa'].value = 'inna-trasa';
      // Ticket nadal aktualny (jeden request), ale nazwa w polu już inna.
      api.pendingFetches[0]({ ok: true, stawka: '999' });
      await flushMicrotasks();

      expect(els['doc-inp-stawka-trasy'].value).toBe('');
      expect(api.getState().routeRateBaseline).toBe('');
    });

    it('test_lookupRouteRateNow_when_request_bumped_externally_should_drop_inflight', async () => {
      const { api, els } = loadLookupRouteRate();
      els['doc-inp-trasa'].value = 'GPW-23.09.26-01';
      api.lookupRouteRateNow('GPW-23.09.26-01');
      // resetRouteFormForOpen / nowa sesja inkrementuje ticket bez nowego fetcha.
      api.bumpRequest();
      expect(api.getState().routeRateRequest).toBe(2);

      api.pendingFetches[0]({ ok: true, stawka: '750' });
      await flushMicrotasks();
      expect(els['doc-inp-stawka-trasy'].value).toBe('');
    });

    it('test_lookupRouteRateNow_when_user_edited_rate_should_keep_current_value', async () => {
      const { api, els } = loadLookupRouteRate();
      els['doc-inp-trasa'].value = 'GPW-23.09.26-01';
      els['doc-inp-stawka-trasy'].value = '500';
      api.setRouteRateTouched(true);

      api.lookupRouteRateNow('GPW-23.09.26-01');
      api.pendingFetches[0]({ ok: true, stawka: '750' });
      await flushMicrotasks();

      expect(els['doc-inp-stawka-trasy'].value).toBe('500');
      // Baseline z lookupu nadal zapamiętany (do konfliktu przy zapisie).
      expect(api.getState().routeRateBaseline).toBe('750');
      expect(api.getState().routeRateBaselineName).toBe('GPW-23.09.26-01');
    });
  });

  describe('executePhase6', () => {
    it('test_executePhase6_when_called_should_create_directory_and_write_html_file', async () => {
      const mkdirFn = vi.fn().mockResolvedValue(undefined);
      const writeFileFn = vi.fn().mockResolvedValue(undefined);

      const result = await executePhase6({
        outputDir: '/tmp/maps',
        geocoded: sampleGeocoded(),
        uncertainGeocoded: sampleUncertainGeocoded(),
        geoJsonUrl: 'https://example.com/woj.json',
        now: () => new Date('2026-02-25T17:05:06Z'),
        mkdirFn,
        writeFileFn,
        wordMapPaths: {
          templatePath: '/__arkusz_mapa_test__/missing.docx',
          podwykoPath: '/__arkusz_mapa_test__/missing.ods',
        },
      });

      expect(mkdirFn).toHaveBeenCalledWith('/tmp/maps', { recursive: true });
      expect(writeFileFn).toHaveBeenCalledTimes(1);
      expect(result.fileName).toBe('mapa_2026-02-25_18-05-06.html');
      expect(result.filePath).toContain('/tmp/maps/');
      expect(result.htmlContent).toContain('Wygenerowano: 25.02.2026, 18:05:06');
      expect(result.htmlContent).toContain('map-generated-at');
      expect(result.htmlContent.indexOf('generatedAt.addTo(map)')).toBeLessThan(
        result.htmlContent.indexOf('legend.addTo(map)'),
      );
    });
  });

  describe('security', () => {
    const PAYLOAD = '</script><img src=x onerror=alert(1)>';

    function geocodedWithAddress(address: string): GeocodedAddress[] {
      return [{ ...sampleGeocoded()[0], address }];
    }

    it('test_buildMapHtml_closing_script_in_address_does_not_add_script_blocks', () => {
      const countScripts = (html: string) => (html.match(/<\/script>/gi) ?? []).length;
      const safe = buildMapHtml(geocodedWithAddress('62-320 Miłosław Leśna 1'), [], 'https://example.com/woj.json');
      const evil = buildMapHtml(geocodedWithAddress(PAYLOAD), [], 'https://example.com/woj.json');
      expect(countScripts(evil)).toBe(countScripts(safe));
      expect(evil).not.toContain(PAYLOAD);
    });

    it('test_buildPopupContent_data_from_sheet_is_html_escaped', () => {
      const html = buildMapHtml(sampleGeocoded(), [], 'https://example.com/woj.json');
      const start = html.indexOf('function buildPopupCountHtml(');
      const end = html.indexOf('window.__bulkSelectedPointIdxs = window');
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const sandbox: { window: Record<string, unknown>; __api: unknown } = {
        window: { __transportDatesLoaded: true },
        __api: null,
      };
      runInNewContext(
        `var transportApiEnabled = true;
var wordDocEnabled = false;
var TRANSPORT_WEBAPP_URL = '';
function getPointSealCounts() { return { total: 1, filtered: 1, cutoffYmd: '', ktoOdbiera: ${JSON.stringify(PAYLOAD)} }; }
function formatYmdToDisplay(v) { return v; }
function normalizeWgHarmonogramuMap() { return 'tak'; }
function isBulkPointSelected() { return false; }
function addressWithCommaAfterLocality(a) { return a; }
${html.slice(start, end)}
__api = buildPopupContent;`,
        sandbox,
      );
      const buildPopupContent = sandbox.__api as (p: Record<string, unknown>, idx: number) => string;
      const popup = buildPopupContent(
        {
          adres: PAYLOAD,
          miasto: '',
          zbiorka: PAYLOAD,
          firmaTransportowa: PAYLOAD,
          podmiotyHandlowe: [PAYLOAD],
          woj: PAYLOAD,
        },
        0,
      );
      expect(popup).not.toContain('<img');
      expect(popup).not.toContain('</script>');
      expect(popup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });
  });
});
