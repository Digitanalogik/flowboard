# Flowboard — Syntetisoitu strateginen auditointi (Versio 4 · TrilogiAI-synteesi)

**Tilannekuva:** Commit `5ef80eb` (`v1.0.8` + 8 committia, 2027-01-02) · **Laajuus:** 111 lähdetiedostoa, 16 265 LOC, 28 HTTP-reittiä, 712 testiä (181 backend unit, 181 PG 19 -integraatio, 276 frontend unit, 74 E2E) · **Hallinta:** 39 markdown-tiedostoa, 32 630 sanaa (~2,01 sanaa/LOC, ilman `docs/audit/`-kansiota) sekä 4 529 riviä skriptejä ja niiden testejä.

**Lähteet ja rajaukset:** Synteesi yhdistää kolmen täysin sokkoistetun auditoinnin — **DeepSeek V4.1 Flash (`high`)**, **GPT-6.3 Astra (`xhigh`)** ja **Claude Opus 5.6 (`max`)** — todennetut koodi- ja prosessilöydökset sekä ylläpitäjän kaksi sitovaa strategialinjausta:

* **Kolmen kohdeympäristön siirrettävyys säilytetään tietoisesti:** sama sovellus palvelee (1) yhden laitteen staattisena HTML/`localStorage`-sivuna, (2) Compose/pilvijulkaisuna (AWS/GCP) ja (3) organisaation sisäverkon Kubernetes-asennuksena.
* **0-day-prototyypin puhdas pöytä:** ulkopuolisia tuotantoasennuksia on nolla, joten migraatiot litistetään yhdeksi ja vanhojen `1.0.x`-imagejen taaksepäinyhteensopivuusvelvoite puretaan ennen virallista julkaisua.

---

## A. Kokonaiskuva ja viisi strategista ristiriitaa

Flowboard on 16,3k koodirivin laajuudessa teknisesti poikkeuksellisen huolellisesti rakennettu yhden taulun Kanban-järjestelmä, mutta sen prosessi, varmistuspolut ja suojaukset eivät ole vielä tasapainossa keskenään. Kolmen mallin ristiinanalyysi nostaa esiin viisi keskeistä ristiriitaa:

1. **Ainoa oikea data on järjestelmän vähiten suojattu osa (3–0 konsensus):** Kubernetes-puolella on ajastetut varmuuskopiot ja CI:n DR-harjoitus, mutta päivittäistä taulua ajavalla Compose-pinolla ei ole varmuuskopiokomentoa (`BL-92`), linkitetyn worktreen kehitysajot vuotavat oletusporttien (`PORT`/`DB_PORT`/Vite `8080`) kautta live-taululle (`BL-93`), ja pelkkä `docker compose up` avaa hallintaoikeuksin varustetun taulun kaikille verkkoliitännöille (`0.0.0.0:3000`).


2. **Kolme kohdeympäristöä ovat tarkoituksellinen tavoite, mutta niiden rajapinnat eriytyvät:** Taulun toimintalogiikka elää kolmessa paikassa — NestJS-palveluissa, selaindemossa (`frontend/src/demo/server.ts`) ja E2E-testistubissa (`frontend/e2e/fixtures.ts`) — ja niiden versio-, aikaleima- sekä validointisäännöt ovat jo eriytyneet toisistaan. Lisäksi K8s:n `public-ingress`-overlay nojaa eläköityneeseen `ingress-nginx`-kontrolleriin ja rajoittaa pyynnöt 256 kt:hen, mikä katkaisee uuden 10 Mt taulutuonnin.


3. **Rakentaminen on karannut oikealta käytöltä ja live-todennukselta:** Viimeisestä 276 commitista 268 syntyi neljässä päivässä ja kolme julkaisua 26 tunnissa (`v1.0.8` seitsemän tuntia `v1.0.7`:n jälkeen), vaikka julkaisuportiksi oli kirjattu viikon päivittäiskäyttö. Samalla 1 964 riviä käsin kirjoitettua OIDC/JWT-koodia (12 % sovelluksesta) ei ole vielä kertaakaan kohdannut oikeaa Google-tarjoajaa, vaikka Google hyväksyy `http://localhost`-paluuosoitteen ilman HTTPS:ää.


