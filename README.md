# Canon Primores

Tijdlijn-app voor jaarclub Primores, draait op **Netlify**: één function (`netlify/functions/app.mts`)
die de Nunjucks-templates in `templates/` rendert, **Netlify Database** (Postgres) voor de gegevens en
**Netlify Blobs** voor foto's. Statische bestanden staan in `public/static/`.

## Lokaal draaien

```bash
npm install
cp .env.example .env        # vul SESSION_SECRET in; laat MAIL_DEBUG=1 staan
npm run dev                 # bouwt de templates en start `netlify dev` op http://localhost:8888
npx netlify database migrations apply   # eerste keer: maakt de lokale tabellen aan
```

Met `MAIL_DEBUG=1` verschijnt de inloglink in de terminal in plaats van een e-mail.
Na elke wijziging in `templates/` opnieuw `npm run build` draaien (dat doet `npm run dev` al bij het starten).

## Deployen

De site is gekoppeld aan GitHub (`it-mannetje/primores`, branch `master`): elke push naar `master` wordt automatisch
gebouwd en gepubliceerd. Pull requests krijgen een deploy preview met een eigen database-branch en fotostore.
Databasewijzigingen (`netlify/database/migrations/`) worden bij de deploy automatisch toegepast.

## Functies

- **Zoeken en filteren** (`/overzicht`): zoeken op titel, verhaal, plaats en naam, filteren op decennium of jaar, en op persoon.
- **Meerdere foto's per evenement** (max. 6 per inzending, 8 per evenement). De eerste is de omslagfoto; extra foto's staan in `event_photos`. Alleen admins kunnen foto's verwijderen.
- **Galerij** (`/galerij`): alle foto's, per persoon, met lightbox.
- **Logboek** (Beheer → Logboek, alleen admins): wie wat wijzigde, met oud → nieuw; bij verwijderen een momentopname.
- **Vandaag in de Canon** (home): "Op deze dag", anders "Deze maand", plus jubilea (5, 10, 15… jaar geleden).
- **Installeren als app** (PWA): `manifest.webmanifest` + `sw.js`. Iconen opnieuw maken met `node scripts/make-icons.mjs`. Verhoog `VERSION` in `public/sw.js` als je het cachegedrag wijzigt. Beheerpagina's worden nooit gecachet.
- **CDN-cache voor `/api/events`**: 5 minuten op de Netlify CDN, met tag `events`. Elke wijziging (inzenden, goedkeuren, bewerken, verwijderen, profielfoto) leegt die tag, dus wijzigingen zijn direct zichtbaar. Mislukt het legen, dan staat "Cache purge failed" in de functielogs en duurt het hooguit 5 minuten.

## Tests

```bash
npm test        # formulieren, sessies, filters, highlights, logboek en de service worker
npm run typecheck
```

## Omgevingsvariabelen (Netlify → Site configuration → Environment variables, scope **Functions**)

| Variabele | Doel |
|---|---|
| `SESSION_SECRET` | Ondertekent de login-cookie. Genereer: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `MAIL_SERVER`, `MAIL_PORT`, `MAIL_USE_TLS` | SMTP, bijv. `smtp.gmail.com`, `587`, `1` |
| `MAIL_USERNAME`, `MAIL_PASSWORD` | Gmail-adres en **app-wachtwoord** (spaties worden genegeerd) |
| `MAIL_FROM` | Afzender, bijv. `Canon Primores <primores@gmail.com>` |
| `SITE_URL` | Optioneel: vaste basis-URL voor de inloglinks (anders de URL van het verzoek) |

Zet `MAIL_DEBUG` **niet** in productie.

## Rollen

`admin` mag alles, `superuser` mag toevoegen en wijzigen maar niet verwijderen, `user` mag alleen bekijken.
`eric@it-mannetje.nl` wordt als admin aangemaakt door de eerste migratie. Inloggen gaat met een magic link.

## Eenmalige migratie vanaf PythonAnywhere

1. Download van PythonAnywhere `primores.db` en de map `static/uploads/` (Files-tab, of `zip -r uploads.zip static/uploads`).
2. Exporteer: `node scripts/export-sqlite.mjs pad/naar/primores.db` → `legacy-export/export.json` + `photos.txt`.
3. Deploy de site (zie hieronder) en log in als admin op de nieuwe site.
4. (Alleen in de commit vóór de opruiming:) importeer `export.json` via `/admin/import`.
5. Upload de foto's: `npx netlify link` en dan `node scripts/upload-photos.mjs pad/naar/uploads`.
6. Controleer de site. De importpagina is na de migratie verwijderd (zie git-history: `netlify/lib/import.ts`).

`legacy-export/` staat in `.gitignore`: de repository is publiek, commit nooit de export (e-mailadressen!).

## Beperkingen en aandachtspunten

- Een Netlify Function accepteert maximaal ~6 MB per verzoek; foto's worden daarom in de browser verkleind
  (`public/static/js/main.js`) en daarna op de server nogmaals (`sharp`).
- Netlify Database vereist een Credit-based plan.
- Deploy previews en branch deploys gebruiken een eigen Blobs-store (`photos-<context>`) en een eigen databasebranch,
  zodat ze productie niet kunnen overschrijven. Een preview-database bevat een kopie van productiegegevens.
- Een inloglink is 15 minuten geldig en eenmalig; per gebruiker wordt maximaal één link per minuut verstuurd.
  De link opent eerst een pagina met een **Inloggen**-knop; pas de klik daarop gebruikt de link. Zo kunnen mailscanners
  de link niet per ongeluk 'opmaken'.
- Foto's die niet gelezen kunnen worden (of geen toegestaan bestandstype hebben) worden geweigerd met een melding;
  er wordt niets opgeslagen.
