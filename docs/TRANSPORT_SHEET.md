# Arkusz transportów — integracja z mapą

Rejestr transportów (osobny arkusz Google Sheets) synchronizuje się z mapą HTML na GitHub Pages przez **Google Apps Script Web App**.

**Słowniki referencyjne** (Lista podwykonawców, Popraw adres) — ten sam arkusz i Web App: [REFERENCE_SHEET.md](./REFERENCE_SHEET.md).



- **ID (przykład):** `1hvSvy9c069SefhYH3rCUDtCViRhAoRQ6DDj_EIlmWNk`

- **Zakładki (Web App szuka po nazwie, nie po kolejności kart):**

  - `Na zgłoszenie {MiesiącPL} {YYYY}` — rejestr transportów bieżącego miesiąca (np. `Na zgłoszenie Październik 2026`). Nowe protokoły trafiają tu wg **Data odbioru**.
  - `Harmonogram {MiesiącPL} {YYYY}` — rejestr odbiorów Harmonogram tego miesiąca (np. `Harmonogram Październik 2026`). Sync dopisuje/aktualizuje tu wg daty odbioru.
  - `Arkusz1` — **legacy** Na zgłoszenie (historia sprzed migracji miesięcznej; nadal skanowana przy odczytach).
  - `zestawienie z harmonogramu` — **legacy** Harmonogram (j.w.).
  - `odebrane z harmonogramu` — 1 wiersz = 1 worek (źródło sync; nie miesięczna).

  Odczyty (mapa, rozliczenia, statystyki) **zawsze** scalają legacy + wszystkie zakładki miesięczne danego trybu. Lookup wyłącznie po nazwie zakładki.

- **Wiersz 1 — nagłówki rejestru Na zgłoszenie / Arkusz1 (kolejność kolumn):**

  1. Numer transportowy

  2. Adres sklepu

  3. Podmiot handlowy

  4. Sklep

  5. Data odbioru

  6. Kto odbiera

  7. Miejsce zrzutu

  8. Rodzaj zbiórki

  9. Ilość worków

  10. transport się odbył

  11. Trasa

  12. Stawka za trasę

  13. Stawka za podjazd

  14. Stawka za worek

  15. Rozliczony

  16. Numer faktury

  17. Koszt odbioru

  18. Koszt odbioru per worek

  19. Komentarz 1

  20. Komentarz 2

  21. Komentarz do faktury

  22. Data zatwierdzenia

- **Nagłówki `Harmonogram …` / `zestawienie z harmonogramu`:** jak Na zgłoszenie, **bez** „Numer transportowy” (kolumny przesunięte o −1). **Komentarz do faktury** jest tam kolumną 20. **Data zatwierdzenia** jest kolumną 21 (na Na zgłoszenie kolumną 22). Zatwierdź wpisuje ją raz, `dd.mm.yyyy`, tylko gdy komórka jest pusta. Transport „nie” jej nie dostaje. Edycja worków i stawek jej nie rusza. Stare wiersze zostają puste. Rodzaj zbiórki = agregacja z kolumny Tryb zbiórki w `odebrane z harmonogramu`. Kolumna „transport się odbył” (po Ilość worków) ma listę tak/nie. Sync nigdy nie czyści zakładek. Przy 0 workach **Nazwa kontrahenta** i **Nazwa punktu** biorą się z dowolnego wiersza `odebrane` tego adresu. Zapis `saveRateHarmonogram` od razu uzupełnia stawki/trasę na nierozliczonych wierszach tej pary sklep+podwykonawca (legacy + miesięczne). Sync dopisuje wiersz **dzień po** teoretycznej dacie odbioru (odbiór 01.10 → zestawienie od 02.10; kolumna Data odbioru zostaje 01.10). Szukaj w rozliczeniach (`tryb=harmonogram`) przepisuje stawki tylko na wierszach tego zestawienia: brak pary czyści kolumny 12 i 13, ta sama data zostawia pierwszy wiersz, transport `nie` i rozliczone są pomijane, trasa zostaje. Sync nadal przepisuje trasę. Zatwierdź zapisuje na zatwierdzanych wierszach stawkę, z której policzył się koszt (podjazd i worek; przy trasie sam worek). Bazy cen ten zapis nie rusza. Edycja **Ilość worków** na rozliczonym wierszu przelicza **Koszt odbioru** i **Koszt odbioru per worek** od razu: zostaje część za podjazd albo udział w trasie, opłata za worki to nowa liczba × **Stawka za worek**. Pusta albo zerowa stawka worka zostawia koszt. Sync mapki tego nie robi. Reguły: `rozliczenia/docs/SPECIFICATION.md`, sekcja „Harmonogram — stawki i liczba worków”.