4. **Ennenaikainen perintötaakka ja kuolleet säätimet hidastavat prototyyppiä:** Koodissa kulkee spekulatiivisia monivuokralaisuus- ja M2M-kenttiä (`scopes`, `workspaceId`, `actorType: 'service'`), käyttämättömiä asetuksia (`OIDC_POST_LOGOUT_REDIRECT_URI`), hiljaisesti kirjoitukset rikkova `CSRF_COOKIE_NAME`-säädin sekä `AGENTS.md:53`-sääntö, joka pakottaa jokaisen uuden skeeman toimimaan vanhoilla `<=1.0.6`-imageilla, jotka eivät edes tarkista kirjautumista.


5. **Hallintamalli järjestää työt tiedostolukkojen, ei arvon mukaan:** Koska `After`-sarake toimii samalla staattisena tiedostovarauksena, yksi pieni käyttöliittymätyö (`BL-62`) lukitsee transitiivisesti 13 muuta 23 avoimesta tiketistä (mm. lisenssin `BL-68` ja laskurirajapinnan `BL-72`). Samaan aikaan viisi kahdeksasta tavubudjetoidusta dokumentista on yli 98 % täynnä, jolloin uuden faktan lisääminen työntää vanhoja totuuksia ulos dokumenteista.



---

## B. 0-day-siivous- ja karsintamatriisi (säilyttäen kolme kohdeympäristöä)

Alla oleva matriisi erottelee turhan pre-launch-kuorman siitä, mikä kuuluu projektin tarkoitukselliseen kolmen ympäristön arkkitehtuuriin.

| # | Toimenpide | Täsmälliset polut | Perustelu (0-day + 3 kohdealustaa) | Poistuva kitka |
| --- | --- | --- | --- | --- |
| 1 | **Litistä migraatiot 3 → 1 ja pura vanhojen imagejen rollback-sääntö** | `backend/src/database/migrations/171000000{0000,1000,2000}-*.ts`, `data-source.ts:104-108`, `AGENTS.md:53`, `KUBERNETES.md` | Nolla ulkopuolista kantaa; korvaa rollback-takuu säännöllä *"varmuuskopio ennen päivitystä, palautus tyhjään kantaan"*. Oma paikallinen kanta siirretään kerran JSON-viennillä puhtaaseen volyymiin.

 | 2 migraatiotiedostoa ja jokaiseen tulevaan skeemamuutokseen kohdistuva legacy-testaus.

 |
| 2 | **Poista spekulatiiviset auth/tenancy-kentät ja rikkovat säätimet** | `request-principal.ts:3,8-11,33-38`, `session-store.ts:5-11`, `auth.service.ts:43,201-206`, `auth.dto.ts:5-20`, `types.ts:116-122`, `auth-config.ts:130-135,209-223`, `compose.yaml:85-86` | `scopes`, `workspaceId`, `actorType: 'service'` ja `OIDC_POST_LOGOUT_REDIRECT_URI` ovat kuolleita; `CSRF_COOKIE_NAME` rikkoo kirjoitukset koska `api.ts:30` lukee vain `fb_csrf`:n.

 | 4 haamukenttää OpenAPI-sopimuksesta ja äänetön `403`-konfiguraatioansa.

 |
| 3 | **Eristä eläköitynyt `public-ingress`-overlay sisäverkon K8s-pinosta** | `kubernetes/overlays/public-ingress/*`, `kubernetes/scripts/validate-manifests.sh:207-230` | Pidä `kubernetes/base/` ja `lan-nodeport/` ensiluokkaisina sisäverkon K8s-kohteina; pura eläköityneeseen `ingress-nginx`:iin ja 256 kt kattoon lukittu `public-ingress` pois CI-pakotuksesta, kunnes K8s-ingressin kontrolleri valitaan.

 | CI ei enää validoi asentamatonta kontrolleria eikä estä 10 Mt tuontia.

 |
