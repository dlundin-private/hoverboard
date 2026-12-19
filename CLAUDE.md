# Hoverklipp

3D-hoverboardspel i webbläsaren. Brädan har vassa kanter: kör du tillräckligt fort skär den igenom högt gräs, och ju fortare du kör desto tjockare saker går den igenom (buskar, häckar, staket, små och stora träd). Spelet byggs på riktiga platser från OpenStreetMap. Spelarna registrerar egna banor med segment och jagar bästa tid per bana och per segment, ungefär som Strava.

Hobbyprojekt för familjen. Inga annonser, inget att köpa, ingen pay-to-win.

## Utgångsläge

En fungerande prototyp finns i `docs/prototyp/hoverklipp.html`: en enda HTML-fil på cirka 1 700 rader med three.js r128 från CDN. Den byggdes som en artifact i claude.ai och går att öppna direkt i en webbläsare (då körs den i lokalt läge, se nedan). Den är referensen för hur spelet ska kännas. Bygg om den till ett riktigt projekt, men ändra inte spelkänslan utan att fråga.

`docs/plan.md` beskriver flytten steg för steg och vilka beslut som är öppna.
`docs/spel.md` innehåller spelregler, alla viktiga konstanter och dataformat.

## Fasta beslut

- Kartdata från OpenStreetMap, inte Google Maps. Visa alltid källangivelsen "© OpenStreetMap-bidragsgivare" när en riktig plats visas (ODbL).
- Spelet ska fungera bra på mobil: pekstyrning, 60 fps som mål, adaptiv upplösning.
- Visuell stil: ren låg-poly med mjuka färger. Inga brusiga texturer (det har provats och sänkte kvalitetskänslan). Fartkänsla skapas med klippränder, kamera, synfält, fartstreck och ljud.
- Två kanter att välja i början: Rakblad (stark boost, skär inte staket) och Laser (skär staket och tjocka träd vid lägre fart, svag boost). Lasern ska synas tydligt.
- Förstaperson och tredjeperson, valbart under spel.
- Inget Cloudflare.
- Svenska i spelet. Svenska kodkommentarer är ok.

## Arbetssätt

- Git från första commit. Små, fungerande steg.
- Behåll prototypen orörd i `docs/prototyp/` som facit.
- Kör spelet i webbläsaren och titta på det efter varje visuell ändring. Mät bildfrekvensen på mobil innan prestandaarbete anses klart.
- Fråga innan du väljer backend, hosting eller lägger till betaltjänster.
