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
   elevazione del terreno, tenendo conto della **curvatura terrestre e della rifrazione** (k = 0,13).
   Il massimo è la linea del cielo. I tratti visibili che "culminano" sono le **creste** intermedie.
4. **Cime:** per ogni vetta presa da OpenStreetMap si controlla la linea di vista. È visibile
   solo se nessun terreno in mezzo la copre.
5. **AR:** la bussola, il giroscopio e il campo visivo della fotocamera proiettano creste ed etichette
   sull'immagine. Il tasto **Allinea** individua la linea cielo/montagna nel fotogramma e
   cerca la correzione di bussola e inclinazione che la sovrappone all'orizzonte calcolato.
   Con un dito si rifinisce a mano.

## Struttura

```
index.html, css/app.css      interfaccia
js/app.js                    stato, viste, GPS, mappa, pacchetti
js/geo.js                    geometria (distanze, azimut, tile, curvatura)
js/dem.js                    tile del terreno: decodifica e campionamento multi-zoom
js/horizon-core.js           motore: orizzonte, creste, visibilità cime (puro, testabile in Node)
js/horizon.worker.js         Web Worker: carica i tile (cache/rete) e lancia il motore
js/peaks.js                  cime OSM via Overpass + 10 grandi cime sempre considerate
js/packs.js                  pacchetti offline (Piemonte+VdA, zone/bivacchi)
js/sensors.js                fotocamera, GPS, orientamento -> base della camera
js/ar.js                     vista AR + allineamento automatico
js/panorama.js               panorama 360° senza fotocamera
js/render.js                 disegno di creste ed etichette (condiviso)
sw.js                        service worker (app usabile offline)
vendor/, fonts/              Leaflet e font in locale (niente CDN)
```

Nessuna build e nessun framework: si carica così com'è.

## Pubblicazione

Fotocamera, sensori e service worker funzionano **solo in HTTPS** (o su `localhost`).

- **Vercel:** `npx vercel` dentro la cartella (Framework: Other, nessun build command, output = cartella principale), poi `npx vercel --prod`. Oppure carica la cartella su GitHub e importala da vercel.com/new. `vercel.json` è già pronto (service worker sempre aggiornato, permessi per fotocamera e sensori).
- **Hostinger:** carica il contenuto della cartella via FTP, per esempio in un sottodominio
  `creste.tuodominio.it` con SSL attivo. Apri il sito dal telefono e scegli "Aggiungi a
  schermata Home".
- **In locale:** `npx serve .` e poi apri `http://localhost:3000`. Il panorama si prova anche
  dal PC: tab Zone → tocca un punto → Osserva da qui.

Il service worker usa la rete quando c'è (ogni deploy arriva subito) e la copia salvata quando sei offline: non serve cambiare versioni a mano.

## Uso offline (bivacco)

- **Prima di partire, a casa con il Wi-Fi:** tab **Zone**.
  - **Scarica Piemonte + Valle d'Aosta** (una volta sola): circa 7 MB di terreno a grana grossa
    più tutte le cime OSM della regione.
  - Tocca il bivacco sulla mappa, dagli un nome e premi **Scarica zona**: circa 9 MB di terreno
    di dettaglio entro 50 km, più le cime entro 60 km.
- **In montagna:** anche senza campo, GPS e sensori funzionano. L'app usa solo i dati salvati.
- Le "10 grandi cime" (Monte Bianco, Monte Rosa, Lyskamm, Cervino, Grandes Jorasses,
  Gran Paradiso, Ortles, Monviso, Adamello, Marmolada) sono sempre in lista. Compaiono quando
  il terreno dice che sono visibili da dove sei.

## Calibrazione

- **Campo visivo:** angolo del lato lungo del sensore. Di solito 63–70° per la camera principale
  (non la grandangolare). Se le etichette sono troppo "strette" o "larghe" rispetto alle cime,
  regola questo valore.
- **Declinazione magnetica:** circa +3° in Piemonte, già impostata.
- **Bussola imprecisa:** fai un "8" con il telefono, inquadra un orizzonte netto e premi **Allinea**.

## Limiti noti

- La bussola dei telefoni sbaglia spesso di 5–15°. Per questo esistono Allinea e il trascinamento
  manuale. L'allineamento automatico è volutamente semplice: dà il meglio con un cielo pulito
  e un orizzonte netto, peggio con nuvole basse, nebbia o neve contro un cielo chiaro.
- Gli edifici e gli alberi vicini non sono nel modello del terreno.
- Le quote e la qualità delle cime dipendono da OpenStreetMap.
- iOS: i permessi dei sensori vengono chiesti al tocco di "Inizia". Su iPhone l'app installata
  dalla schermata Home a volte va riaperta dopo aver concesso i permessi.

## Dati e licenze

- **Terreno:** Terrain Tiles su AWS Open Data (Mapzen). Fonti: SRTM, EU-DEM e altre (vedi la
  documentazione di `tilezen/joerd`).
- **Cime:** © OpenStreetMap contributors, licenza ODbL. L'attribuzione è obbligatoria e si trova
  già nella tab Zone.
- **Mappa:** OpenTopoMap (CC-BY-SA). Per un uso intenso serve un fornitore di tile proprio.
- **Overpass API:** servizio gratuito e condiviso. Va bene per scaricare le zone, non per
  interrogarlo di continuo.