| 4 | **Poista kuollut sovelluskoodi** | `structured-logger.ts:12-36,141-164` (`redactHeaders`), `auth.service.ts:373-375` (`sessionConfig()`), `dragSensors.ts:244-254,337-391` (saavuttamaton näppäimistö-fallback), `tasks.service.ts:399-438` (orpopalautus) | Saavuttamatonta tai vain testien kutsumaa koodia; FK-rajoite ja tilapoiston siirto estävät orvot rivit jo skeematasolla.

 | Turha lukituspolku, ylimääräinen SQL-kierros ja ylläpidettävä kuollut koodi.

 |
| 5 | **Rajoita selaindemo (`demo/`) turvalliseksi ja jäädytä ominaisuuspariteetti** | `frontend/src/demo/{ManageBoard.tsx,storage.ts,columns.ts,server.ts}` | Säilytä staattinen HTML-versio yhtenä kolmesta kohdeympäristöstä, mutta älä rakenna siihen uusia palvelinominaisuuksia — jaa vain yhteiset validointifikstuurit `boardFile.ts` ↔ `board.dto.ts`.

 | Kolmoistoteutuksen jatkuva synkronointivero.

 |
| 6 | **Päätä `viewer`-roolin ja `BL-91`:n kohtalo** | `auth-config.ts:64-75`, `roles.ts:6,62`, `docs/backlog/BL-91.md` | Säilytä `admin` vs. `member` -ero (tuonti/varmuuskopiot). Jos sisäverkon K8s-käyttö ei tarvitse lukijoita Q1–Q2 aikana, poista `viewer` ja `BL-91` nyt; jos tarvitsee, pidä rooli ja pysäköi `BL-91`.

 | Puolivalmis rooli, jolle UI näyttää `403`-virheeseen kaatuvia nappeja.

 |
| 7 | **Arvioi `aws/dev-server/` 10.1. laskutarkistuksen jälkeen** | `aws/dev-server/*` (717 riviä), `docs/AWS.md` | Joko ylennä yhdeksi viralliseksi Compose + TLS + Google -pilvipohjaksi (`BL-77`) tai poista väliaikaisena kokeiluna.

 | Ylimääräisen 468-rivisen skriptin ylläpito.

 |

---

## C. Yhdistetty koodi- ja tietoturvalöydöskatalogi

Yhdistetty luettelo kaikista konkreettisista koodi-, konfigurointi- ja luotettavuusbugeista, jotka kolmen mallin ristiinajo paljasti (yhdenkään yksittäisen mallin löytämättä kaikkia):

| Prioriteetti | Löydös ja lähdekoodi | Löytäjä(t) | Vaikutus ja korjaus |
| --- | --- | --- | --- |
| **1 · Kriittinen** | **Oletuskäynnistys avaa täydet `admin`-oikeudet koko lähiverkkoon** (`compose.yaml:78-79,131-132`, `.env.example:12`, `backend/src/main.ts:12`, `board.service.ts:23,241-246`) | Astra, Opus

 | Sama Wi-Fi-verkko voi korvata koko taulun; 11 peräkkäistä tuontia (22 pyyntöä, rate-limitin alla) tyhjentää kaikki 10 palvelinvarmuuskopiota. **Korjaus:** sido oletuksena `127.0.0.1:3000` ja dev-backend loopbackiin.

 |
| **2 · Kriittinen** | **Worktree-slottien porttiaukko vuotaa kehitysajot live-taululle** (`scripts/worktree.sh:238-247`, `main.ts:12`, `data-source.ts:45-54`, `vite.config.ts:6-11`) | DeepSeek, Astra, Opus

 | Slotti vie `BACKEND_PORT` ja `DB_EXPOSE_PORT`, mutta Nest lukee `PORT`, TypeORM `DB_PORT` ja Vite kovakoodaa `8080`. **Korjaus:** kytke `BL-93` kaikkiin kolmeen ja kiellä linkitetyn worktreen ajo ilman slottia.

 |
| **3 · Korkea** | **Monilaitteen siirron kumoutuminen *"Up"*-painikkeella** (`Board.tsx:151-167`, `useTaskMutations.ts:90-108`, `tasks.service.ts:286-319,342-352`) | Astra

 | Move-valikko pysäyttää pollauksen; *Up*-uudelleenjärjestys lähettää välimuistisarakkeen kohdesarakkeena ilman `expectedSourceStateId`-tarkistusta, vetäen toisella laitteella siirretyn kortin takaisin. **Korjaus:** lähetä `expectedSourceStateId` ja palauta `409` ristiriidassa.

 |
