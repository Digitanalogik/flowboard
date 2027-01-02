/**
 * What only the backend says. `fi.ts` has the answers that the browser version
 * gives too, and a test finds a message that neither of them has.
 */
export const fiServer: Record<string, string> = {
  'The database is busy; please retry':
    'Tietokanta on varattu. Yritä uudelleen.',
  'The database connection was lost; reload the board to see what was saved':
    'Yhteys tietokantaan katkesi. Lataa taulu uudelleen, niin näet, mitä tallentui.',
  'Internal server error': 'Palvelimella tapahtui virhe.',
  'Too Many Requests': 'Liian monta pyyntöä. Odota hetki.',
  'Authentication required': 'Kirjaudu ensin.',
  'Concurrent modification conflict; please retry':
    'Joku muu muutti samaa asiaa. Yritä uudelleen.',
  'Task state changed concurrently; please retry':
    'Joku muu siirsi tehtävää. Yritä uudelleen.',
  'Task ordering conflict; please retry':
    'Joku muu muutti järjestystä. Yritä uudelleen.',
  'Workflow state ordering conflict; please retry':
    'Joku muu muutti sarakkeiden järjestystä. Yritä uudelleen.',
  'Resource conflict': 'Muutos on ristiriidassa toisen muutoksen kanssa.',
  'Resource cannot be deleted because it is still referenced':
    'Poisto ei onnistu, koska jokin käyttää tätä vielä.',
  'Referenced resource does not exist': 'Jotain valitsemaasi ei ole enää.',
  'Invalid value violates database constraint': 'Jokin arvo on väärä.',
  'Text contains characters the database cannot store':
    'Tekstissä on merkkejä, joita ei voi tallentaa.',
  'The final workflow state cannot be deleted':
    'Viimeistä tilaa ei voi poistaa.',
  'No workflow state is available for restore':
    'Tehtävää ei voi palauttaa, koska tiloja ei ole.',
  'stateIds must contain every workflow state exactly once':
    'Sarakkeet muuttuivat. Yritä uudelleen.',
  'targetIndex is outside the destination column':
    'Taulu muuttui. Siirrä tehtävä uudelleen.',
  'Two columns have the same name': 'Kahdella sarakkeella on sama nimi.',
  'The board has changed. Look at it again before you replace it.':
    'Taulu on muuttunut. Katso se uudelleen ennen kuin korvaat sen.',
  'Saved board not found': 'Talletettua taulua ei ole enää.',
  'Sign-in failed': 'Kirjautuminen epäonnistui.',
  'Sign-in is not available': 'Kirjautuminen ei ole käytettävissä.',
  'Sign-in is not configured': 'Kirjautumista ei ole otettu käyttöön.',
  'Flowboard is not set up for this address. Whoever runs it must add the address to CORS_ORIGINS and restart it.':
    'Flowboard ei ole käytössä tässä osoitteessa. Ylläpitäjän pitää lisätä osoite asetukseen CORS_ORIGINS ja käynnistää Flowboard uudelleen.',
  'Flowboard does not accept changes from this address. Whoever runs it must add the address to CORS_ORIGINS and restart it.':
    'Flowboard ei ota vastaan muutoksia tästä osoitteesta. Ylläpitäjän pitää lisätä osoite asetukseen CORS_ORIGINS ja käynnistää Flowboard uudelleen.',
};