1. Otwórz arkusz transportów → **Rozszerzenia → Apps Script**.

2. Skopiuj treść pliku [`google-apps-script/transport-log.gs`](../google-apps-script/transport-log.gs) do edytora (usuń domyślny `Code.gs` lub zastąp).

3. **Wdróż → Nowe wdrożenie → Typ: Aplikacja internetowa**

   - Wykonaj jako: **Ja**

   - Kto ma dostęp: **Każdy**

4. Skopiuj **URL aplikacji internetowej** (kończy się na `/exec`).

5. Ustaw zmienną środowiskową / sekret GitHub:

   - `TRANSPORT_WEBAPP_URL=https://…workers.dev/api/transport`  
     (Cloudflare Worker — **nie** bezpośredni `script.google.com/…/exec`)

6. Opcjonalnie: `GOOGLE_TRANSPORT_SHEETS_ID` — tylko lokalnie / sekrety CI (nie w publicznym HTML).

**Hasło strony + proxy:** pełna instrukcja Cloudflare i `GAS_SHARED_SECRET` → [`cloudflare/SETUP.md`](../../cloudflare/SETUP.md) (monorepo).



## API Web App



| Metoda | Parametry | Opis |

|--------|-----------|------|

| GET | `action=modalData&podmiot=…&adres=…` | **Zalecane** — numer + ostatnia data + kto odbiera w jednym requestcie. Skanuje Na zgłoszenie i Harmonogram. Wiersz z „transport się odbył” = `nie` nie wchodzi w datę |

| GET | `action=previewNumber` | Podgląd następnego numeru (cache Script Properties) |

| GET | `action=lastTransportDate&podmiot=…&adres=…` | Ostatnia data odbioru + **Kto odbiera** dla klucza **podmiot + adres**. Na zgłoszenie: data w E, kto w F, flaga w J. Harmonogram: data w D, kto w E, flaga w I. Wiersz z flagą `nie` nie wchodzi. Każdy odczyt skanuje oba rejestry. Nowsza data wygrywa; przy tej samej dacie — harmonogram |

| GET | `action=bulkLastTransportDates` | Ostatnie daty + kto odbiera dla wszystkich sklepów (mapa / popup / filtr przewoźnika). Ta sama reguła co `lastTransportDate`: Na zgłoszenie i Harmonogram, flaga `nie` odpada |

| GET/POST | `action=settlementSearch&tryb=harmonogram` | Odczyt zestawienia (legacy + `Harmonogram …`); każdy wiersz ma `sheetName`. Wypełniona stawka trasy, podjazdu albo worka zostaje i idzie do odpowiedzi. Puste kolumny 12–13 dostają stawkę z Bazy cen, tylko na wierszach tego zestawienia. Brak pary nie czyści wypełnionej komórki. Ta sama data zostawia pierwszy wiersz. Transport `nie` i rozliczone są pomijane. Trasa zostaje. Reszta: specyfikacja, sekcja „Harmonogram — stawki i liczba worków” |

| POST | `action=syncZestawienieHarmonogram` | Agregacja odebrane + dni Bazy cen → zakładki `Harmonogram {miesiąc} {rok}` (domyślnie bieżący miesiąc → dziś) |
| GET | `action=listHarmonogramy` | Wspólne harmonogramy + kubełki „do zgrupowania” (te same dni + ten sam podwykonawca) |
| POST | `mode=groupHarmonogram` | Nadaje id `H0001…` zaznaczonym wierszom Bazy cen. Bliźniak ceny tego sklepu dostaje to samo id |
| POST | `mode=saveHarmonogram` | Cena za trasę, miejsce zrzutu, a przy Bolęcinie okno awizacji, awizacja, rodzaj zbiórki, rodzaj transportu, spodziewane worki |
| POST | `mode=ungroupHarmonogram` | Czyści id sklepu. Nagłówka harmonogramu nie usuwa |
| POST | `mode=awizujBolecin` | Dopisuje daty bieżącego miesiąca (od 22. także następnego) do arkusza Bolęcin. Jeden wiersz na harmonogram + data. Ta sama trójka adres + data + kto nie wchodzi drugi raz. Puste worki zostają puste. Wymaga Script property `BOLECIN_SHEETS_ID` |
| POST | protokół z `awizujBolecin: true` | Gdy miejsce zrzutu (etykieta albo `miejsceZrzutuDane`) to Bolęcin/Biosystem, **po** zapisie rejestru dopisuje **jeden** wiersz tego odbioru do arkusza Bolęcin. Nr rejestracyjny trafia do kolumny `awizacja`, plus okno awizacji i rodzaj transportu. Data, kto, miejsce, rodzaj zbiórki i worki idą z protokołu (`iloscWorkow`; w zbiorczej `bolecinRodzajZbiorki` i `bolecinWorki` jako suma) — jeden wspólny wiersz, nie osobny na każdy protokół. Rejestr transportu zostaje osobnym wierszem na protokół, ze swoją liczbą worków. Ta sama trójka adres + data + kto **nadpisuje** istniejący wiersz. Błąd Bolęcina nie cofa wiersza rejestru: odpowiedź ma `numer` i `bolecinError`. Adres i nazwa kontrahenta: założenie z 2026-10-28 (sekcja „Założenie” niżej). |