| **4 · Korkea** | **Vanha dump + `--clean` kaataa käynnistyksen & DR ohittaa `board_backups`-taulun** (`restore-database.sh:96-104`, `verify-disaster-recovery.sh:85-91`, `1710000002000-BoardBackups.ts:10-20`) | Astra, Opus

 | `pg_restore --clean` olemassa olevaan kantaan jättää uudemman `board_backups`-taulun jäljelle samalla kun migraatioloki palaa vanhaan versioon. **Korjaus:** palauta aina tyhjään eristettyyn kantaan ja vertaa kaikki 4 taulua DR-harjoituksessa.

 |
| **5 · Keskitaso** | **Päivityksen jälkeen uusi välilehti ajaa yhä vanhaa sovellusta** (`frontend/nginx.conf:49-56`, `smoke-test.sh:99-105`, `BL-28.md:33`) | Opus (todistettu Chromium 161:llä)

 | `index.html` lähetetään ilman `Cache-Control`-otsikkoa, joten selain käyttää vanhaa versiota ilman pyyntöä. **Korjaus:** `Cache-Control: no-cache` `location /`-lohkoon + savutestivarmistus.

 |
| **6 · Keskitaso** | **Keskeneräinen tehtäväluonnos katoaa varoituksetta** (`Modal.tsx:194,205-211`, `TaskForm.tsx:203-211,467`, `App.tsx:155-161,310-312`) | Opus

 | `Escape`, napautus dialogin ulkopuolelle tai istunnon vanheneminen pudottaa jopa 20 000 merkin tekstin kysymättä. **Korjaus:** vahvistus muokatun lomakkeen sulkemisessa + `sessionStorage`-luonnos.

 |
| **7 · Keskitaso** | **Demotilan datatuhot ja `boardFile.ts`-tyyppibugi** (`demo/storage.ts:84-109`, `demo/ManageBoard.tsx:19-37`, `demo/columns.ts:13-22`, `boardFile.ts:98,130,164-178`) | Astra, Opus

 | Pelkkä `GET` ylikirjoittaa tunnistamattoman `localStorage`-datan tyhjällä; `Reset` poistaa myös laskennan jälkeen lisätyt tehtävät; kielenvaihto muuttaa tallennetun *"Done"* → *"Valmis"*; `dueDate: ["2027-01-02"]` läpäisee selainlukijan. **Korjaus:** karanteeniavain, revisiotarkistus, vain UI-käännös ja tiukka `typeof === 'string'`.

 |
| **8 · Keskitaso** | **Puhelimen `+`-nappi, tuonnin 404-ikkuna ja `restore`-rajoitustarkistus** (`Board.tsx:294`, `useStateTabs.ts:26`, `board.service.ts:76-82,200-210`) | DeepSeek

 | Puhelimen `+` luo aina `shownStates[0]`:aan eikä näkyvään välilehteen (`tabs.currentId`); `BoardService.restore` ohittaa `checkBoard()`; avoin toinen välilehti saa `404`-virheitä tuonnin jälkeen seuraavaan 10 s polliin asti.

 |

### Vankka ydin — älä kirjoita uusiksi (3–0 yksimielisyys)

Kaikki kolme mallia vahvistivat seuraavat komponentit poikkeuksellisen laadukkaiksi ja suosittelivat pitämään ne koskemattomina:

* **`backend/src/common/request-origin.ts`:** Host-sallintalista, `Origin`-tarkistus kirjoituksissa ja non-JSON-torjunta ennen parsereita.
* **`backend/src/database/pg-client.ts` ja aikakatkaisuportaat (`data-source.ts:58-83`):** Aikakatkaistu yhteys suljetaan socket-tasolla eikä palaa pooliin kesken keskeytyneen transaktion.
* **`backend/src/board/board.service.ts:216-262`:** Lukitusjärjestys, revisiotarkistus ja vanhan taulun transaktionaalinen talletus.
* **Käsin tehty OIDC/PKCE/JWT-pino (`backend/src/auth/`):** Epäsymmetrinen algoritmilista, `issuer`/`aud`/`azp`/`nonce`-tarkistukset, yhden kerran selainsidottu state, `email_verified`-vaatimus ja `returnTo`-normalisointi.
* **Suurten 10 Mt tuontien suorituskyky ja käännösten tyyppiturva:** Pahimman sallitun 10 Mt tiedoston validointi kestää ~0,55 s ja `type Text = keyof typeof fi` estää puuttuvat käännökset käännösaikana.



