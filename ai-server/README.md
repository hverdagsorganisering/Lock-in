# AI-serveren til lockinn.no

En Cloudflare Worker som tar imot AI-forespørsler fra lockinn.no og sender dem til Claude Haiku 5.5.
API-nøkkelen ligger bare som en hemmelighet i Cloudflare (`ANTHROPIC_API_KEY`), aldri i koden.

- Svarer bare til https://lockinn.no
- Høyst 10 forespørsler per minutt fra samme nettverk
- Høyst 120 000 tegn tekst og 3 bilder per forespørsel
- Pengetak settes i Anthropic Console (Settings → Limits)

Legg ut: `npm install`, så `npx wrangler deploy`.
Legg inn nøkkelen: Cloudflare → Workers & Pages → lockinn-ai → Settings → Variables and Secrets → Add → Secret, navn `ANTHROPIC_API_KEY`.

`ai_shim.js` er koden nettsiden bruker for å snakke med serveren.
