# Architecture de Komparo API (V1)

## Vue d'ensemble

```
Android ──HTTPS──▶ API Gateway HTTP API (throttling 5 req/s, rafale 10)
                       │
                       ▼
        Lambda par route (Node 22, arm64) ── utils/handler.ts : corrélation, auth Cognito, validation, erreurs
                       │
          ┌────────────┼────────────────────────────┐
          ▼            ▼                            ▼
   services/stores  services/comparison        preferences
          │            │
          │            ├─ domain/ (pur, testé) : query · categories · attributes · matching
          │            │                         units · pricing · promotions · ranking
          │            ├─ collectors/runner : parallèle, délai, 1 retry, résultats partiels, cache
          │            │     ├─ open-prices   (AVAILABLE)    ──▶ prices.openfoodfacts.org
          │            │     ├─ leclerc-prospectus (AVAILABLE) ──▶ e.leclerc (page magasin) + API des catalogues
          │            │     ├─ leclerc-drive (UNAVAILABLE)  ✕ aucune requête (DataDome)
          │            │     ├─ carrefour-drive (UNAVAILABLE) ✕ aucune requête (Cloudflare)
          │            │     └─ superu-drive  (UNAVAILABLE)  ✕ aucune requête (Cloudflare)
          │            └─ ai/ (facultatif, désactivé par défaut)
          ▼
   locators/ : Nominatim (défaut) | Overpass (option)  ──▶ OpenStreetMap
                       │
                       ▼
             MongoDB Atlas M0 : stores · store_searches (TTL) · search_cache (TTL) · preferences
```

Il n'y a aucun serveur permanent, ni VPC ni NAT Gateway : les Lambdas sortent directement sur Internet vers Atlas (TLS) et vers les sources.

## Choix structurants

| Sujet | Choix | Justification |
|---|---|---|
| Langage | TypeScript, comme GymPulse | Cohérence. Les besoins (HTTP parallèle, JSON) sont bien couverts par Node et `fetch`. Un second langage n'apporterait rien. |
| Exécution | Synchrone | Mesures réelles : stores ≈ 5 s au premier appel (puis cache), compare ≈ 0,5 à 1,7 s. Les délais sont bornés : collecteur 8 s, échéance globale 20 s, Lambda 28 s, sous la limite de 30 s d'HTTP API. L'exécution asynchrone (`/comparisons/jobs`) n'est pas nécessaire en V1. |
| Parallélisme | `Promise.all` de tâches isolées (`collectors/runner.ts`) | Chaque tâche a son `AbortController`, son délai et son rapport. Une erreur ne se propage jamais. |
| Nouvelles tentatives | 1 nouvelle tentative avec backoff de 250 ms, uniquement pour réseau, 429 et 5xx (`utils/http.ts`) | Robustesse sans multiplier les appels. |
| Partage d'appels | Mémoïsation par comparaison (`ctx.memo`) | La recherche de codes-barres Open Prices est indépendante du magasin : elle est faite une seule fois pour N magasins. |
| Nominatim | Départs espacés de 1,1 s, en parallèle | Respecte la limite d'1 requête/s. Le temps passe de 14,5 s à 4,5 s. |
| Identifiants | `storeId = <enseigne>-<n|w|r><id OSM>` | Déterministes et stables, ils permettent de joindre Open Prices directement (`location_osm_id`). |

## Ajouter une enseigne

1. Ajouter sa définition dans `domain/chains.ts` (Wikidata, motif de nom, requêtes Nominatim, formats) et son identifiant dans `CHAIN_IDS`.
2. Créer `collectors/<enseigne>/<enseigne>.collector.ts` qui implémente `ProductCollector` (`catalogFor`, `search`, `availability`).
3. L'enregistrer dans `collectors/registry.ts`.

Le moteur (`services/comparison.ts`, `domain/*`) n'est pas modifié.

## Correspondance magasin ↔ catalogue

Chaque magasin porte une liste `catalogs[]`, avec un élément par collecteur :

| `mapping` | Signification |
|---|---|
| `EXACT` | Même objet OSM (Open Prices) |
| `SHARED` | Catalogue commun à plusieurs magasins (prévu pour les Drive, non utilisé en V1) |
| `INFERRED` | Identifiant déduit du tag OSM `website` (ex. Super U `m95524`, Carrefour `market-paris-batignolles`), **non vérifié** |
| `UNRESOLVED` | Catalogue non déterminé |

## Moteur de comparaison

1. **Interprétation** (`domain/query.ts`) : jetons normalisés (sans accents, au singulier), code-barres EAN, catégorie (taxonomie déterministe de 16 catégories), critères (`fatPercentage`, `organic`, `storageType`, `milkFat`, `butterSalt`, `reducedFat`, `eggRearing`, `sugarForm`, `animal`), termes de recherche plein texte (4 au plus).
2. **Correspondance** (`domain/matching.ts`) :
   - `IDENTICAL` : même EAN ;
   - `EQUIVALENT` : catégorie reconnue (ou tous les mots) et **tous** les critères demandés vérifiés ;
   - `SIMILAR` : un critère diffère ou ne peut pas être vérifié ;
   - `NOT_COMPARABLE` : exclusion de catégorie (plat préparé, dérivé) ou mot principal absent.

   Chaque résultat détaille `checked`, `mismatched` et `unknown`. La seule similarité des noms ne suffit jamais à conclure à l'équivalence.
