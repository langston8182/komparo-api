# Analyse de référence — GymPulse API

Analyse réalisée le 2026-11-30 par inspection des fichiers de `/Users/cyrmarch/Documents/Projets/gympulse/gympulse-api` (`package.json`, `serverless.yml`, `tsconfig.json`, `jest.config.js`, `src/**`, `tests/**`, `infra/**`, `README.md`).

## 1. Architecture identifiée

| Élément | GymPulse API |
|---|---|
| Langage / runtime | TypeScript strict (`tsconfig` : `strict`, `noUnusedLocals`, `noImplicitReturns`), Node.js 20 |
| Framework | Serverless Framework v3 (`serverless-esbuild`, `serverless-offline`, `serverless-dotenv-plugin`) |
| Exposition | API Gateway **HTTP API**, une Lambda par route, préfixe `/v1` |
| Données | MongoDB Atlas via Mongoose, connexion mise en cache entre invocations chaudes (`src/config/db.ts`, `maxPoolSize: 5`) |
| Organisation | `config/` · `models/` (schémas Mongoose) · `mappers/` (document → DTO) · `validators/` · `services/` · `domain/` (métier pur) · `handlers/<domaine>/<action>.ts` · `utils/` |
| Enveloppe Lambda | `utils/handler.ts` : `api(fn, { auth, db })` = identité, parsing JSON, connexion DB, gestion centralisée des erreurs (`HttpError`, `ValidationError` Mongoose, doublon 11000 → 409, sinon 500) |
| Validation | Classe `Checker` (`utils/validation.ts`) qui accumule les erreurs par champ et lève une seule 400 `{ message, details }` |
| Erreurs | Format unique `{ "message": string, "details"?: any }` |
| Authentification | Jeton d'accès Cognito vérifié dans la Lambda (`aws-jwt-verify`) ; en-tête `x-user-id` accepté en `dev` uniquement (`ALLOW_DEV_USER_HEADER`) ; authorizer JWT API Gateway possible |
| Configuration | `.env` (`serverless-dotenv-plugin`), `.env.example` versionné, valeurs par stage dans `custom` |
| Logs | `console.error` des erreurs inattendues, pas de logs structurés ni de corrélation |
| Tests | Jest + ts-jest, projets `unit` et `integration` ; intégration avec `mongodb-memory-server` et appel direct des handlers (`buildEvent`) |
| CI/CD | CodePipeline + CodeBuild (`infra/pipeline.yml`) : Source GitHub → Deploy Dev (tests) → approbation → Deploy Prod ; secrets MongoDB dans Secrets Manager |
| AWS | Lambda, HTTP API, Cognito, Secrets Manager (CI), CodePipeline |

## 2. Technologies et dépendances réutilisables

Réutilisées telles quelles : TypeScript, Serverless Framework v3 et ses trois plugins, esbuild, Mongoose, `aws-jwt-verify`, Jest/ts-jest, `mongodb-memory-server`, CodePipeline/CodeBuild, Secrets Manager pour la CI.

Aucune dépendance de scraping (Cheerio, Playwright…) n'a été ajoutée : les tests de l'étape 2 ont montré qu'elles ne serviraient à rien sans contourner des protections (voir [VALIDATION-SOURCES.md](VALIDATION-SOURCES.md)). Les appels HTTP utilisent `fetch` natif (Node 22).

## 3. Conventions retenues

- Même arborescence `src/{config,models,mappers,validators,services,domain,handlers,utils}` et une Lambda par route.
- Même enveloppe `api(fn, { auth, db })`, même `Checker`, même format d'erreur `{ message, details }`, mêmes codes (400/401/404/409/500, plus 413 et 503).
- Même stratégie d'authentification (Cognito vérifié dans la Lambda, `x-user-id` en dev seulement).
- Mêmes conventions de modèles Mongoose (`timestamps`, nom de collection explicite, `models.X || model(...)`), mappers vers DTO, préfixe `/v1`.
- Mêmes scripts npm (`build`, `lint`, `test:unit`, `test:integration`, `dev`, `deploy`, `deploy:prod`, `remove`).
- Même pipeline CI/CD (copié, renommé `komparo-*`, secret `komparo/secrets`).
- Messages et documentation en français.

## 4. Éléments adaptés (et pourquoi)

| GymPulse | Komparo | Raison |
|---|---|---|
| Node.js 20 | **Node.js 22**, `arm64` | Node 20 en fin de vie sur Lambda (avril 2026) ; Graviton ≈ 20 % moins cher. Serverless v3 émet un simple avertissement de schéma (`configValidationMode: warn`). |
| Pool Cognito créé à la main (IDs en dur dans `custom.cognito`) | **Identique** : pool créé à la main avec Google, identifiants dans `custom.cognito` | Choix de l'utilisateur ; le client n'autorise aucun mot de passe. Tout compte Google peut obtenir un jeton. |
| Pas de limite de débit | Throttling HTTP API (5 req/s, rafale 10) + `reservedConcurrency` sur les routes coûteuses | Maîtrise du budget et respect des sources externes. |
| Rétention de logs par défaut (illimitée) | 3 jours (dev) / 14 jours (prod) | Coût CloudWatch. |
| `console.error` seul | Logs JSON structurés + `x-correlation-id` (`utils/logger.ts`) | Exigence d'observabilité (recherches, collecteurs, durées, résultats partiels). |
| CORS pour des clients web | Pas de CORS | Client Android uniquement. |
| `ObjectId` exposé en `ref` | Identifiants métier stables `storeId = <enseigne>-<n|w|r><id OSM>` | Identifiants déterministes, indépendants de la base. |
| Pas d'appels sortants | `utils/http.ts` : délai maximum, annulation, 1 nouvelle tentative (réseau/429/5xx) | Collecte à la demande et appels parallèles. |
| Tests unitaires + intégration | + projet Jest `live` (sources réelles, opt-in) et fixtures de réponses réelles | Exigence : distinguer données simulées et validation de la collecte réelle. |
| Pages publiques, démo, statistiques | Non reprises | Fonctionnalités propres à GymPulse. |

## 5. Architecture proposée pour Komparo

Voir [ARCHITECTURE.md](ARCHITECTURE.md). En résumé : HTTP API → 8 Lambdas → services (magasins, comparaison, cache) → moteur métier pur (`domain/`) et collecteurs interchangeables (`collectors/`) → MongoDB Atlas M0 (`stores`, `store_searches`, `search_cache`, `preferences`).