| POST | JSON w body (`Content-Type: text/plain`) | Atomowy zapis wiersza (`LockService`) + zwraca `numer`. Opcjonalne `numer` w body — jeśli użytkownik wpisał ręcznie, ten numer trafia do arkusza zamiast automatycznego |



Przykład POST (body):



```json

{

  "numer": "1460",

  "adresSklepu": "00-001 Warszawa ul. Testowa 1",

  "podmiotHandlowy": "Firma SA",

  "sklep": "Sklep 123",

  "dataOdbioru": "15.06.2026",

  "ktoOdbiera": "Janex",

  "miejsceZrzutu": "Magazyn",

  "rodzajZbiorki": "ręczna",

  "iloscWorkow": 5,

  "komentarz1": "Uwaga do arkusza",

  "komentarz2": "",

  "trasa": "gpw-18.09.26-01",

  "stawkaTrasy": "150"

}

```

Klucze `trasa` i `stawkaTrasy` są opcjonalne. Są w body tylko przy odbiorze z trasy. Bez klucza `trasa` nowy wiersz nie wypełnia kolumn 11 i 12. Pusta `stawkaTrasy` zostaje pusta na nowym wierszu i nie czyści stawki na pozostałych wierszach tej nazwy. Kwota, także `0`, idzie od razu na pozostałe nierozliczone wiersze z tym samym tekstem w kolumnie 11.

Kolumny 13 i 14 (**Stawka za podjazd**, **Stawka za worek**) wypełnia makro ze snapshotu **Bazy stawek** (adres z kolumny 2 + **Kto odbiera** + **Data odbioru**). Remis albo brak pary → puste. Zapis `saveRate` i ręczny wpis w Excelu nie ruszają już dopisanych wierszy. Workflow **Pages + odebrane** uzupełnia później tylko puste komórki na nierozliczonych wierszach `Na zgłoszenie` (legacy `Arkusz1` też, gdy ma te kolumny). Wypełnionej stawki i wiersza z **Rozliczony** `tak` nie nadpisuje. Kolumna 10 = **transport się odbył**. Komentarze protokołu trafiają na kolumny 19–20. Kolumna 21 to **Komentarz do faktury** (rozliczenia). Nowy protokół zostawia ją pustą.

Przed dopisaniem jakiegokolwiek wiersza protokołu, także bez trasy, makro wpisuje nagłówki 10–21, jeśli te komórki są puste. To tekst nagłówka, nie pusta komórka. Kolumn 1–9 nie rusza i nie przesuwa. W tym samym kroku, raz, zakłada na kolumnie 10 listę `tak` / `nie` (inne wartości też da się wpisać, także z Excela) i przekreślenie całego wiersza, gdy komórka ma `nie`. Przekreślenie jest regułą formatowania arkusza, nie klasą na stronie. Nagłówków 10–20 aplikacja rozliczeń nie wpisuje. Gdy nagłówek kolumny 21 jest pusty, zapis komentarza do faktury go dopisuje. Brak kolumny / pusta wartość = transport się odbył.

Nowa kwota trasy, także zero, idzie od razu na pozostałe nierozliczone wiersze z tym samym tekstem w kolumnie 11. Pusta stawka z protokołu tego nie robi. Zapis nie patrzy na **Kto odbiera** ani na datę. Wiersz z **Rozliczony** `tak` jest pomijany. Kolumn 17 i 18 ten zapis nie rusza. Lock jest ten sam co przy numerze protokołu.

### Migracja układu V3 (transport się odbył po Ilość worków)

