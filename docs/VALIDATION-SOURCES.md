# Validation des sources (étapes 2 et 8)

Tous les résultats ci-dessous proviennent de tests **réellement exécutés** le 2026-11-30 depuis un poste en France (IP non AWS), sans aucun mécanisme de contournement (ni rotation d'IP, ni navigateur « furtif », ni résolution de captcha). Depuis les plages d'adresses AWS Lambda, les protections anti-robots sont en général plus strictes encore.

Pour rejouer les tests :

```bash
npm run probe:sources   # état HTTP de chaque source
npm run test:live       # tests Jest sur les sources réelles
npm run validate:live   # parcours complet local (handlers + MongoDB en mémoire + sources réelles)
```

## 1. Enseignes demandées

| Enseigne | URL testées | Requête HTTP simple | Navigateur headless standard (Playwright/Chromium) | Verdict |
|---|---|---|---|---|
| **E.Leclerc Drive** (alimentaire par magasin) | `www.leclercdrive.fr`, `fd12-courses.leclercdrive.fr/magasin-…/recherche.aspx` | 403, page DataDome « Please enable JS and disable any ad blocker » | 403 DataDome | ❌ **Non accessible** |
| E.Leclerc (site national) | `www.e.leclerc/recherche?q=steak haché` | 200 (≈ 0,3 s) | — | ⚠️ Accessible, mais catalogue national/marketplace non alimentaire (livres, couteaux…) : **aucun prix alimentaire par magasin** |
| **Carrefour** | `www.carrefour.fr/s?q=…`, `/magasin/lormont`, `/api/stores` | 403, challenge Cloudflare (`_cf_chl`, `challenge-platform`) | 403 « Vérifions ensemble que vous n'êtes pas un robot » | ❌ **Non accessible** |
| **Super U** | `www.coursesu.com/recherche?q=…`, `api.coursesu.com`, `www.magasins-u.com/magasin/…` | 403 « Attention Required! \| Cloudflare » | 403 « Sorry, you have been blocked » | ❌ **Non accessible** |

Points vérifiés pour chaque enseigne :

| Critère | Leclerc Drive | Carrefour | Super U |
|---|---|---|---|
| Sélection d'un magasin précis | Impossible (403) | Impossible (403) | Impossible (403) |
| Recherche de produits | Impossible | Impossible | Impossible |
| Prix / quantités / promotions | Impossible | Impossible | Impossible |
| Temps de réponse | 0,2 s (page de blocage) | 0,1 s (page de blocage) | 0,1 s (page de blocage) |
| Exécution dans Lambda | Non pertinente : bloquée dès le poste local | idem | idem |
| Contrainte | Protection DataDome | Protection Cloudflare (challenge JS) | Blocage Cloudflare |

**Conséquence** : conformément au cahier des charges (pas de contournement, fonctionnalités indisponibles signalées et non simulées), les collecteurs `leclerc-drive`, `carrefour-drive` et `superu-drive` sont implémentés et branchés dans le moteur. Ils identifient le catalogue du magasin quand c'est possible, puis renvoient le statut `UNAVAILABLE` avec la raison ci-dessus, **sans émettre de requête**. Le test `npm run test:live` échoue si l'un de ces sites devient accessible : c'est le signal pour développer le collecteur correspondant.

### Prospectus E.Leclerc (testé le 2026-12-01)

Les catalogues promotionnels de e.leclerc/prospectus sont servis par une API JSON, sans protection anti-robot.

| Élément | Constat |
|---|---|
| Code du magasin | La page `https://www.e.leclerc/mag/e-leclerc-sainte-eulalie` (tag OSM `website`) liste ses catalogues sous la forme `.../catalog/26G126G/0533` : `0533` = Sainte-Eulalie. |
| Métadonnées | `GET nos-catalogues-promos-v2-api.e.leclerc/{catalogue}/{magasin}` : dates de validité, `updatedDate`, `activities` (`101-` = hypermarché), `is_food`, `documentUid`. 13 catalogues pour Sainte-Eulalie. |
| Produits | `GET …/document/{documentUid}/products` : environ 300 produits par catalogue alimentaire, avec nom, marque, **prix, EAN, description (quantité et prix au kg)** et mécanique promotionnelle. |
| Accès | HTTP simple, 0,15 s. L'API répond **403 sans `Referer`** du site des catalogues et 200 avec, y compris avec un User-Agent honnête : aucune usurpation de navigateur n'est nécessaire. Le `robots.txt` de e.leclerc n'interdit que `/catalogue` (la page est `/prospectus`). L'API n'a pas de `robots.txt` (réponse 403 de son CDN). |
| Limites | Uniquement les produits des catalogues en cours (promotions et mises en avant), renouvelés environ tous les 15 jours : ce n'est pas l'assortiment complet. |

Interprétation des prix (vérifiée sur les lignes réelles) :

| `discountLabel` | `price` | Modélisation |
|---|---|---|
| `Prix simple` | prix en rayon | prix, sans promotion |
| `BRII %`, `BRII EURO`, `Prix simple barré` | prix **remisé** (`priceWithoutDiscount` = prix habituel) | prix habituel + remise immédiate valable pendant le catalogue (**appliquée**) |
| `TEL %`, `TEL EURO`, `TEL Xeme` | prix normal (`priceWithTEL` = prix après remise sur la carte E.Leclerc) | promotion fidélité (jamais appliquée) |
| `-X% sur le Xeme produit`, `X+Y OFFERTS`, `1 acheté, 1 offert` | prix unitaire ; le lot est décrit dans la description (« Par 2 : 4,05 € au lieu de 5,78 € ») | promotion conditionnelle (jamais appliquée) |

Contrôle de cohérence : la quantité n'est retenue que si elle redonne, à 3 % près, le prix au kg, au litre ou à la pièce affiché par le catalogue (« Le kg : 12,84 € », « Soit l'œuf : 0,22 € ») ; sinon elle reste inconnue. Exemple réel : « Beurre moulé doux 82 % » 2,89 € les 225 g = 12,84 €/kg, identique au catalogue. Le test `npm run test:live` rejoue cette vérification sur les données du jour.

