# CLAUDE.md

## Workflow: Push & Deploy

- Jeder fertige Change wird auf `main` gepusht und deployed.
- Vor dem Push: `npm run typecheck` und `npm test` ausführen; nur pushen, wenn beides grün ist.
- Das Deployment läuft automatisch über GitHub Actions (`.github/workflows/deploy.yml`): Jeder Push auf `main` baut die App und deployed sie auf Cloudflare Workers.
- Nach dem Push prüfen, dass der Deploy-Workflow erfolgreich durchgelaufen ist.