- **V1 → V3:** `migrateRegisterLayoutRates` — komentarze z 10–11 na 19–20, transport@10, trasa 11–12, snapshot 13–14, rozliczenie 15–18.
- **V2 → V3:** `migrateRegisterLayoutTransportOdbył` — przesuwa „transport się odbył” z kol. 18→10 (Arkusz1) i 17→9 (zestawienie); trasa i stawki o +1.

Idempotentne. Po sukcesie: **Wdróż → Nowa wersja** Web App.

Runbook: [MIGRATE_REGISTER_RATES.md](./MIGRATE_REGISTER_RATES.md).

### Migracja na zakładki miesięczne (październik 2026)

Ręcznie w edytorze Apps Script (po wklejeniu aktualnego `transport-log.gs`):

1. **`migrateOctober2026ReportToMonthSheet`** — `Arkusz1` → `Na zgłoszenie Październik 2026`
2. **`migrateOctober2026ScheduleToMonthSheet`** — `zestawienie z harmonogramu` → `Harmonogram Październik 2026`

Albo obie naraz: **`migrateOctober2026ToMonthSheets`** (przy dużych arkuszach może znów dojść do limitu 6 min — wtedy osobno).

- Kopiuje **wartości + format** (tło, kolor czcionki, pogrubienie/kursywa) dla wierszy z datą w **10.2026**, potem przepisuje legacy bez nich (batch, bez `deleteRow` w pętli).
- Re-run po timeout: jeśli zakładka miesięczna już ma dane, **nie dokleja wartości** — dociąga format po kluczu wiersza i czyści pozostały październik z legacy.
- Starsze miesiące zostają w legacy. Odczyty nadal skanują obie warstwy.

#### Odzyskanie formatowania (gdy wartości już są na miesięcznych)

1. **Plik → Historia wersji** — otwórz stan sprzed migracji.
2. Skopiuj starą zakładkę do **bieżącego** pliku i nazwij:
   - `Arkusz1_backup`
   - `zestawienie z harmonogramu_backup`
3. Uruchom **`copyOctober2026FormattingToMonthSheets`** — ustawia tło/kolory na miesięcznych po dopasowaniu wierszy (numer+adres+data / adres+data+kto). Nie rusza wartości ani backupów.

Po migracji: **Wdróż → Nowa wersja** Web App (jeśli skrypt był aktualizowany).



## Lokalnie i CI



W `.env`:



```env

TRANSPORT_WEBAPP_URL=https://script.google.com/macros/s/…/exec

GOOGLE_TRANSPORT_SHEETS_ID=1hvSvy9c069SefhYH3rCUDtCViRhAoRQ6DDj_EIlmWNk

```



GitHub Actions (`arkusz-mapa-pages.yml`) przekazuje `TRANSPORT_WEBAPP_URL` do `npm run generate`.



Bez `TRANSPORT_WEBAPP_URL` mapa generuje protokoły **bez** zapisu do arkusza (numer trzeba wpisać ręcznie).



## Zachowanie mapy



1. **Otwarcie modala** — pobranie ostatniej daty transportu (podmiot + adres) i podglądu numeru.

2. **Popup pinezki** — po `bulkLastTransportDates` pokazuje **Ostatni transport** (data) oraz **Ostatni odbiór** („Kto odbiera” z wiersza o najnowszej dacie, z Na zgłoszenie albo z Harmonogramu). Wiersz z flagą `nie` nie jest tym odbiorem. Pusta komórka, inna wartość i brak kolumny nadal są. **Ostatni przewoźnik** w panelu mapy szuka i filtruje pinezki po tej samej nazwie: wpis szuka fragmentu, zaznaczenie kategorii pokazuje zbiorczo punkty tego przewoźnika. Nazwa nie pochodzi z pliku punktów.

3. **Filtrowanie plomb** — z protokołu usuwane są worki ze datą zamknięcia **wcześniejszą** niż ostatni transport (kolumna E), z pominięciem wierszy, w których kolumna 10 ma `nie`. Taki wiersz nie ustawia daty odcięcia. Przy dacie transportu 20.06.2026 zostają plomby z 20.06, 25.06 itd., a znikają np. 10.06, 15.06. **Rodzaj zbiórki** (Word `{{rodzaj_zbiorki}}` i kolumna H arkusza) liczy się tylko z tych pozostawionych worków, nie z całej historii pinezki.

4. **Bez listy plomb** — checkbox w modalu Word. Zamiast numerów plomb w dokumencie trafia **10 wierszy kropek**; liczba kropek w wierszu = (maks. długość numeru plomby wśród worków w protokole) × 2. Rejestr transportu i `{{rodzaj_zbiorki}}` nadal bazują na rzeczywistych workach.

