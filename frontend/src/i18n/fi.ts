/** Every text of the interface in Finnish. `Text` in `index.ts` follows it. */
export const fi = {
  // Header and sign-in
  Board: 'Taulu',
  Archive: 'Arkisto',
  Assignees: 'Tekijät',
  Workflow: 'Työnkulku',
  'Shared workspace': 'Yhteinen taulu',
  'Primary navigation': 'Päävalikko',
  'Switch to light theme': 'Vaihda vaaleaan teemaan',
  'Switch to dark theme': 'Vaihda tummaan teemaan',
  'Sign in': 'Kirjaudu',
  'Sign in to Flowboard': 'Kirjaudu Flowboardiin',
  'Use your organisation account to view and edit the shared board.':
    'Yhteinen taulu avautuu organisaatiosi tunnuksella.',
  'This account has no access to the board. Ask the person who runs Flowboard to add you, or use another account.':
    'Tällä tunnuksella ei pääse taululle. Pyydä Flowboardin ylläpitäjää lisäämään sinut tai käytä toista tunnusta.',
  'Sign in with another account': 'Kirjaudu toisella tunnuksella',
  'Sign-in was cancelled.': 'Kirjautuminen peruttiin.',
  'That account has no access to this board.':
    'Tuolla tunnuksella ei pääse tälle taululle.',
  'Sign-in failed. Please try again.':
    'Kirjautuminen epäonnistui. Yritä uudelleen.',
  'Sign out': 'Kirjaudu ulos',
  'Sign out {name}': 'Kirjaudu ulos: {name}',
  'Sign out failed. Check your connection and try again.':
    'Uloskirjautuminen epäonnistui. Tarkista yhteys ja yritä uudelleen.',
  'You do not have permission to perform that action.':
    'Sinulla ei ole oikeutta tähän toimintoon.',
  'Request failed ({status})': 'Pyyntö epäonnistui ({status})',
  Notifications: 'Ilmoitukset',
  'Close dialog': 'Sulje ikkuna',
  Cancel: 'Peruuta',
  Save: 'Tallenna',

  // Search and filters
  'Task filters': 'Tehtävien suodattimet',
  'Search title and description': 'Hae otsikosta ja kuvauksesta',
  'Search tasks…': 'Hae tehtäviä…',
  Filters: 'Suodata',
  'Filters, {count} active': 'Suodata, {count} käytössä',
  'Filter by state': 'Suodata tilan mukaan',
  'All states': 'Kaikki tilat',
  'Filter by assignee': 'Suodata tekijän mukaan',
  'All assignees': 'Kaikki tekijät',
  'Filter by priority': 'Suodata prioriteetin mukaan',
  'All priorities': 'Kaikki prioriteetit',
  'Clear filters': 'Tyhjennä suodattimet',
  '{count} shown': '{count} näkyvissä',

  // Board
  'Kanban board': 'Kanban-taulu',
  'Loading workspace…': 'Ladataan taulua…',
  'Could not load the board.': 'Taulua ei voitu ladata.',
  'Try again': 'Yritä uudelleen',
  'Could not refresh the board. Showing the last loaded tasks.':
    'Taulua ei voitu päivittää. Näkyvissä ovat viimeksi ladatut tehtävät.',
  Retry: 'Yritä uudelleen',
  'Active filters are stored in the URL. Dragging is paused until filters are cleared to keep persistent ordering unambiguous.':
    'Suodattimet ovat käytössä ja tallessa sivun osoitteessa. Raahaus toimii taas, kun tyhjennät ne.',
  'No task matches the search.': 'Haulla ei löytynyt tehtäviä.',
  Columns: 'Sarakkeet',
  Column: 'Sarake',
  'Add task': 'Lisää tehtävä',
  'Add task to {state}': 'Lisää tehtävä tilaan {state}',
  'No tasks in this state.': 'Ei tehtäviä tässä tilassa.',
  'Drop work here or create a task.': 'Pudota tehtävä tähän tai luo uusi.',
  '{count} task': '{count} tehtävä',
  '{count} tasks': '{count} tehtävää',
  LOW: 'MATALA',
  MEDIUM: 'NORMAALI',
  HIGH: 'KORKEA',
  CRITICAL: 'KRIITTINEN',
  Unassigned: 'Ei tekijää',
  'Change assignee': 'Vaihda tekijä',
  'Assignee for {title}': 'Tekijä: {title}',
  'Drag {title}': 'Raahaa {title}',
  'Move {title}': 'Siirrä {title}',
  'Assignment failed': 'Tekijän vaihto epäonnistui',

  // Moving a task
  Move: 'Siirrä',
  'Move task': 'Siirrä tehtävä',
  'Move to another state': 'Siirrä toiseen tilaan',
  'Change the order': 'Muuta järjestystä',
  'Place {index} of {count} in {state}': '{state}: paikka {index}/{count}',
  Top: 'Ylimmäksi',
  Up: 'Ylös',
  Down: 'Alas',
  Bottom: 'Alimmaksi',
  'Moved to {state}.': 'Siirretty tilaan {state}.',
  'Move failed': 'Siirto epäonnistui',
  'The board changed. Please try moving the task again.':
    'Taulu muuttui. Siirrä tehtävä uudelleen.',
  'The board changed while dragging. Please try moving the task again.':
    'Taulu muuttui raahauksen aikana. Siirrä tehtävä uudelleen.',

  // Dragging, for a screen reader
  sortable: 'järjestettävä',
  'Press Space or Enter to pick up a task. Use Up and Down to reorder, Left and Right to change column. Press Space or Enter to drop, or Escape to cancel.':
    'Poimi tehtävä välilyönnillä tai Enterillä. Nuoli ylös tai alas muuttaa järjestystä, nuoli vasemmalle tai oikealle vaihtaa saraketta. Pudota välilyönnillä tai Enterillä. Esc peruu siirron.',
  task: 'tehtävä',
  'Picked up {title}.': 'Poimittu: {title}.',
  '{state}, position {index}.': '{state}, paikka {index}.',
  'Outside a drop target. Release to cancel.':
    'Tähän ei voi pudottaa. Siirto peruuntuu, jos päästät irti.',
  'Drag ended.': 'Raahaus päättyi.',
  'Move canceled. The task was not moved.':
    'Siirto peruttiin. Tehtävä on entisellä paikallaan.',
  'The board changed. Move canceled.': 'Taulu muuttui. Siirto peruttiin.',

  // Task form
  'Create task': 'Luo tehtävä',
  'Edit task': 'Muokkaa tehtävää',
  Title: 'Otsikko',
  Description: 'Kuvaus',
  'Workflow state': 'Tila',
  Assignee: 'Tekijä',
  Priority: 'Prioriteetti',
  'Due date': 'Määräpäivä',
  'Title is required.': 'Kirjoita otsikko.',
  'Save changes': 'Tallenna',
  'Saving…': 'Tallennetaan…',
  'Saving failed': 'Tallennus epäonnistui',
  'Action failed': 'Toiminto epäonnistui',
  'Archive|verb': 'Arkistoi',
  'Archive task': 'Arkistoi tehtävä',
  'Archive this task? You can restore it later.':
    'Arkistoidaanko tehtävä? Voit palauttaa sen myöhemmin.',
  'Delete permanently': 'Poista pysyvästi',
  'Delete task permanently': 'Poista tehtävä pysyvästi',
  'Permanently delete this task? This cannot be undone.':
    'Poistetaanko tehtävä pysyvästi? Poistoa ei voi perua.',
  'Task created.': 'Tehtävä luotu.',
  'Task updated.': 'Tehtävä tallennettu.',
  'Task moved to Archive.': 'Tehtävä siirretty arkistoon.',
  'Task permanently deleted.': 'Tehtävä poistettu pysyvästi.',

  // Task form, when the task changed somewhere else
  'This task was updated elsewhere': 'Tehtävä on muuttunut muualla',
  'Latest v{latest} · Your draft is based on v{base}':
    'Uusin on v{latest} · Luonnoksesi pohja on v{base}',
  'Your draft has been preserved. Review the latest changes below, then keep your edits on top of the latest version or load the latest version.':
    'Luonnoksesi on tallessa. Katso alta, mikä on muuttunut. Pidä sitten omat muutoksesi tai lataa uusin versio.',
  'This task was archived in another session.': 'Tehtävä arkistoitiin muualla.',
  '(also edited in your draft)': '(muutit tätä myös itse)',
  'View full server description': 'Näytä tallennettu kuvaus kokonaan',
  'Keep my edits': 'Pidä omat muutokseni',
  'Load latest version': 'Lataa uusin versio',
  '(empty)': '(tyhjä)',
  None: 'Ei asetettu',
  'Unknown state': 'Tuntematon tila',
  Assigned: 'Tuntematon tekijä',
  Status: 'Tilanne',
  Active: 'Aktiivinen',
  Archived: 'Arkistoitu',

  // Assignees
  'Manage assignees': 'Tekijät',
  'People can own one or more tasks. Removing a person safely leaves their tasks unassigned.':
    'Tekijällä voi olla monta tehtävää. Jos poistat tekijän, hänen tehtävänsä jäävät taululle ilman tekijää.',
  'New assignee name': 'Uuden tekijän nimi',
  'Full name': 'Nimi',
  'Avatar color': 'Väri',
  'Add person': 'Lisää tekijä',
  'No assignees yet.': 'Ei vielä tekijöitä.',
  'Name for {name}': 'Nimi: {name}',
  'Color for {name}': 'Väri: {name}',
  'Delete {name}': 'Poista {name}',
  'Assignee created.': 'Tekijä lisätty.',
  'Assignee updated.': 'Tekijä tallennettu.',
  'Assignee deleted; their tasks are now unassigned.':
    'Tekijä poistettu. Hänen tehtävillään ei ole nyt tekijää.',
  'Operation failed': 'Toiminto epäonnistui',
  'Delete assignee': 'Poista tekijä',
  'Delete {name}?': 'Poistetaanko {name}?',
  'Checking active and archived task counts…':
    'Lasketaan aktiivisia ja arkistoituja tehtäviä…',
  'Task counts are still loading, so the number of affected active and archived tasks is not known yet.':
    'Tehtäviä lasketaan vielä, joten ei ole tiedossa, monta jää ilman tekijää.',
  'Task counts could not be loaded, so the number of affected active and archived tasks is unknown.':
    'Tehtäviä ei voitu laskea, joten ei ole tiedossa, monta jää ilman tekijää.',
  '{count} assigned task will become Unassigned.':
    '{count} tehtävä jää ilman tekijää.',
  '{count} assigned tasks will become Unassigned.':
    '{count} tehtävää jää ilman tekijää.',
  'No archived tasks are assigned to them.':
    'Arkistossa hänellä ei ole tehtäviä.',
  '{count} archived task will also become Unassigned.':
    'Myös {count} arkistoitu tehtävä jää ilman tekijää.',
  '{count} archived tasks will also become Unassigned.':
    'Myös {count} arkistoitua tehtävää jää ilman tekijää.',

  // Workflow
  'Manage workflow': 'Työnkulku',
  'Columns keep this order after refresh. Tasks are never silently deleted with a column.':
    'Sarakkeet pysyvät tässä järjestyksessä. Tehtävät eivät koskaan katoa sarakkeen mukana.',
  'New workflow state name': 'Uuden tilan nimi',
  'State name': 'Tilan nimi',
  'State color': 'Tilan väri',
  'Mark as completion column': 'Merkitse valmiiden sarakkeeksi',
  'Completion column': 'Valmiiden sarake',
  'Add state': 'Lisää tila',
  'Move {name} left': 'Siirrä {name} vasemmalle',
  'Move {name} right': 'Siirrä {name} oikealle',
  'Workflow state created.': 'Tila lisätty.',
  'Workflow state updated.': 'Tila tallennettu.',
  'Workflow state deleted safely.': 'Tila poistettu.',
  'The final workflow state cannot be deleted.':
    'Viimeistä tilaa ei voi poistaa.',
  'This is the only remaining workflow state, so it cannot be deleted.':
    'Tämä on ainoa tila, joten sitä ei voi poistaa.',
  'Delete state': 'Poista tila',
  'Delete workflow state': 'Poista tila',
  'Delete the empty “{name}” state?': 'Poistetaanko tyhjä tila ”{name}”?',
  'Checking active and archived task counts before deleting “{name}”…':
    'Lasketaan tehtävät ennen kuin tila ”{name}” poistetaan…',
  'Refreshing active and archived task counts…':
    'Lasketaan aktiivisia ja arkistoituja tehtäviä uudelleen…',
  'Move tasks before deleting “{name}”':
    'Siirrä tehtävät ennen kuin poistat tilan ”{name}”',
  'Move {count} active task(s) before deleting “{name}”':
    'Siirrä aktiiviset tehtävät ({count}) ennen kuin poistat tilan ”{name}”',
  'Move {count} archived task(s) before deleting “{name}”':
    'Siirrä arkistoidut tehtävät ({count}) ennen kuin poistat tilan ”{name}”',
  'Task counts are still loading, so this state cannot be confirmed empty yet.':
    'Tehtäviä lasketaan vielä, joten ei ole varmaa, onko tila tyhjä.',
  'Task counts could not be loaded, so this state cannot be confirmed empty.':
    'Tehtäviä ei voitu laskea, joten ei ole varmaa, onko tila tyhjä.',
  'No archived tasks are affected.': 'Arkistossa ei ole tämän tilan tehtäviä.',
  '{count} archived task(s) will also be moved to the destination state.':
    'Myös arkistoidut tehtävät ({count}) siirtyvät kohdetilaan.',
  'This state has no active tasks; its archived tasks move to the destination state.':
    'Tilassa ei ole aktiivisia tehtäviä. Sen arkistoidut tehtävät siirtyvät kohdetilaan.',
  'Choose task destination': 'Valitse, minne tehtävät siirtyvät',
  'Destination state': 'Kohdetila',
  'Choose a destination…': 'Valitse kohdetila…',
  'Choose a destination column before deleting.':
    'Valitse ensin, mihin tilaan tehtävät siirtyvät.',
  'Move tasks & delete': 'Siirrä tehtävät ja poista',

  // Archive
  'Archived work is kept safely until you restore or permanently delete it.':
    'Arkistoidut tehtävät ovat tallessa, kunnes palautat tai poistat ne.',
  'Search archived tasks': 'Hae arkistoituja tehtäviä',
  'Search archive…': 'Hae arkistosta…',
  'Loading archive…': 'Ladataan arkistoa…',
  'No archived tasks match.': 'Haulla ei löytynyt tehtäviä.',
  'Try another search phrase.': 'Kokeile toista hakusanaa.',
  'The archive is empty.': 'Arkisto on tyhjä.',
  'Tasks you archive from the board will appear here.':
    'Taululta arkistoimasi tehtävät näkyvät täällä.',
  'State:': 'Tila:',
  'Assignee:': 'Tekijä:',
  'Archived:': 'Arkistoitu:',
  Restore: 'Palauta',
  'Delete forever': 'Poista pysyvästi',
  'Delete archived task': 'Poista arkistoitu tehtävä',
  'Permanently delete “{title}”? This cannot be undone.':
    'Poistetaanko ”{title}” pysyvästi? Poistoa ei voi perua.',
  'Task restored to the board.': 'Tehtävä palautettu taululle.',
  'Restore failed': 'Palautus epäonnistui',
  'Archived task permanently deleted.': 'Tehtävä poistettu pysyvästi.',
  'Delete failed': 'Poisto epäonnistui',

  // `src/demo`: the first columns
  ToDo: 'To Do',
  'In Progress': 'Käynnissä',
  Testing: 'Testaus',
  Done: 'Valmis',

  // `src/demo`: the bar
  'Your tasks stay in this browser.': 'Tehtäväsi pysyvät tässä selaimessa.',
  'This browser does not keep your tasks.':
    'Tämä selain ei säilytä tehtäviäsi.',
  Install: 'Asenna',

  // Manage board
  Manage: 'Hallinta',
  'Manage board': 'Taulun hallinta',
  Language: 'Kieli',
  'This changes the board for everybody. The server keeps a copy until 10 more boards have been replaced, and you can bring it back here.':
    'Taulu vaihtuu kaikilta käyttäjiltä. Palvelin säilyttää nykyisestä kopion, kunnes 10 muuta taulua on korvattu, ja voit palauttaa sen täältä.',
  'The board has changed. Replace it anyway?':
    'Taulu on muuttunut. Korvataanko se silti?',
  'Board {number}, replaced {time}, has {tasks}, {columns} and {people}.':
    'Taulussa nro {number}, joka korvattiin {time}, on {tasks}, {columns} ja {people}.',
  'Brings back a board that was replaced. The server keeps the 10 latest, so a task deleted since can still be in one.':
    'Palauttaa korvatun taulun. Palvelin säilyttää 10 viimeisintä, joten niissä voi olla myös sen jälkeen poistettuja tehtäviä.',
  'Loading the replaced boards…': 'Ladataan korvattuja tauluja…',
  'The replaced boards could not be loaded.':
    'Korvattuja tauluja ei voitu ladata.',
  'Bring back': 'Palauta',
  'Exported {name}. It is larger than 10 MB, so no board can import it.':
    'Viety tiedostoon {name}. Se on yli 10 megatavua, joten sitä ei voi tuoda mihinkään tauluun.',
  'The export failed.': 'Vienti epäonnistui.',
  'The board was replaced.': 'Taulu vaihdettu.',
  'The server did not confirm the import. Check the board before you try again.':
    'Palvelin ei vahvistanut tuontia. Tarkista taulu, ennen kuin yrität uudelleen.',
  'Every task, person and column in one file.':
    'Kaikki tehtävät, tekijät ja sarakkeet yhdessä tiedostossa.',
  'Export JSON': 'Vie JSON',
  'Exported {name}.': 'Taulu on tiedostossa {name}.',
  'Replaces this board with the one in a file.':
    'Korvaa tämän taulun tiedostossa olevalla taululla.',
  'Import JSON': 'Tuo JSON',
  'Board file': 'Taulun tiedosto',
  'Deletes every task, also from the archive. Columns and people stay.':
    'Poistaa kaikki tehtävät, myös arkistosta. Sarakkeet ja tekijät säilyvät.',
  Reset: 'Tyhjennä',
  'Delete {tasks}?': 'Poistetaanko {tasks}?',
  'The board and the archive become empty. Export the board first if you may need the tasks again.':
    'Taulu ja arkisto tyhjenevät. Vie taulu ensin tiedostoon, jos voit vielä tarvita tehtäviä.',
  'Delete tasks': 'Poista tehtävät',
  'Keep my tasks': 'Pidä tehtävät',
  'Replace this board?': 'Korvataanko tämä taulu?',
  'The file has {tasks}, {columns} and {people}.':
    'Tiedostossa on {tasks}, {columns} ja {people}.',
  '{count} column': '{count} sarake',
  '{count} columns': '{count} saraketta',
  '{count} person': '{count} tekijä',
  '{count} people': '{count} tekijää',
  'What is on this board now is deleted.':
    'Nykyisen taulun sisältö poistetaan.',
  'What is on this board now is deleted, also its {tasks}.':
    'Nykyisen taulun sisältö poistetaan, myös sen {tasks}.',
  Replace: 'Korvaa',
  'Keep this board': 'Pidä tämä taulu',

  // A file that cannot be imported
  'Nothing was imported.': 'Mitään ei tuotu.',
  'The file is too large.': 'Tiedosto on liian suuri.',
  'This browser has no room for the board.':
    'Taulu ei mahdu tämän selaimen muistiin.',
  'The file is not JSON.': 'Tiedosto ei ole JSON-muodossa.',
  'The file is not an exported board.': 'Tiedostossa ei ole taulua.',
  'The file comes from a newer version. Reload this page.':
    'Tiedosto on uudemmasta versiosta. Lataa tämä sivu uudelleen.',
  'The list "{list}" is missing.': 'Lista ”{list}” puuttuu.',
  '{place} is missing or has a wrong value.':
    '{place} puuttuu tai sen arvo on väärä.',
  '{place} is not unique.': '{place} on kahdella rivillä.',
  '{place} is not a column in the file.':
    '{place}: tiedostossa ei ole tätä saraketta.',
  '{place} is nobody in the file.': '{place}: tiedostossa ei ole tätä tekijää.',
  'A board has 1 to {max} columns.': 'Taulussa on 1–{max} saraketta.',
  'Two columns have the same name.': 'Kahdella sarakkeella on sama nimi.',
  '"{state}" has more than {max} tasks.':
    'Sarakkeessa ”{state}” on yli {max} tehtävää.',

  // A change that the board refuses, here or on the server
  'The title must have 1 to {max} characters':
    'Otsikossa pitää olla 1–{max} merkkiä',
  'The name must have 1 to {max} characters':
    'Nimessä pitää olla 1–{max} merkkiä',
  'Task not found': 'Tehtävää ei löydy',
  'Assignee not found': 'Tekijää ei löydy',
  'Assignee does not exist': 'Tekijää ei ole enää',
  'Workflow state not found': 'Tilaa ei löydy',
  'Workflow state does not exist': 'Tilaa ei ole enää',
  'Destination workflow state does not exist': 'Kohdetilaa ei ole enää',
  'Destination state must differ from source':
    'Kohdetilan pitää olla jokin toinen tila',
  'This state contains active tasks; a destination state is required':
    'Tilassa on aktiivisia tehtäviä. Valitse niille kohdetila',
  'A workflow state with this name already exists':
    'Tämänniminen tila on jo olemassa',
  'A workflow state cannot hold more than {max} active tasks':
    'Yhteen tilaan mahtuu enintään {max} aktiivista tehtävää',
  'A workspace cannot have more than {max} workflow states':
    'Taululla voi olla enintään {max} tilaa',
  'The columns changed. Please try again.':
    'Sarakkeet muuttuivat. Yritä uudelleen.',
  'Archived tasks cannot be updated': 'Arkistoitua tehtävää ei voi muokata',
  'Archived tasks cannot be moved': 'Arkistoitua tehtävää ei voi siirtää',
  'This task was updated by another session. Review the latest changes before saving.':
    'Tehtävä on muuttunut muualla. Katso muutokset ennen tallennusta.',
  'This browser has no room left, so the change was not saved.':
    'Selaimen muisti on täynnä, joten muutos ei tallentunut.',
};
