# Flowboard · Muista vähemmän, jatka helpommin

**Työpajan tulos · 1.1.2027**

Ehdotus arkkitehtuuripäätökseksi ADR 0001 ja tiekartan kokeiluiksi. Odottaa hyväksyntää.

> **Kuukauden tauon jälkeen ensimmäinen hyödyllinen teko saa olla oman työn jatkaminen. Taulun siivoaminen voi odottaa.**

## Tuotelupaus

Flowboard on henkilökohtaisen toiminnanohjauksen apuväline. Sen arvo näkyy siinä, kuinka paljon vähemmän käyttäjän täytyy muistaa, järjestellä ja tarkistaa itse.

- **Tallenna ajatus heti.** ”Osta kahvia” riittää. Luokittelu on vapaaehtoista. Tallennuksesta saa vahvistuksen ja yhteyskatkossa luonnos säilyy.
- **Tee paluusta helppo.** ”Testit läpäisty. Vertaa seuraavaksi kahta tulosta.” Näytä tulokset samassa yhteydessä. Säästä käyttäjä kirjoittamasta uudelleen tietoa, joka on jo olemassa.
- **Pyydä päätöstä kerran.** ”Otetaanko arkistoidut tehtävät mukaan vientiin?” Kerro valinnan vaikutus ja näytä esikatselu. Ilmoituksen voi kuitata menettämättä keskeneräistä päätöstä.

## Ehdotettu päätös · Erota ihmisen tehtävä koneen suorituksesta

| Vastuu | Mitä järjestelmä tietää? |
| --- | --- |
| **Flowboard** | Mitä haluan saada aikaan, mistä jatkan ja mikä odottaa minua? |
| **AI Factory** | Mitkä työvaiheet ja suoritusyritykset tarvitaan, ja mikä oli niiden tulos? |
| **Erillinen monitori** | Mitä tapahtui, miksi, missä vaiheessa ja millä kustannuksella? |

Flowboard toimii itsenäisesti. Kortin siirto Valmis-sarakkeeseen ei todista koneajon onnistumista. Automaattisesti korjaantunut virhe jää monitorin historiaan. Jos lähde ei vastaa, näytä tiedon epävarmuus ja tarkista tilanne ennen päätöstä.

Siirrä tuotteiden välillä ensin opit korttien luettavuudesta, eri näyttökoista, kosketuksesta ja saavutettavuudesta. Irrota yhteinen komponentti, kun molemmat tuotteet tarvitsevat sitä.

**Käyttäjä päättää delegoinnista.** Sanelu saa luoda luonnoksen. Koneelle lähettäminen vaatii erillisen valinnan. Henkilökohtaisten merkintöjen on pysyttävä yksityisinä. Jaetun taulun suodatin ei takaa yksityisyyttä. Palvelin tarkistaa katselun, muokkauksen, suorittamisen ja hyväksynnän erikseen. Suorittaja ei hyväksy omaa työtään.

## Tiekartta · Kolme koetta ennen ominaisuuspäätöksiä

| Koe | Ehdotettu onnistumisen mittari |
| --- | --- |
| **1. Tallenna puhelimella** | Viisi ”Osta kahvia” -kirjausta. Mediaani lisäyspainikkeesta tallennusvahvistukseen enintään 5 sekuntia. Kokeile erikseen yhteyskatkoa. |
| **2. Jatka tauon jälkeen** | Kuukauden taukoa jäljittelevällä testitaululla oikea seuraava teko löytyy 30 sekunnissa ilman opastusta tai uudelleenjärjestelyä. |
| **3. Näytä vain päätöstä vaativat asiat** | Kun ensimmäinen integraatio on nimetty, näytä 1 000 testitapahtumasta kolme avointa päätöstä. Ratkaise yksi lähteessä ja toista aineisto. Vain kaksi jää näkyviin. |

Mittaa nykyinen käyttötapa ensin. Jos se riittää, jätä uusi ominaisuus tekemättä. Muuten kokeile yhtä muutosta kahden viikon ajan. Käytä keksittyjä tietoja. Ensimmäinen integraatiokoe on vain katselua varten.

**Mitä käyttäjä saa unohtaa tai jättää tekemättä? Paljonko uutta ylläpitoa syntyy?** Jos ylläpito vie enemmän kuin ominaisuus säästää, yksinkertaista tai luovu siitä.

*Persist the knowledge! Discard the cognition.* Säilytä päätös, sen peruste ja seuraava teko.

[Flowboard v1.0.7](https://github.com/Digitanalogik/flowboard/tree/v1.0.7) · [Käyttäjäkoe BL-76](https://github.com/Digitanalogik/flowboard/blob/v1.0.7/docs/backlog/BL-76.md) · [Pienet kokeet BL-28](https://github.com/Digitanalogik/flowboard/blob/v1.0.7/docs/backlog/BL-28.md) · [Konekäyttö BL-43](https://github.com/Digitanalogik/flowboard/blob/v1.0.7/docs/backlog/BL-43.md)