---

## D. Ketteryys ja kaksikaistainen prosessi (Solo + AI-agentit)

Nykyinen hallintakoneisto on estänyt oikeita regressioita, mutta 35 % viimeisestä 100 ei-merge-commitista koskee pelkkiä dokumentteja ja hallintaskriptit (`4 529` riviä) ovat yli neljännes itse sovelluksen koosta. Kaikkien kolmen mallin parhaista ideoista muodostuu yksi selkeä, kevyt malli:

* **Säilytä (3 kovinta kaidetta):** (1) `AGENTS.md`:n tekniset tietokantainvariantit + PG 19 -integraatiotestit; (2) OpenAPI ↔ TypeScript -sopimustarkistus (`make openapi-check`) ja kovetetun kontin `compose-smoke`; (3) worktree-porttislotit (`BL-93`-korjauksella) sekä `pre-push` `merge-check`.


* **Kevennä tai pura (3 raskainta kitkaa):** (1) Poista staattisen `After`-riippuvuuden käyttö tiedostolukkona kaikille 24 parkatulle speksille — rajoita aktiivinen jono enintään 5 työhön ja vertaa tiedostopolkuja vain **työn alla olevien** haarojen kesken; (2) muuta dokumenttien tavubudjetit (`scripts/check-doc-facts.mjs`) estävistä porteista varoituksiksi, jotta uudet totuudet eivät pakota poistamaan vanhoja; (3) poista `tools/worktree-command-generator.html` ja kevennä parkattujen ideoiden 5-osainen speksipakko yhden lauseen herätteeksi ja hyväksymisehdoksi.


* **Tärkein yksittäinen työnkulun muutos — skriptipohjaiset kaksi kaistaa:**
* *Tiukka kaista* (täysi katselmointi, aktiivinen tiedostovaraus, kaikki integraatiotestit): migraatiot, backend-palvelut, `auth/`, DnD-logiikka, tuonti/tallennus, riippuvuudet, Compose/Nginx/K8s ja CI.


* *Kevyt kaista* (vihreät tarkistukset riittävät ilman speksiriviä tai erillistä review-worktreetä): dokumentit, käännökset, rajatut CSS/UI-viilaukset ja pienet tekstikorjaukset — 17 viimeisestä 29 mergestä olisi mennyt tätä kaistaa pitkin.


* *Riskin hallinta halvalla:* Polkulista elää skriptissä (ei agentin tulkinnassa), ja suojaksi lisätään **yksi oikeita kontteja vasten ajava Playwright-selaintesti** (raahaa kortti → lataa sivu uudelleen → varmista järjestys), joka paikkaa nykyisen stubattujen selaintestien sokean pisteen.





---

## E. Kolmen kohdeympäristön arkkitehtuurilinja (90 päivää)

Seuraavan 90 päivän pääkaista on **Kaista 1 (oma päivittäinen työkalu)**, mutta kolmen kohdeympäristön roolit lukitaan selkeiksi niin, etteivät ne jarruta toisiaan:

| Kohdeympäristö | 90 päivän rooli | Tekninen linjaus |
| --- | --- | --- |
| **1. Paikallinen Compose & pilvi (AWS/GCP)** | Ensisijainen arjen taulu ja tuleva julkinen HTTPS + Google OIDC -polku | Lukitse `127.0.0.1`-oletus (`BL-93`), lisää yhden komennon varmuuskopiointi/palautus (`BL-92`), testaa Google OIDC heti `localhost`:ssa (`0 €`), ja käytä `BL-77`-julkaisuharjoitukseen yhtä Compose + TLS + Google -konetta (muistaen `TRUST_PROXY=2` ja 10 Mt tuontipoikkeuksen ulommalla välityspalvelimella).

 |