5. **Pobierz .docx** — zapis wiersza w arkuszu, potem pobranie Worda z numerem z serwera. Jeśli użytkownik **zmieni** numer w polu (względem podglądu), zapisany i w dokumencie będzie ten wpisany ręcznie; bez zmiany — atomowa numeracja po stronie serwera. Pola **Komentarz 1** / **Komentarz 2** w modalu trafiają tylko do arkusza (kolumny 19–20), nie do protokołu Word.

   **Tylko zapisz w Excelu** — ten sam zapis co „Pobierz .docx” (rejestr transportu, trasa, awizacja Bolęcin), bez pliku Word. W zbiorczym podpis to „Tylko zapisz w Excelu (wszystkie)”. Przycisk jest tylko przy `TRANSPORT_WEBAPP_URL`.

6. **Bolęcin** — gdy miejsce dostawy to Bolęcin lub Biosystem, przed generowaniem otwiera się okno awizacji. **Ile worków** jest uzupełnione liczbą worków z protokołu; można ją poprawić. W zbiorczym jest **jedna suma** worków ze wszystkich protokołów awizowanych razem (nie osobna liczba przy każdym punkcie) i do arkusza Bolęcin wchodzi **jeden** wspólny wiersz: adres i nazwa z pól okna, zsumowane worki, wspólne okno, nr rejestracyjny i rodzaj transportu. Każdy protokół nadal ma własny wiersz w rejestrze transportu, ze swoją liczbą worków. **Generuj bez awizacji** robi same protokoły. Protokół i wiersz rejestru powstają także wtedy, gdy dopisanie do Bolęcina się nie uda — wtedy komunikat podaje `bolecinError`. Adres i nazwa w tym oknie: założenie poniżej.



### Założenie (2026-10-28): adres i nazwa w oknie awizacji protokołu

Przyjęte 2026-10-28.

W oknie **Awizacja do Bolęcina** na dole są dwa puste pola do wpisania ręcznie: **Adres odbioru** (przy wielu protokołach podpis **Adresy odbioru**) oraz **Nazwa kontrahenta** (przy wielu: **Nazwy kontrahentów**). Z punktów mapy nic się do nich nie przepisuje.

Wpis z tych pól trafia wyłącznie do arkusza Bolęcin, do kolumn **Adres odbioru** i **Nazwa kontrahenta / podmiot handlowy**. Puste pole zostawia pustą komórkę. Brak `bolecinAdres` albo `bolecinNazwa` w body też zostawia pustą komórkę — serwer nie podstawia `adresSklepu` ani `podmiotHandlowy`.

Word oraz rejestr transportu i pozostałe arkusze dostają adres i nazwę z punktu, tak jak przy każdym innym miejscu dostawy.

Poza tymi dwoma polami okno zostaje bez zmian: numer rejestracyjny, okno awizacji, rodzaj transportu, liczba worków, rodzaj zbiórki, data, kto odbiera, miejsce zrzutu.

Awizacja z karty harmonogramu (`mode=awizujBolecin`) tego założenia nie obejmuje. Tam adresy i nazwy wchodzą z członków grupy.

Klucz wiersza Bolęcin zostaje trójką adres + data + kto. Dwa wpisy z pustym adresem, tą samą datą i tym samym przewoźnikiem nadpisują jeden wiersz.



## Limity Apps Script



Darmowe konto Google — dzienne limity czasu wykonania i liczby wywołań. Przy typowej pracy kilku osób dziennie wystarcza. Szczegóły: [Google Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas).



## Odczyt rejestru

Ostatni odbiór (`modalData`, `lastTransportDate`, `bulkLastTransportDates`), lista zajętych nazw tras (`routeNameProposal`) i stawka trasy (`routeRateByName`) czytają arkusz przy każdym żądaniu. Nie ma kopii w Script Properties. Mapa już otwarta trzyma daty z momentu załadowania strony — zmiana w arkuszu widać po odświeżeniu.

## Numeracja (cache)



Numer kolejny trzymany jest w **Script Properties** (`transportMaxNum`) — podgląd i zapis POST nie skanują całej kolumny A.

Po ręcznej edycji numerów w arkuszu uruchom w edytorze Apps Script funkcję **`rebuildTransportCounterFromSheet`** (Run), potem **Deploy → Manage deployments → Edit → New version** jeśli zmieniłeś kod.

