# Plan för flytten till Claude Code

## Steg 1: Projekt och byggsystem
- Vite + TypeScript (eller JavaScript om det går snabbare), three.js från npm i aktuell version. Prototypen använder r128; uppgraderingen påverkar bl.a. `InstancedMesh.instanceMatrix.updateRange` (heter `addUpdateRange` i nyare versioner), färghantering (sRGB) och `onBeforeCompile`-ankarna i markskuggaren.
- Dela upp prototypen i moduler. Naturliga gränser finns redan i filen (kommentarer `// ----------`):
  - `world/` – gemensam byggare (`newBuilder`, `finishWorld`), genererat kvarter (`buildWorld`), OSM (`parseOSM`, `osmToWorld`, `buildWorldFromData`), hinderrutnät och kollisionsformer
  - `board/` – brädformer, texturer för däcket, laserfält, ljusspår, åkare
  - `physics/` – rörelse, kollision, skärning (`physics`, `collide`, `cutObstacle`, `mow`)
  - `fx/` – partiklar, laserblixtar, brända grässtrån, fallande träd
  - `audio/`, `input/` (tangentbord, styrspak), `ui/` (menyer, HUD, garage), `net/` (banor, tider, världar)
- Målet med steg 1: samma spel, samma känsla, nu i moduler. Inga nya funktioner.

## Steg 2: Riktig OSM utan filimport
I prototypen måste man exportera map.osm och ladda upp den, eftersom artifacts inte får hämta data från nätet. Ett eget projekt kan hämta direkt:
- Sök plats (Nominatim) och hämta området via Overpass API. Följ användarvillkoren: egen User-Agent, cache, låg frekvens.
- Behåll `osmToWorld` som översättning, men låt den ta Overpass-JSON i stället för XML (eller båda).
- Spara byggda världar som kompakt JSON (formatet i `spel.md`) så att alla får exakt samma värld.
- Fyll i det OSM saknar: tomtgränser med häckar och staket, rabatter och buskar i trädgårdar, eftersom bostadstomter sällan är kartlagda.
- Testa med riktiga områden; prototypen är bara testad mot en syntetisk OSM-fil.

## Steg 3: Backend för banor, tider och världar
I prototypen sköts delad data av artifactens inbyggda databas och fillagring (`window.claude.use('db' | 'assets' | 'user')`). Det finns inte utanför claude.ai. Utan backend faller spelet tillbaka till lokalt läge (localStorage), vilket redan fungerar.

Öppet beslut: vilken backend. Behov:
- Inloggning (enkel, familjevänlig)
- Banor: läsbara för alla, skrivbara av upphovspersonen, ägaren modererar
- Tider: alla läser, var och en skriver bara sina egna
- Världar: kompakt JSON, 0,2–2 MB per plats
Alternativ att jämföra: Supabase, Firebase, egen liten server. Inget Cloudflare.

## Steg 4: Strava-delen på riktigt
- Spara banor i latitud/longitud, inte lokala meter, så att två personer på samma gata tävlar i samma värld.
- Fristående segment som matchas automatiskt mot alla körningar som passerar dem, oberoende av vilken bana man körde.
- Topplistor per bana, per segment och per kant (Rakblad/Laser).

## Steg 5: Mobil och prestanda
- PWA (installera på hemskärmen, fungera offline för redan hämtade platser).
- Mät på riktiga telefoner. Största kostnaderna: gräset (upp till ~90 000 instanser i rutor om 32 m) och omritning av stora instansbuffertar.
- Överväg LOD för gräs och träd, och att slå ihop statisk geometri per ruta.

## Kända brister i prototypen
- Ingen visuell provkörning har kunnat göras där den byggdes. Marktexturerna (shaderbaserade mönster) är inte sedda av någon annan än användaren.
- Bildfrekvensen är inte uppmätt.
- OSM-importen är bara testad mot syntetisk data. Byggnader med gårdar (inre ringar) ignoreras, broar och nivåer hanteras inte.
- Fallande träd och partiklar skapar objekt löpande; poola dem.