3. **Prix** (`domain/pricing.ts`, `domain/units.ts`) : quantités (`4 x 125 g`, `1,5 L`, `6x33cl`, `12 oeufs`…), prix au kg, au litre et à l'unité, prix d'un conditionnement, réductions en pourcentage ou en montant. Tous les montants sont arrondis au centime de façon déterministe, et les mesures différentes ne sont jamais comparées.
4. **Promotions** (`domain/promotions.ts`) : `PERCENT_OFF`, `AMOUNT_OFF`, `NEW_PRICE`, `CONDITIONAL`, `LOYALTY`, `UNKNOWN`, avec période de validité et date de constat. Seule la meilleure réduction **immédiate, inconditionnelle et valide ce jour** est appliquée, sans cumul. Chaque promotion non appliquée porte sa raison : `CONDITIONAL`, `LOYALTY_REQUIRED`, `EXPIRED`, `VALIDITY_UNKNOWN`…
5. **Qualité** : `UNKNOWN_QUANTITY`, `STALE_PRICE` (plus de 90 jours), `IMPLAUSIBLE_UNIT_PRICE` (hors fourchette de la catégorie). Les données douteuses sont signalées, jamais corrigées, et exclues du « moins cher ».
6. **Classement** (`domain/ranking.ts`) : les résultats sont groupés par paliers (identiques/équivalents, puis similaires, puis non comparables), et le critère choisi trie chaque palier (`NORMALIZED_PRICE`, `PACKAGE_PRICE` ou `MATCH`). Le tri est déterministe. `cheapest` donne le plus petit prix normalisé de la mesure dominante parmi les équivalents, avec ses critères et une explication.

## Données (MongoDB Atlas M0)

| Collection | Contenu | Index | Volume |
|---|---|---|---|
| `stores` | Magasins, coordonnées GeoJSON, catalogues | `storeId` unique, `location` 2dsphere + `chain` | Quelques centaines de documents |
| `store_searches` | Zones explorées par enseigne | `(key, chain)` unique, TTL `expiresAt` (7 jours) | Très faible |
| `search_cache` | Produits normalisés par (collecteur, magasin exact, requête) | `key` unique, TTL `expiresAt` (6 h) | 60 produits au plus par entrée, purge automatique |
| `preferences` | Enseignes, rayon, magasins favoris, tri | `userId` unique | 1 document |

Le cache tient compte du magasin exact et de la requête normalisée, et conserve `collectedAt`. Sa durée est configurable (`SEARCH_CACHE_TTL_MINUTES`, 0 pour le désactiver) et `forceRefresh` permet de l'ignorer. Les échecs ne sont pas mis en cache. MongoDB ne contient **aucun catalogue complet**.

## Sécurité

- Chaque route, sauf `/v1/health` et `/v1/openapi.json`, exige un jeton d'accès **Cognito** vérifié dans la Lambda (signature, émetteur, client, expiration).
- Le pool Cognito est créé à la main, comme GymPulse (Google comme seul fournisseur, client public code + PKCE, sans mot de passe) ; ses identifiants publics sont dans `custom.cognito` de `serverless.yml`. Les jetons des applications déclarées dans `extraClients` (Kaddie) sont acceptés au même titre, après vérification de la signature, du pool, du client et de l'expiration.
- Aucun secret n'est embarqué dans l'application Android : celle-ci ouvre la connexion Google (AppAuth) et rafraîchit son jeton.
- `x-user-id` est accepté en `dev` uniquement.
- Validation stricte de tous les paramètres : motifs d'identifiants, bornes, 10 magasins au plus, corps limité à 64 Ko.
- Limites de débit HTTP API et concurrence réservée (`compareProducts` : 5, `searchStores` : 3).
- Connexion MongoDB en TLS (`mongodb+srv`). L'URI est fournie au déploiement, depuis Secrets Manager en CI, et n'est jamais versionnée.
- Rôle IAM minimal : logs uniquement, car aucune Lambda n'appelle d'autre service AWS.

## Observabilité

Les logs sont des lignes JSON (`level`, `event`, `correlationId`, `searchId`, `route`, `ts`). Événements émis :

| Événement | Données |
|---|---|
| `comparison.started` | Requête normalisée, catégorie, nombre de magasins et de tâches |
| `collector.done` | Statut, durée, nombre de résultats, cache |
| `collector.failed` | Statut et message |
| `comparison.done` | Nombre de résultats, exclus, `partial`, décompte par statut |
| `stores.located` / `stores.locator_failed` | Localisateur, enseignes, nombre de magasins, durée |

Les logs ne contiennent ni HTML, ni jeton, ni position de l'utilisateur. Leur rétention est de 3 jours (dev) et 14 jours (prod).

## IA

`ai/types.ts` définit l'interface `AiProvider` (OpenAI, Bedrock…) ; `AI_PROVIDER=none` est la valeur par défaut. L'IA n'est appelée que si les règles n'ont reconnu aucune catégorie, dans la limite de `AI_MAX_CALLS_PER_REQUEST`, et son échec est ignoré. Elle ne peut proposer que des termes de recherche et des critères, **jamais** de prix, d'URL, de produit ni de promotion.

## Évolutions prévues (non implémentées)

- **V2 — Paniers** : `compareProducts` est déjà une composition « requête → tâches → résultats ». Un panier sera une liste de requêtes sur les mêmes magasins, réutilisant `runCollectors` (avec mémoïsation et cache) puis une agrégation par magasin (`cheapest` par ligne, produits manquants = lignes sans équivalent, substitutions = `SIMILAR`).
- **V3 — Optimisation** : `distanceKm` est déjà calculée. Les préférences sont extensibles, et le classement peut intégrer un coût de déplacement.
- **V4 — Historique et alertes** : `search_cache` contient déjà des relevés datés et sourcés. Une collection d'historique alimentée par une collecte ciblée (EventBridge Scheduler, quelques magasins favoris) pourra s'y ajouter sans changer les collecteurs.
- **Nouvelles sources** : si un Drive devient accessible légitimement (API partenaire, accord), il suffira d'implémenter `search()` dans son collecteur.
