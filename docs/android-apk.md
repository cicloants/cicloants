# App Android (Capacitor)

La PWA funziona nel browser, ma **nel browser il GPS si ferma a schermo spento**: Android congela le pagine web in background. L'app Android serve soprattutto a registrare le uscite anche con lo schermo spento, tramite un **servizio in primo piano** con la notifica fissa "CicloAnts sta registrando la tua uscita".

## Installare

1. Dal telefono apri **https://github.com/cicloants/cicloants/releases/latest**
2. Scarica **CicloAnts.apk** e aprilo. La prima volta Android chiede di consentire l'installazione da browser o file manager.
3. Al primo **Pedala** concedi la posizione ("Mentre usi l'app") e le notifiche.
4. Se il telefono interrompe la registrazione a schermo spento: *Impostazioni → App → CicloAnts → Batteria → Senza restrizioni*. Alcune marche (Xiaomi, Huawei, Samsung) sono particolarmente aggressive: vedi [dontkillmyapp.com](https://dontkillmyapp.com/).

Per **aggiornare** basta scaricare e installare di nuovo l'APK: si installa sopra la versione precedente e le uscite salvate restano, perché ogni build è firmata con la stessa chiave.

Chi vuole provare ogni modifica trova l'APK di sviluppo (**CicloAnts-dev.apk**) in https://github.com/cicloants/cicloants/releases/tag/dev.

Gli APK sono build *debug*: puoi ispezionare la WebView da Chrome sul computer (`chrome://inspect`) con il telefono collegato via USB.

## Come viene costruito

A ogni push su `main`, il job `android` di [`.github/workflows/ci-deploy.yml`](../.github/workflows/ci-deploy.yml):

1. prende la PWA compilata (`apps/web/dist`);
2. `npx cap sync android` la copia nel progetto nativo `apps/web/android`;
3. `./gradlew assembleDebug`, con `VERSION_CODE` = numero dell'esecuzione;
4. pubblica `CicloAnts-dev.apk` nella release `dev`, ricreata a ogni build.

### Versioni principali

Le versioni principali **non** escono a ogni push. Si pubblicano a mano con il workflow [`release.yml`](../.github/workflows/release.yml) (*Actions → Pubblica versione → Run workflow*, anche dal telefono), indicando il numero (es. `1.1`) e cosa cambia (`" / "` per andare a capo). Oppure da terminale:

```bash
gh workflow run release.yml -R cicloants/cicloants -f versione=1.1 -f note="Prima riga / seconda riga"
```

Il workflow non ricompila: prende l'APK della release `dev` attuale, cioè quello già provato, e lo pubblica come release `v1.1` con titolo `CicloAnts 1.1 (build N)`, segnata come *latest*. Il sito e il pulsante "Scarica l'app Android" puntano a `releases/latest`.

### Firma

Android aggiorna un'app solo se il nuovo APK ha **la stessa firma**. La chiave:

- è stata generata una volta, ed è conservata **fuori dal repository** (`~/.config/cicloants/cicloants-android.jks` e relativa password sul computer di sviluppo: tienine una copia di sicurezza);
- arriva alla CI dai secret del repository: `ANDROID_KEYSTORE_BASE64` (il file `.jks` in base64) e `ANDROID_KEYSTORE_PASSWORD`.

Senza i secret la CI produce comunque un APK, firmato con una chiave temporanea: funziona, ma ogni aggiornamento richiede di disinstallare (perdendo le uscite salvate sul telefono).

Per caricare i secret:

```bash
base64 -w0 ~/.config/cicloants/cicloants-android.jks | gh secret set ANDROID_KEYSTORE_BASE64 -R cicloants/cicloants
gh secret set ANDROID_KEYSTORE_PASSWORD -R cicloants/cicloants < ~/.config/cicloants/cicloants-android.password
```

## Compilare in locale (facoltativo)

Requisiti: Android Studio (SDK Android + Java 17).

```bash
npm run android:sync          # build PWA + copia nel progetto Android
cd apps/web && npx cap open android
```

## Parti native rilevanti

- `capacitor.config.ts` → `android.useLegacyBridge: true`, richiesto dal plugin: senza, Android interrompe gli aggiornamenti di posizione dopo ~5 minuti in background.
- Permessi (uniti dal plugin): posizione precisa, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION` (Android 14+), `POST_NOTIFICATIONS` (Android 13+, richiesto all'avvio della registrazione).
- `res/drawable/ic_tracking.xml` → icona monocromatica della notifica. Con un'icona raster, secondo la documentazione del plugin, la notifica si comporta in modo anomalo.
- `apps/web/src/services/geoSource.ts` → sceglie il GPS nativo in background (app) o `navigator.geolocation` (browser).

## Avviso di aggiornamento

All'apertura (e quando torna in primo piano, al massimo ogni 10 minuti) l'app legge dalla API di GitHub il titolo di una release, che contiene `(build N)`. Se N è maggiore del `versionCode` installato, propone di scaricare il nuovo APK. Quale release dipende da **Profilo → App → Avvisami degli aggiornamenti**:

- **Solo versioni principali** (predefinito): la release *latest*; la finestra mostra anche le note "cosa cambia", cioè il corpo della release fino alla riga `---`;
- **Ogni modifica (sviluppo)**: la release `dev`.

Tutti gli APK hanno la stessa firma e numeri di build crescenti, quindi si cambia canale senza disinstallare. Da Profilo → App si può anche controllare a mano. Il formato del titolo è fissato in `.github/workflows/ci-deploy.yml` e `release.yml`: se cambia, l'avviso smette di funzionare.

## Batteria

- **Schermo**: è la voce che consuma di più. Nelle uscite libere l'app lo lascia spegnere (la registrazione continua lo stesso); lo tiene acceso solo quando navighi un percorso. Si può cambiare in Profilo → *Schermo in Pedala*.
- **A schermo spento** l'app registra solo la traccia: mappa, numeri e controlli di rete si fermano e riprendono quando riaccendi lo schermo.
- La traccia in corso viene salvata ogni 20 secondi e appena lo schermo si spegne, così un'eventuale chiusura forzata non fa perdere l'uscita.
- Da fermi (semaforo) la mappa non si muove inseguendo il "tremolio" del GPS.
- Il GPS resta comunque acceso per tutta l'uscita: è il prezzo della registrazione.
