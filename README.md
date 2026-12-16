# Creste — riconoscimento cime (Piemonte e Valle d'Aosta)

Web app (PWA) che riconosce le montagne inquadrate con la fotocamera, con lo stesso
principio di PeakVisor: niente intelligenza artificiale sull'immagine, ma **geometria**.

1. **Posizione:** GPS (oppure un punto scelto sulla mappa).
2. **Terreno:** modello digitale del terreno (tile Terrarium, AWS Open Data) a 4 livelli di dettaglio:
   - z12, circa 27 m/pixel, entro 12 km;
   - z10, circa 108 m, entro 50 km;
   - z9 entro 120 km;
   - z8 fino a 250 km.
3. **Orizzonte:** da dove sei partono 3600 raggi (uno ogni 0,1°). Lungo ognuno si calcola l'angolo di
   elevazione del terreno (poi il profilo si rifinisce: 0,025° e terreno Mapterhorn da 7 a 54 m/pixel, scaricato solo
   dove passano le creste), tenendo conto della **curvatura terrestre e della rifrazione** (k = 0,13).
   Il massimo è la linea del cielo. I tratti visibili che "culminano" sono le **creste** intermedie.
4. **Cime:** per ogni vetta presa da OpenStreetMap si controlla la linea di vista. È visibile
   solo se nessun terreno in mezzo la copre.
5. **AR:** la bussola, il giroscopio e il campo visivo della fotocamera proiettano creste ed etichette
   sull'immagine. Il tasto **Allinea** individua la linea cielo/montagna nel fotogramma e
   cerca la correzione di bussola e inclinazione che la sovrappone all'orizzonte calcolato.
   Le montagne restano bloccate sulla loro direzione: col dito si corregge solo l'altezza
   dell'orizzonte (massimo 4°). **Ricentra** rilegge bussola e GPS da capo.
   Lo zoom ingrandisce solo il disegno delle montagne, non l'immagine della fotocamera.
6. **Sole:** la traiettoria del giorno è disegnata nel cielo. Gli orari si calcolano nel telefono (anche
   senza rete) e tengono conto del profilo delle montagne: dicono quando il sole spunta e sparisce
   davvero da dove sei. Si può scegliere un altro giorno e un'altra ora.
7. **Scheda vetta:** modello 3D realistico (WebGL2) con rilievi ufficiali, foto aeree, ombre,
   foschia e il paesaggio attorno fino a 20 km; testi e foto da Wikipedia, prominenza e
   isolamento da Wikidata. Ciò che si apre una volta resta nel telefono.

## Struttura

```
index.html, css/app.css      interfaccia
js/app.js                    stato, viste, GPS, ricentra, ricerca di una vetta
js/ui.js                     piccoli strumenti condivisi (avvisi, numeri, direzioni)
js/vette.js                  elenco delle vette vicine e ricerca per nome
js/scheda.js                 scheda di una vetta
js/info.js                   testi, foto e dati da Wikipedia e Wikidata
js/relief.js                 modello 3D della vetta (WebGL2)
js/sun.js                    posizione del sole e orari (puro, testabile in Node)
js/sole.js                   scheda del sole
js/zone.js                   mappa con il cerchio fisso e zone scaricate
js/geo.js                    geometria (distanze, azimut, tile, curvatura)
js/dem.js                    tile del terreno: decodifica e campionamento multi-zoom
js/horizon-core.js           motore: orizzonte, creste, visibilità cime (puro, testabile in Node)
js/horizon.worker.js         Web Worker: carica i tile (cache/rete) e lancia il motore
js/peaks.js                  cime OSM via Overpass + 10 grandi cime sempre considerate
js/packs.js                  zone offline (raggio a scelta fino a 40 km)
js/sensors.js                fotocamera, GPS, orientamento -> base della camera
js/ar.js                     vista AR + allineamento automatico
js/render.js                 disegno di creste ed etichette (condiviso)
sw.js                        service worker (app usabile offline)
vendor/, fonts/              MapLibre e font in locale (niente CDN)
```

Nessuna build e nessun framework: si carica così com'è.

## Pubblicazione

Fotocamera, sensori e service worker funzionano **solo in HTTPS** (o su `localhost`).

- **Vercel:** `npx vercel` dentro la cartella (Framework: Other, nessun build command, output = cartella principale), poi `npx vercel --prod`. Oppure carica la cartella su GitHub e importala da vercel.com/new. `vercel.json` è già pronto (service worker sempre aggiornato, permessi per fotocamera e sensori).
- **Hostinger:** carica il contenuto della cartella via FTP, per esempio in un sottodominio
  `creste.tuodominio.it` con SSL attivo. Apri il sito dal telefono e scegli "Aggiungi a
  schermata Home".