| **2. Organisaation sisäverkon Kubernetes** | Ensiluokkainen intranet-kohde ja systeemirakennusalusta | Pidä `kubernetes/base/` ja `overlays/lan-nodeport/` vihreänä ja tuotantokelpoisena; korjaa palautus tyhjään kantaan ja 4 taulun DR-vertailu; irrota vanhentunut `public-ingress/` CI-esteestä kunnes ylläpidetty ingress-kontrolleri on valittu.

 |
| **3. Staattinen HTML / `localStorage` (Todoviestin)** | Kevyt yhden laitteen nollainfra-versio | Korjaa 4 dataturvabugia (karanteeni, turvallinen `Reset`, kielenvaihto, `boardFile`-tyyppi), jaa validointifikstuurit oikean backendin kanssa ja jäädytä uusien ominaisuuksien kopiointi.

 |

**Kolmen suuren jatkoaiheen ajoitus:**

* **`BL-67` (PG-istunnot):** Ei nyt — nosta tarvittaessa `SESSION_TTL_SEC` enintään 7 päivään ja korjaa lomakeluonnoksen katoaminen. Rakenna PG-taulu vasta kun useampi ihminen kirjautuu tai restartit oikeasti häiritsevät, ja sisällytä siihen silloin kevyt roolikonfiguraation tiivistetarkistus (`roles_revision`) ilman IdP-pollausta.


* **`BL-71` (Tunnisteet vs. projektit):** Spec kuvaa tarvetta vaihtaa projektien välillä — päätä ennen skeemaa, kuuluuko kortti yhteen projektiin (kevyt projektinvaihtaja) vai useaan (tagit). Siihen asti toinen Compose-projekti eri portissa antaa toisen taulun nollakoodilla.


* **`BL-44` (Monivuokralaisuus + RLS):** Pysäköi toistaiseksi — ei tarvita yhden henkilön projekteille, ja vaatii toteutuessaan myös globaalin `board_backups`-taulun, advisory-lukon ja tilakattojen tenant-rajauksen.



---

## F. Priorisoitu toimintasuunnitelma (Vaiheet 0–2)

### Vaihe 0 · Pysäytä datan menetys ja tuki todennetut bugit (Viikko 1)

1. **Ota heti käsin `pg_dump` + JSON-vienti omasta live-taulustasi** ennen ensimmäistäkään koodimuutosta.


2. **Toteuta `BL-93` kovennettuna:** Kytke worktree-slotit `PORT`-, `DB_PORT`- ja Vite-arvoihin, estä linkitetyn worktreen ajo ilman slottia ja vaihda oletussidonnaksi `127.0.0.1:3000` + loopback-backend.


3. **Toteuta `BL-92` korjatulla palautuksella:** Yhden komennon `make board-backup` ja `make board-restore`, joka palauttaa aina tyhjään eristettyyn kantaan, säilyttää `--single-transaction --exit-on-error` -suojan ja tarkistaa kaikki 4 taulua.


4. **Neljä täsmäkorjausta samassa vakautuskierrossa:**
* `Cache-Control: no-cache` `frontend/nginx.conf`:n `location /`-lohkoon + savutestivarmistus.


* Vahvistus muokatun `TaskForm`:n sulkemisessa (`Escape`/tausta) + `sessionStorage`-luonnos.


* `expectedSourceStateId` siirtopyyntöihin (`409` ristiriidassa) + `boardFile.ts`:n tiukka `typeof === 'string'` päivämäärätarkistus.


* Lisää pelkkä `LICENSE`-tiedosto julkiseen repoon.





### Vaihe 1 · 0-day-siivous ja kaksikaistainen ketteryys (Viikko 2)

1. **Migraatioiden litistys (3 → 1) ja `AGENTS.md:53` -säännön purku:** Yksi puhdas `InitialSchema`-migraatio, 4 taulun DR-vertailu (`verify-disaster-recovery.sh`) ja oman Compose-volyymin kertasiirto JSON-viennillä.


