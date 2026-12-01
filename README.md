# Komparo API

API REST serverless (AWS Lambda + API Gateway HTTP API + MongoDB Atlas) de l'application Android **Komparo**, un comparateur de prix alimentaires à la demande entre les supermarchés proches de l'utilisateur. Version 1 (comparaison d'un produit).

Le projet reprend les conventions de [GymPulse API](../../gympulse/gympulse-api) : TypeScript, Serverless Framework v3, une Lambda par route, `api()`, `Checker`, Jest et CodePipeline. Détail dans [docs/ANALYSE-GYMPULSE.md](docs/ANALYSE-GYMPULSE.md).

> ⚠️ **État des sources (testé les 2026-11-30 et 2026-12-01)** : les sites Drive **E.Leclerc, Carrefour et Super U bloquent tout accès automatisé** (DataDome / Cloudflare, y compris pour un navigateur headless). Sans contournement, leurs prix Drive ne sont pas collectés : ces sources sont signalées `UNAVAILABLE` dans chaque réponse. Les prix proviennent de deux sources légitimes :
> - les **prospectus E.Leclerc du magasin** (`leclerc-prospectus`) : prix réels des produits des catalogues en cours (promotions et mises en avant, ≈ 300 produits alimentaires par catalogue), valables sur une période indiquée ;
> - **Open Prices** (Open Food Facts) : relevés participatifs réels, datés et vérifiables, dont la couverture varie beaucoup d'un magasin à l'autre.
>
> Voir [docs/VALIDATION-SOURCES.md](docs/VALIDATION-SOURCES.md).

## Stack

- Node.js 22 + TypeScript (strict)
- [Serverless Framework v3](https://www.serverless.com/) (`serverless-esbuild`, `serverless-offline`, `serverless-dotenv-plugin`)
- AWS Lambda (arm64), API Gateway HTTP API, Cognito (pool créé à la main avec Google, comme GymPulse)
- MongoDB Atlas M0 via Mongoose
- Jest : tests unitaires, d'intégration (`mongodb-memory-server`) et *live* (sources réelles)
- Sources : OpenStreetMap (Nominatim, Overpass en option) et Open Prices

## Structure

```
src/
  config/              # db.ts (connexion mise en cache), env.ts (configuration)
  domain/              # Cœur métier pur et testé : unités, prix, promotions, requête, taxonomie,
                       # attributs, correspondance, classement, enseignes, géographie
  collectors/          # Contrat ProductCollector, registre, exécution parallèle (runner.ts)
    open-prices/       # Collecteur fonctionnel (relevés participatifs)
    leclerc/           # prospectus.* : collecteur fonctionnel (catalogues promotionnels du magasin) ;
                       # leclerc.collector.ts : Drive (UNAVAILABLE, accès bloqué)
    carrefour/ superu/ # Collecteurs Drive (UNAVAILABLE : accès bloqué)
  locators/            # Recherche de magasins : Nominatim (défaut), Overpass (option)
  ai/                  # Interface IA facultative (désactivée par défaut)
  services/            # stores, comparison, search-cache
  models/              # stores, store_searches, search_cache, preferences
  mappers/ validators/ handlers/<domaine>/ utils/
tests/unit | integration | live, fixtures/ (réponses réelles enregistrées)
scripts/               # probe-sources.ts, validate-live.ts
docs/                  # Analyse GymPulse, architecture, validation des sources, openapi.json
infra/                 # Pipeline CI/CD, buildspecs, alerte budgétaire
serverless.yml
```

## Routes (préfixe `/v1`)

| Méthode | Route | Description |
|---|---|---|
| GET | `/` (hors préfixe `/v1`), `/confidentialite`, `/conditions` | Pages HTML publiques exigées par Google (écran de consentement OAuth), sans authentification |
| GET | `/health` | Santé (sans authentification) |
| GET | `/openapi.json` | Contrat OpenAPI 3 (sans authentification), généré depuis [docs/openapi.yaml](docs/openapi.yaml) |
| GET | `/sources` | Sources de prix et disponibilité |
| GET | `/stores?latitude=&longitude=&radiusKm=&chains=leclerc,carrefour,superu` | Magasins du rayon (30 km max), triés par distance, avec leurs catalogues |
| GET | `/stores/{storeId}` | Détail d'un magasin (`leclerc-w74471994`…) |
| POST | `/products/compare` | Comparaison d'un produit dans 1 à 10 magasins |
| GET, PUT | `/preferences` | Enseignes, rayon, magasins favoris, tri (mise à jour partielle) |
| POST | `/receipts/analyze` | Lit un ticket de caisse (photo ou PDF en base64) avec Amazon Bedrock, sans l'enregistrer ; renvoie lignes, total et avertissements à vérifier |
| POST, GET | `/receipts` | Enregistre un ticket vérifié (privé) ; liste ses tickets |
| DELETE | `/receipts/{receiptId}` | Supprime un ticket |

**Tickets de caisse.** `analyze` envoie le document à Claude Sonnet 4.6 (`eu.anthropic.claude-sonnet-4-6`, profil d'inférence UE ; comparé sur un vrai ticket, il reste fiable sur les photos dégradées où Nova 2 Lite se trompe de prix ; `BEDROCK_MODEL_ID` permet de revenir à `eu.amazon.nova-2-lite-v1:0`, via le rôle IAM de la Lambda : aucune clé). La sortie du modèle n'est jamais crue sur parole : lignes invalides écartées, date et total contrôlés, écart entre la somme des lignes et le total signalé dans `warnings` (et, si l'écart dépasse 5 centimes, une seconde lecture dont on garde la plus cohérente, le modèle n'étant pas parfaitement reproductible). Le document n'est pas conservé ; l'utilisateur vérifie, puis `POST /receipts` enregistre les lignes. Les lignes d'un ticket rattaché à un `storeId` apparaissent dans `POST /products/compare` pour leur propriétaire seul (collecteur `receipt`, source « Ticket de caisse », prix payé à la date du ticket, le plus récent par libellé). Garde-fous : 15 analyses par jour et par utilisateur, 3,5 Mo par document, 500 tickets par utilisateur, 2 exécutions simultanées. Essai en ligne de commande : `npx ts-node scripts/read-receipt.ts ticket.pdf`.

Exemple de comparaison :

```json
POST /v1/products/compare
{ "query": "steak haché 5%", "storeIds": ["leclerc-w74471994", "carrefour-n6738523599", "superu-n12158256751"], "sortBy": "PRICE_PER_KG", "forceRefresh": false }
```

La réponse contient :

| Champ | Contenu |
|---|---|
| `searchId` | Identifiant de la recherche |
| `query` | Catégorie et critères reconnus |
| `stores` | Magasins interrogés |
| `sources` | État par magasin et par collecteur (`open-prices`, `leclerc-prospectus`, `leclerc-drive`, `carrefour-drive`, `superu-drive`) : `OK`, `EMPTY`, `UNAVAILABLE`, `TIMEOUT`, `ERROR`, avec `fromCache`, `collectedAt` et `durationMs` |
| `results` | Résultats classés : prix habituel et effectif, prix normalisé €/kg, €/L ou €/unité, promotions (appliquées ou non, avec la raison), niveau de correspondance, `source.url` (page de vérification), `observedAt`, `validFrom`/`validTo` (prospectus), `collectedAt` et indicateurs de qualité |
| `cheapest` | Produit le moins cher, avec ses critères et une explication |
| `identicalGroups` | Même EAN dans plusieurs magasins |
| `partial` | Vrai si au moins une source a échoué ou est indisponible |
| `errors` | Erreurs partielles |
| `limitations` | Limites connues |

**Conventions**

- Erreurs : `{ "message": string, "details"?: any }`, avec les codes 400, 401, 404, 409, 413, 500 et 503.
- Chaque réponse porte `x-correlation-id`, repris de la requête s'il est fourni.
- Dates en ISO 8601, montants en EUR arrondis au centime.

## Contrat de l'API (OpenAPI / Swagger)

Le contrat est dans [docs/openapi.yaml](docs/openapi.yaml) (source de vérité). Pour le voir dans Swagger UI :

```bash
npm run docs:serve        # ouvre Swagger UI sur http://localhost:8000 avec rechargement automatique
```

Autres options : coller le fichier dans <https://editor.swagger.io>, l'ouvrir avec l'extension VS Code « OpenAPI (Swagger) Editor », ou l'importer dans Postman / Insomnia. Une fois déployée, l'API sert aussi `GET /v1/openapi.json`.

Après toute modification du YAML, lancer `npm run docs:openapi` : cela régénère `docs/openapi.json` (embarqué dans la Lambda). Un test (`tests/unit/openapi.test.ts`) vérifie que le YAML est valide, que le JSON est synchronisé et que chaque route de `serverless.yml` est documentée.

## Installation et exécution locale

```bash
npm install
cp .env.example .env          # renseigner MONGODB_URI (Atlas) et CONTACT_EMAIL
npm run dev                   # serverless-offline sur http://localhost:3000 (en-tête x-user-id accepté en dev)
curl -H 'x-user-id: moi' 'localhost:3000/v1/stores?latitude=48.897&longitude=2.325&radiusKm=3'
curl -H 'x-user-id: moi' -H 'content-type: application/json' -X POST localhost:3000/v1/products/compare \
  -d '{"query":"steak haché 5%","storeIds":["leclerc-w74471994","carrefour-n6738523599"]}'
```

Sans base Atlas, `npm run validate:live -- <lat> <lon> <rayonKm> "<recherche>"...` exécute le parcours complet (handlers réels, MongoDB en mémoire, sources réelles) et affiche les résultats.

## Variables d'environnement

| Variable | Défaut | Description |
|---|---|---|
| `MONGODB_URI` | — (obligatoire) | URI MongoDB Atlas (`mongodb+srv://…`, TLS) |
| `MONGODB_DB_NAME` | `komparo` | Nom de la base |
| `CONTACT_EMAIL` | vide | Contact ajouté au User-Agent (politique d'usage Nominatim / Open Food Facts) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` ou `error` |
| `STORE_LOCATOR` | `nominatim` | `nominatim` ou `overpass` (+ `OVERPASS_URL` pour une instance dédiée) |
| `STORE_SEARCH_CACHE_DAYS` | `7` | Durée de validité d'une zone explorée |
| `SEARCH_CACHE_TTL_MINUTES` | `360` | Durée du cache des prix (`0` = désactivé) |
| `COLLECTOR_TIMEOUT_MS` | `8000` | Délai maximum par source |
| `COMPARISON_DEADLINE_MS` | `20000` | Échéance globale d'une comparaison |
| `OPEN_PRICES_MAX_AGE_DAYS` | `365` | Ancienneté maximale des relevés retenus |
| `STALE_PRICE_DAYS` | `90` | Au-delà, le prix est marqué `stale` |
| `AI_PROVIDER` / `AI_MAX_CALLS_PER_REQUEST` | `none` / `1` | IA facultative |
| `BEDROCK_MODEL_ID` / `BEDROCK_REGION` | `eu.anthropic.claude-sonnet-4-6` / région de la Lambda | Modèle de vision qui lit les tickets de caisse |
| `RECEIPT_ANALYSES_PER_DAY` / `MAX_RECEIPTS_PER_USER` | `15` / `500` | Plafonds par utilisateur |
| `ALLOW_DEV_USER_HEADER` | `true` en dev uniquement | Fixé par `serverless.yml` |
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` | — | Fixés par `serverless.yml` (`custom.cognito`, pool créé à la main) |
| `COGNITO_EXTRA_CLIENTS` | vide | Couples `pool:client` d'autres applications acceptées (Kaddie), fixés par `serverless.yml` |

## Tests

```bash
npm run lint              # tsc --noEmit
npm run test:unit         # domaine, collecteurs (fixtures réelles), exécution parallèle, localisateurs, validation
npm run test:integration  # handlers + MongoDB en mémoire, sources simulées (délais, erreurs, cache, résultats partiels)
npm run test:live         # SOURCES RÉELLES : Nominatim, Open Prices, blocage des Drive (réseau requis)
npm run probe:sources     # état HTTP de chaque source
```

Les tests unitaires et d'intégration utilisent des réponses réelles enregistrées le 2026-11-30 : ils valident le code, **pas** la collecte réelle. Seuls `test:live` et `validate:live` valident la collecte réelle.

## Déploiement AWS

Prérequis : AWS CLI configurée (région `eu-west-3`) et une base MongoDB Atlas M0 accessible depuis Lambda. Sans VPC, l'IP de sortie Lambda n'est pas fixe : autoriser `0.0.0.0/0` dans Atlas et protéger la base par un utilisateur dédié au mot de passe fort.

```bash
# 1. Déployer (stage dev, puis prod)
export MONGODB_URI='mongodb+srv://komparo:<mdp>@<cluster>.mongodb.net/?retryWrites=true&w=majority'
export CONTACT_EMAIL='<email>'
npm run deploy            # = serverless deploy --stage dev
npm run deploy:prod

# 2. Récupérer l'URL de l'API
npx serverless info --stage dev --verbose

# 3. Créer le pool Cognito à la main et renseigner custom.cognito (voir « Connexion Google » ci-dessous)

# 5. Alerte budgétaire (une fois par compte) : compte les ressources taguées project=komparo.
#    Prérequis : activer le tag de répartition des coûts (données disponibles après ~24 h).
aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=project,Status=Active --region us-east-1
aws cloudformation deploy --template-file infra/budget.yml --stack-name komparo-budget \
  --parameter-overrides NotificationEmail=<email> MonthlyLimitUsd=2 --region us-east-1
```

### Applications clientes supplémentaires (Kaddie)

L'API accepte aussi les jetons d'accès Cognito d'autres applications du même propriétaire, pour éviter une seconde connexion : `custom.cognito.<stage>.extraClients` de `serverless.yml` (variable `COGNITO_EXTRA_CLIENTS`, format `pool:client`, séparés par des virgules). Aujourd'hui : l'application Kaddie (preprod -> API de dev, prod -> API de prod). Un jeton n'est accepté que si son pool **et** son client correspondent à un couple déclaré, qu'il est signé par ce pool, non expiré, et que c'est un jeton d'accès. L'utilisateur est identifié par le `sub` du pool d'origine : les préférences d'un même compte Google restent donc distinctes entre Komparo et Kaddie.

### Domaines personnalisés (créés à la main)

Les domaines `komparo-api-preprod.cyrilmarchive.com` (dev) et `komparo-api.cyrilmarchive.com` (prod) sont des domaines personnalisés API Gateway créés dans la console, **hors stack** : `serverless.yml` ne les gère pas. Chacun doit être relié à l'API de son stage, sinon il répond 403 :

```bash
# Identifiant de l'API : HttpApiId, sortie du stack (komparo-api-dev ou komparo-api-prod)
aws apigatewayv2 create-api-mapping --domain-name komparo-api-preprod.cyrilmarchive.com \
  --api-id <HttpApiId dev> --stage '$default' --region eu-west-3
aws apigatewayv2 create-api-mapping --domain-name komparo-api.cyrilmarchive.com \
  --api-id <HttpApiId prod> --stage '$default' --region eu-west-3
```
Si le stack est supprimé puis recréé, l'API change d'identifiant : recréer le lien (`aws apigatewayv2 get-api-mappings --domain-name <domaine>` pour l'afficher).

### Connexion Google (comme GymPulse)

Comme pour GymPulse, le pool Cognito **n'est pas créé par le stack** : on le crée une fois dans la console AWS, puis on reporte ses identifiants (publics) dans `custom.cognito` de `serverless.yml`. Le client n'accepte que `Google`. Tout compte Google peut obtenir un jeton, mais les données sont isolées par utilisateur et le débit est plafonné.

À faire une fois par stage (`preprod` puis `prod`) :

1. **Google Cloud Console** > Identifiants > Créer un ID client OAuth, type « Application Web ». Note l'ID et le secret. L'URI de redirection autorisée sera celle du domaine Cognito choisi à l'étape 3 : `https://<préfixe>.auth.eu-west-3.amazoncognito.com/oauth2/idpresponse`.
2. **Console AWS > Cognito > Créer un pool d'utilisateurs** (région eu-west-3) :
   - nom `komparo-preprod` / `komparo-prod`, palier **Essentials**, connexion par **e-mail** (c'est le réglage de GymPulse) ;
   - pas de mot de passe à gérer : seul Google sera proposé ;
   - e-mail vérifié automatiquement.
3. **Domaine** : Cognito > Marque > Domaine, préfixe unique (ex. `komparo-preprod-489767271637`). Déclare l'URI `…/oauth2/idpresponse` correspondante dans le client OAuth Google (étape 1).
4. **Fournisseur Google** : Cognito > Fournisseurs d'identité > Google, avec l'ID client et le secret, scopes `profile email openid`. Mappage des attributs : `email` → email, `name` → name, `sub` → username.
5. **Client d'application** (public, **sans secret**), nom `komparo-android` :
   - flux d'authentification : **seulement** « renouvellement du jeton » (`ALLOW_REFRESH_TOKEN_AUTH`) ;
   - fournisseur d'identité : **Google uniquement** ;
   - flux OAuth : code d'autorisation ; scopes `email`, `openid`, `profile` ;
   - URL de rappel : `komparo-preprod://auth/callback` (prod : `komparo://auth/callback`) et, pour tester avec Postman, `https://oauth.pstmn.io/v1/callback` en preprod uniquement ;
   - URL de déconnexion : `komparo-preprod://auth/signout` (prod : `komparo://auth/signout`) ;
   - validité des jetons : accès et ID 60 minutes, renouvellement 5 jours ; « empêcher la révélation de l'existence des utilisateurs » activé.
6. **Reporter les identifiants** (ID du pool et ID du client) dans `custom.cognito.dev` / `custom.cognito.prod` de `serverless.yml`, puis pousser : le pipeline redéploie les Lambdas avec ces valeurs. Tant qu'ils sont vides, l'API répond 401 partout.

**Postman** (preprod) : Authorization > OAuth 2.0 > « Authorization Code (With PKCE) ».
- Auth URL : `https://<préfixe>.auth.eu-west-3.amazoncognito.com/oauth2/authorize?identity_provider=Google`
- Access Token URL : `https://<préfixe>.auth.eu-west-3.amazoncognito.com/oauth2/token`
- Client ID : celui du client d'application ; Client Secret : vide ; Scope : `openid email profile` ; Callback URL : `https://oauth.pstmn.io/v1/callback` ; cocher « Authorize using browser ».
- Utiliser l'**Access Token** (pas l'ID token) comme Bearer.

Côté Android, l'application s'authentifie comme GymPulse (AppAuth) et envoie `Authorization: Bearer <accessToken>`. Aucune clé n'est embarquée.

**Suppression** : `npm run remove` (dev) ou `npm run remove:prod`. Cela supprime les Lambdas, l'API et les journaux ; le pool Cognito (créé à la main) et la base Atlas ne sont pas touchés. 

**CI/CD (facultatif)** : `infra/pipeline.yml` (CodePipeline + CodeBuild : Source → Deploy Dev → approbation → Deploy Prod), avec le secret `komparo/secrets` (`{ "preprod": { "MONGO_URI", "DB_NAME", "CONTACT_EMAIL" }, "prod": {…} }`). La procédure est identique à celle de GymPulse ([infra/README.md de GymPulse](../../gympulse/gympulse-api/infra/README.md)), en remplaçant `gympulse` par `komparo`.

## Estimation des coûts (usage personnel)

Hypothèse : environ 1 000 appels/mois, chaque comparaison durant environ 1 s à 256 Mo.

| Service | Consommation | Coût mensuel |
|---|---|---|
| Lambda (arm64) | ~1 000 invocations, ~250 Go-s | 0 € (offre gratuite permanente : 1 M requêtes, 400 000 Go-s) |
| API Gateway HTTP API | ~1 000 requêtes | ≈ 0,001 € (1 $/million) |
| CloudWatch Logs | Quelques Mo, rétention 3 à 14 jours | 0 € (5 Go gratuits) |
| Cognito (palier Essentials, connexion Google) | 1 utilisateur actif | 0 € (gratuit jusqu'à 10 000 utilisateurs actifs/mois) |
| S3 (artefacts Serverless) | Quelques Mo | < 0,01 € |
| MongoDB Atlas M0 | < 5 Mo | 0 € |
| Amazon Bedrock (Claude Sonnet 4.6, lecture des tickets) | ~20 tickets, ~2 400 tokens en entrée et ~900 en sortie chacun | ≈ 0,40 $ (≈ 0,02 $ par ticket ; 15 par jour maximum par utilisateur) |
| **Total sans CI** | | **≈ 0,01 à 0,05 €/mois** (+ Bedrock si tickets) |
| CodePipeline V1 + Secrets Manager (si CI) | 1 pipeline + 1 secret | ≈ 1 $ + 0,40 $ |

L'architecture n'utilise ni NAT, ni VPC, ni EC2, ni RDS. Le throttling (5 req/s) et la concurrence réservée plafonnent le coût en cas d'abus. Aucun service payant externe n'est utilisé : seule la lecture des tickets passe par Amazon Bedrock (facturé à l'usage, budget d'alerte `komparo-bedrock`).

## Fonctionnalités

| Fonctionnalité | État |
|---|---|
| Recherche de magasins Leclerc / Carrefour / Super U par position et rayon (OSM), cache par zone | ✅ |
| Correspondance magasin → catalogue (exacte, déduite, non résolue) | ✅ |
| Prix réels datés et vérifiables (Open Prices) pour tout magasin OSM | ✅ (couverture participative variable) |
| Prix des **prospectus E.Leclerc** du magasin (ex. Sainte-Eulalie, code 0533) : prix en rayon, remises immédiates, offres carte E.Leclerc et par lot, période de validité | ✅ **Produits des catalogues en cours uniquement** (pas tout le rayon) |
| Recherche parallèle, délais, nouvelle tentative, résultats partiels | ✅ |
| Normalisation, prix au kg / L / unité, conditionnement, réductions immédiates | ✅ |
| Promotions (pourcentage, montant, nouveau prix, conditionnelles, fidélité, validité) | ✅ (représentées ; seules les réductions immédiates valides sont appliquées) |
| Classement IDENTICAL / EQUIVALENT / SIMILAR / NOT_COMPARABLE et tri | ✅ |
| Cache MongoDB (TTL, actualisation forcée), préférences | ✅ |
| Authentification Cognito, throttling, logs structurés, OpenAPI | ✅ |
| Prix **Drive** E.Leclerc (assortiment complet par magasin), Carrefour, Super U | ❌ **Indisponible** : accès bloqué (DataDome / Cloudflare), aucun contournement |
| Disponibilité en stock | ❌ Indisponible (non publiée par Open Prices) : `availability: UNKNOWN` |
| Promotions en cours | ⚠️ E.Leclerc : oui, via ses prospectus. Carrefour et Super U : indisponibles (seules les remises constatées par Open Prices sont connues) |
| Fournisseur IA | ⏸️ Interface prête, aucun fournisseur activé |
| Exécution asynchrone (`/comparisons/jobs`) | ⏸️ Non nécessaire (temps mesurés < 2 s) |
| Paniers, optimisation, historique, alertes (V2 à V4) | ⏸️ Hors périmètre V1 (architecture prête, voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)) |

## Limites connues par collecteur ou source

| Source | Limites |
|---|---|
| **open-prices** | Données participatives : couverture très variable selon les magasins (de 0 à plus de 20 000 prix), relevés parfois anciens (`source.stale` au-delà de 90 jours). Les données produit d'Open Food Facts peuvent être erronées (signalées par `IMPLAUSIBLE_UNIT_PRICE`). La recherche par nom est sensible aux accents (variantes générées). Seuls les relevés de type `PRODUCT` sont exploités (pas les fruits et légumes en vrac de type `CATEGORY`). La validité des remises est inconnue : elles ne sont appliquées que le jour du constat. |
| **leclerc-prospectus** | Seulement les produits des catalogues en cours (promotions et mises en avant), pas l'assortiment complet ni les prix habituels des autres produits ; les catalogues changent environ tous les 15 jours. Le magasin doit avoir son tag OSM `website` de la forme `https://www.e.leclerc/mag/<nom>` (sinon `UNAVAILABLE`). L'API n'est pas documentée publiquement et peut changer : le test `npm run test:live` le détecte (structure de la page ou de la réponse inattendue = `ERROR`). Les produits à la coupe n'ont ni code-barres ni quantité (prix signalé sans prix au kg). Les offres par lot (« 2e à -68 % »), la carte E.Leclerc et les formules non reconnues sont affichées mais jamais appliquées. |
| **leclerc-drive** | leclercdrive.fr protégé par DataDome (403) ; l'identifiant Drive ne figure pas dans OSM (`UNRESOLVED`). |
| **carrefour-drive** | carrefour.fr protégé par un challenge Cloudflare (403) ; identifiant magasin déduit du tag OSM `website` (`INFERRED`, non vérifié). |
| **superu-drive** | coursesu.com et magasins-u.com bloqués par Cloudflare (403) ; identifiant `mXXXXX` déduit d'OSM quand le tag `website` existe. |
| **Nominatim** | 40 résultats au plus par requête (`truncated: true`, réduire le rayon), 1 requête/s, premier appel en ~5 s puis cache 7 jours. Complétude limitée à celle d'OSM. |
| **Overpass** (option) | Serveur public souvent saturé (502, plus de 30 s) : à n'utiliser qu'avec une instance dédiée. |
| **Accès aux prospectus** | L'API des catalogues répond 403 sans l'en-tête `Referer` du site des catalogues (comportement d'un navigateur). Le collecteur envoie ce `Referer` mais s'identifie honnêtement (`User-Agent: komparo-api/1.0 (contact)`), lit la page magasin et les catalogues (≈ 20 petites requêtes et 5 téléchargements de 1 à 2 Mo), met le résultat en cache mémoire 30 minutes et en MongoDB 6 h. Quelques requêtes par jour suffisent pour un usage personnel. |
| **Correspondance** | Taxonomie déterministe de 16 catégories alimentaires courantes, à enrichir. Hors catégorie connue, l'équivalence exige tous les mots de la recherche. |

Données © contributeurs OpenStreetMap et Open Food Facts (ODbL).