## 2. Sources ouvertes retenues

| Source | Usage | Test | Résultat |
|---|---|---|---|
| **Nominatim** (OpenStreetMap) | Recherche de magasins | « Leclerc supermarket », « Carrefour supermarket », « Super U supermarket » dans une zone (`viewbox` + `bounded`) | ✅ 0,2 à 2,6 s par requête ; `brand:wikidata` fiable (Q1273376 Leclerc, Q217599/Q2689639… Carrefour, Q2529029 Système U) ; tag `website` exploitable (`magasins-u.com/…m95524`, `carrefour.fr/magasin/<slug>`). Limite : 40 résultats et 1 requête/s. |
| Overpass API | Recherche de magasins (option) | Requête `around:15000` | ⚠️ 35 s, puis **502 « server at capacity »** ; le serveur public réserve son usage aux outils humains. Laissé en option (`STORE_LOCATOR=overpass`, `OVERPASS_URL` pour une instance dédiée). |
| **Open Prices** (Open Food Facts, ODbL) | Prix | `/api/v1/products?product_name__like=…`, puis `/api/v1/prices?product_code__in=…&location_osm_id=…` | ✅ 0,1 à 1,7 s ; prix rattachés au **même objet OSM** que le magasin (correspondance exacte), datés, avec preuve (ticket ou étiquette) et page de vérification. Limite : données participatives et clairsemées (ex. Leclerc Clichy : 21 520 prix ; la plupart des magasins de Bordeaux : 1 à 8 prix), parfois anciennes. Recherche sensible aux accents (d'où des variantes de termes). |

## 3. Validation finale de bout en bout (étape 8, sans AWS)

`npm run validate:live -- 48.897 2.325 3 "steak haché 5%" "lait demi-écrémé" "beurre doux" "oeufs plein air" "sucre en poudre" "huile d'olive" "pâtes" "3256224621522"`. Les handlers réels sont appelés, avec MongoDB en mémoire et les sources réelles.

- **Magasins** : 8 trouvés à moins de 3 km (2 E.Leclerc, 3 Carrefour, 3 Super U) en 4,5 à 7,9 s au premier appel, puis servis depuis le cache.
- **Comparaisons** : 0,5 à 1,7 s au premier appel, 5 à 13 ms depuis le cache.
- **Exemple « steak haché 5% »** : 6 produits équivalents (Leclerc Clichy et Carrefour Market Batignolles). Le moins cher est « Steak haché pur bœuf 5% » à 4,49 € les 250 g, soit **17,96 €/kg**, relevé le 2026-02-14 ([prix 218723](https://prices.openfoodfacts.org/prices/218723)). Calcul vérifié à la main : 4,49 × 1000 / 250 = 17,96.
- Chaque prix renvoyé contient l'URL Open Prices du relevé, permettant de vérifier qu'il correspond à la source.
- Les sources Drive ressortent toutes en `UNAVAILABLE`, et la réponse est marquée `partial: true`.

Problèmes révélés par les données réelles, puis corrigés et couverts par des tests de non-régression :

| Cas réel | Correction |
|---|---|
| « Epinards hachés à la crème fraîche » similaire à « steak haché » | Pour être similaire, un produit doit contenir le mot qui désigne le produit recherché (premier mot de la recherche). |
| « Frites… pom'steak », « Pop corn sucre de canne », « Pâte à sucre », « Pepsi Zéro sucres », vinaigrette à l'huile d'olive | Les exclusions de catégorie s'appliquent même hors correspondance ; « sans » n'est plus mis au singulier (« san »). |
| Beurres allégés (60 %, « léger ») équivalents à « beurre doux » | Critère `reducedFat` pour la catégorie beurre. |
| Sucre en morceaux équivalent à « sucre en poudre » | Critère `sugarForm`. |
| « Oeufs plein air » déclaré « 100 pcs » à 3,64 € (fiche Open Food Facts erronée) : 0,04 €/œuf | Contrôle de vraisemblance par catégorie : la donnée est signalée (`IMPLAUSIBLE_UNIT_PRICE`) et exclue du « moins cher », jamais corrigée. |

Les tests unitaires et d'intégration utilisent des **réponses réelles enregistrées** (`tests/fixtures/`). Ils valident le code, **pas** la disponibilité des sources. Seuls `npm run test:live` et `npm run validate:live` valident la collecte réelle.