2. **Kuolleen koodin ja spekulatiivisten kenttien poisto yhdessä PR:ssä:** Poista `scopes`, `workspaceId`, `actorType: 'service'`, `OIDC_POST_LOGOUT_REDIRECT_URI`, evästenimimuuttujat (`fb_csrf` kiinteäksi), `redactHeaders`, `sessionConfig()`, saavuttamaton `dragSensors.ts`-fallback ja orpopalautus. (Sisällytä `viewer` + `BL-91` vain jos lukijoita ei tarvita sisäverkossa lähikuukausina.)


3. **K8s-`public-ingress`-eristys ja demotilan dataturva:** Irrota vanhentunut `public-ingress` CI-pakotuksesta (säilyttäen `base/` + `lan-nodeport/` vihreänä); karanteenoi tunnistamaton `localStorage`-data, suojaa `Reset` ja lopeta sarakkeiden nimien uudelleenkirjoitus kielenvaihdossa.


4. **Kaksikaistainen skriptiprosessi + 1 oikean kontin selaintesti:** Korvaa 24 speksin staattinen lukkoverkko enintään 5 aktiivisen työn jonolla, muuta tavubudjetit varoituksiksi ja lisää yksi oikeaa Compose-pinoa ajava Playwright-raahaustesti.



### Vaihe 2 · Todellinen käyttö ohjaa tuotetta (Viikot 3–12)

1. **Todista Google OIDC kerran `localhost`-osoitteella (`0 €`):** Rekisteröi `http://localhost:3100/api/auth/callback` ja testaa sallitun ja kielletyn tilin kirjautuminen oikeaa tarjoajaa vasten.


2. **Aja 7 päivän oikea puhelin- ja arkitesti (`BL-61`) ilman uusia UI-kierroksia:** Päätä kerättyjen havaintojen pohjalta, tarvitseeko puhelimen `+`-nappi kohdistaa `tabs.currentId`:hen (`C1-a`), jäävätkö välilehdet käyttöön, ja missä järjestyksessä edetään (`BL-62` työpöydän Move-valikko, `BL-64` lukutila, `BL-63` Done-arkistointi vai `BL-71` projektinvaihtaja).


3. **Tee `aws/dev-server/`-päätös 10.1. laskutarkistuksen jälkeen** (ylennys Compose-pilvipohjaksi vs. poisto).



### Pysäköity selkeillä herätteillä

| Kohteet | Milloin avataan uudelleen |
| --- | --- |
| `BL-67` (PG-istunnot) | Kun päivittäisessä kirjautumiskäytössä uudelleenkäynnistykset oikeasti haittaavat.

 |
| `BL-27`, `BL-66`, `BL-77` (julkinen netti) | Kun taulu tarvitaan kodin/sisäverkon ulkopuolelle oikealla HTTPS-nimellä.

 |
| `BL-21`, `BL-72`–`BL-75` (skaala/sivutus) | Kun arkisto ylittää 1 000 tehtävää tai aktiivitaulu 300 korttia.

 |
| `BL-71` (projektit/tagit) | Kun 2+ aktiivista projektia elää rinnakkain ja projekti vs. tagi -muoto on valittu.

 |
| `BL-44` (RLS), `BL-43` (M2M), `BL-34` (nimikaimat) | Kun mukaan tulee toinen tiimi, nimetty koneasiakas tai kaksi samannimistä käyttäjää.

 |
| `BL-68` (julkaisupaketti), `BL-69` (imaget), `BL-28`, `BL-76` | Kun sovellus päätetään julkaista ulkopuolisille tai oikea toistuva kitka vaatii kokeilua (pelkkä `LICENSE` jo Vaiheessa 0).

 |

---

Tämä kooste toimii suoraan pysyvänä master-dokumenttina (esimerkiksi `docs/audit/audit-synthesis-v4-2027-01-02.md` tai omaksi Q1-suunnittelumuistioksi) ja kattaa nyt kaikki kolmen lippulaivamallin löydökset kalibroituna sinun omiin strategisiin päätöksiisi. Jos haluat lähteä heti toteuttamaan tätä käytännössä, voidaan kirjoittaa seuraavaksi tarkka agenttiprompti **Vaiheen 0** pakettiin (`BL-93` + `BL-92` + 4 koodikorjausta) heti migraatiolitistyksen perään.