- **In locale:** `npx serve .` e poi apri `http://localhost:3000`. Si prova anche
  dal PC: Zone, sposta la mappa, "Guarda le montagne da qui".

Il service worker usa la rete quando c'è (ogni deploy arriva subito) e la copia salvata quando sei offline: non serve cambiare versioni a mano.

## Uso offline (bivacco)

- **Prima di partire, con il Wi-Fi:** apri **Zone**. Il cerchio è fisso al centro: sposta la mappa
  sotto (o cerca un posto) e zooma per allargare o stringere l'area, poi premi **Scarica vette**.
  Con 12 km di raggio sono circa 17 MB, con 40 km (il massimo) circa 42 MB. Dentro il cerchio il
  terreno è dettagliato; più lontano, fino a 250 km, a grana via via più grossa.
  Si preparano anche le schede delle 15 vette più alte della zona.
- **In montagna:** anche senza campo, GPS e sensori funzionano. L'app usa solo i dati salvati.
- Le "10 grandi cime" (Monte Bianco, Monte Rosa, Lyskamm, Cervino, Grandes Jorasses,
  Gran Paradiso, Ortles, Monviso, Adamello, Marmolada) sono sempre in lista. Compaiono quando
  il terreno dice che sono visibili da dove sei.

## Calibrazione

- **Campo visivo:** angolo del lato lungo del sensore. Di solito 63–70° per la camera principale
  (non la grandangolare). Se le etichette sono troppo "strette" o "larghe" rispetto alle cime,
  regola questo valore.
- **Declinazione magnetica:** circa +3° in Piemonte, già impostata e non modificabile.
- **Bussola imprecisa:** fai un "8" con il telefono, premi **Ricentra**; se non basta,
  inquadra un orizzonte netto e usa **Allinea alla linea del cielo** in "Regola la vista".

## Limiti noti

- La bussola dei telefoni sbaglia spesso di 5–15°. Per questo esistono Ricentra e Allinea. L'allineamento automatico è volutamente semplice: dà il meglio con un cielo pulito
  e un orizzonte netto, peggio con nuvole basse, nebbia o neve contro un cielo chiaro.
- Sulle cime molto ripide i dati del terreno sono smussati e più bassi del vero (Monviso circa 100 m):
  vale solo per il profilo di massima, che compare per primo o quando manca la rete e il terreno fine non è salvato.
- Il terreno fine pesa fino a circa 14 MB per panorama. Con una zona si salva quello visto dal centro e da tre
  punti attorno; altrove, senza rete, il profilo resta più morbido.
- Il modello 3D scarica circa 5–9 MB per vetta la prima volta. Con una zona si salvano quelli delle 3
  vette più alte; le altre, senza rete, si vedono con un terreno più grossolano e colori naturali.
- Le foto del modello 3D sono prese dall'alto: sulle pareti verticali il dettaglio della roccia è in
  parte ricostruito. La neve è quella del giorno della foto.
- Gli edifici e gli alberi vicini non sono nel modello del terreno.
- Le quote e la qualità delle cime dipendono da OpenStreetMap.
- iOS: i permessi dei sensori vengono chiesti al tocco di "Inizia". Su iPhone l'app installata
  dalla schermata Home a volte va riaperta dopo aver concesso i permessi.

## Dati e licenze

- **Terreno:** Terrain Tiles su AWS Open Data (Mapzen). Fonti: SRTM, EU-DEM e altre (vedi la
  documentazione di `tilezen/joerd`).
- **Terreno del modello 3D e del profilo fine:** © Mapterhorn (mapterhorn.com/attribution). In Valle d'Aosta DTM a 2 m della
  Regione Autonoma Valle d'Aosta, in Piemonte DTM a 5 m (ICE 2009-2011) della Regione Piemonte, CC BY 4.0.
- **Immagini del modello 3D:** swisstopo SWISSIMAGE (Valle d'Aosta e Svizzera), IGN (Francia), Esri World
  Imagery (altrove, secondo le condizioni d'uso di Esri), Sentinel-2 cloudless 2024 di EOX (CC BY-NC-SA 4.0,
  solo usi non commerciali).
- **Cime:** © OpenStreetMap contributors, licenza ODbL. L'attribuzione è obbligatoria e si trova
  già nell'app, in "Zone scaricate".
- **Testi e foto delle schede:** Wikipedia in italiano (CC BY-SA), Wikimedia Commons (licenza di ogni
  foto nella sua pagina), Wikidata (CC0).
- **Mappa:** stile nostro (`js/mappa.js`) disegnato con MapLibre GL JS (BSD-3). Dati OpenStreetMap (ODbL) serviti da
  OpenFreeMap con schema © OpenMapTiles, rilievo © Mapterhorn. Nessuna chiave; serve la rete.
- **Overpass API:** servizio gratuito e condiviso. Va bene per scaricare le zone, non per
  interrogarlo di continuo.
