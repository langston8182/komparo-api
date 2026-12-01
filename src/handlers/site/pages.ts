import { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { config } from '../../config/env';

/**
 * Pages publiques exigées par Google (écran de consentement OAuth). Contenu statique, sans authentification
 * ni base de données. Le contenu décrit les traitements réels de Komparo (voir docs/ARCHITECTURE.md).
 */

const DEFAULT_CONTACT = 'cyril.marchive@gmail.com';
const UPDATED = '1 décembre 2026';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Contact affiché : `CONTACT_EMAIL` si c'est une adresse valide, sinon l'adresse par défaut. */
export function contactEmail(): string {
  const value = config.contactEmail.trim();
  return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(value) ? value : DEFAULT_CONTACT;
}

function page(title: string, body: string): APIGatewayProxyStructuredResultV2 {
  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Komparo</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; max-width: 760px; margin: 0 auto; padding: 24px 20px 64px; }
  h1 { font-size: 1.9rem; margin-bottom: .25rem; }
  h2 { font-size: 1.2rem; margin-top: 2rem; }
  nav a { margin-right: 14px; }
  .muted { opacity: .7; font-size: .9rem; }
  a { color: #0b6bcb; }
  @media (prefers-color-scheme: dark) { a { color: #8ab4f8; } }
</style>
</head>
<body>
<nav><a href="/">Komparo</a><a href="/confidentialite">Confidentialité</a><a href="/conditions">Conditions</a></nav>
<h1>${title}</h1>
${body}
<p class="muted">Dernière mise à jour : ${UPDATED}.</p>
</body>
</html>`;
  return {
    statusCode: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      'x-content-type-options': 'nosniff',
    },
    body: html,
  };
}

const links = `<p><a href="/confidentialite">Politique de confidentialité</a> · <a href="/conditions">Conditions d'utilisation</a></p>`;

export const home = async () => {
  const contact = escapeHtml(contactEmail());
  return page(
    'Komparo',
    `<p>Komparo est une application Android personnelle qui compare les prix de produits alimentaires entre les supermarchés proches de vous (E.Leclerc, Carrefour, Super U).</p>
<ul>
  <li>Recherche des magasins autour de votre position.</li>
  <li>Comparaison d'un produit dans plusieurs magasins, avec le prix au kilo, au litre ou à l'unité.</li>
  <li>Promotions, sources et dates des prix indiquées pour chaque résultat.</li>
  <li>Connexion avec votre compte Google.</li>
</ul>
<p>Contact : <a href="mailto:${contact}">${contact}</a></p>
${links}`,
  );
};

export const privacy = async () => {
  const contact = escapeHtml(contactEmail());
  return page(
    'Politique de confidentialité',
    `<p>Cette politique explique quelles données l'application Android Komparo traite, pourquoi, et comment les faire supprimer.</p>

<h2>Données traitées</h2>
<ul>
  <li><strong>Compte</strong> : en vous connectant avec Google, nous recevons votre adresse e-mail, votre nom et un identifiant de compte. Nous ne recevons jamais votre mot de passe Google. Seul l'identifiant de compte est utilisé par l'API pour rattacher vos préférences.</li>
  <li><strong>Préférences</strong> : enseignes choisies, rayon de recherche, magasins favoris et critère de tri.</li>
  <li><strong>Recherches</strong> : le produit recherché et les magasins sélectionnés sont traités pour calculer la comparaison. Ils ne sont pas rattachés à votre compte, mais ils apparaissent dans les journaux techniques (voir plus bas).</li>
  <li><strong>Position</strong> : avec votre autorisation, la position envoyée sert uniquement à trouver les magasins proches. Elle n'est pas enregistrée avec votre compte. Seule la zone de recherche, arrondie à environ 1 km et sans lien avec vous, est conservée quelques jours pour éviter de répéter la recherche.</li>
  <li><strong>Tickets de caisse</strong> : si vous importez un ticket, la photo ou le PDF est envoyé au service d'analyse d'images Amazon Bedrock (AWS, Europe) pour en lire les lignes, puis <strong>n'est pas conservé</strong>. Seuls le magasin, la date, le total et les lignes que vous avez vérifiées sont enregistrés avec votre compte ; ils restent privés et ne servent qu'à vos propres comparaisons. Vous pouvez supprimer chaque ticket depuis l'application.</li>
</ul>

<h2>Pourquoi ces données</h2>
<p>Pour faire fonctionner l'application : trouver les magasins, comparer les prix et retrouver vos préférences. Elles ne sont ni vendues, ni utilisées pour de la publicité ou du profilage.</p>

<h2>Hébergement et prestataires</h2>
<ul>
  <li>Connexion : Google (fournisseur de connexion) et Amazon Cognito (AWS).</li>
  <li>API, traitement et journaux techniques : AWS (région Europe, Paris). Lecture des tickets de caisse : Amazon Bedrock (AWS, traitement dans l'Union européenne).</li>
  <li>Base de données : MongoDB Atlas (préférences, tickets de caisse vérifiés, magasins connus et résultats de recherche mis en cache quelques heures).</li>
  <li>Sources de données publiques : OpenStreetMap (recherche de magasins, la zone de recherche leur est transmise depuis nos serveurs, sans votre identité), Open Prices / Open Food Facts (prix et produits) et pages publiques des enseignes (catalogues promotionnels). Aucune donnée personnelle ne leur est transmise.</li>
</ul>
<p>Ces prestataires traitent les données pour notre compte uniquement.</p>

<h2>Journaux techniques</h2>
<p>Pour diagnostiquer les erreurs, les serveurs enregistrent le produit recherché, le nombre de magasins interrogés, les durées et un identifiant de corrélation, sans votre e-mail ni votre position. Ces journaux sont conservés 14 jours au plus.</p>

<h2>Conservation et suppression</h2>
<p>Vos préférences et vos tickets de caisse sont conservés tant que vous ne les supprimez pas ou que votre compte existe. Les résultats de recherche en cache sont supprimés automatiquement après quelques heures et les zones de recherche après quelques jours. Pour supprimer votre compte et vos données, écrivez à <a href="mailto:${contact}">${contact}</a> : la suppression est faite sans frais.</p>

<h2>Vos droits</h2>
<p>Vous pouvez demander l'accès à vos données, leur correction ou leur suppression à tout moment à <a href="mailto:${contact}">${contact}</a>.</p>`,
  );
};

export const terms = async () => {
  const contact = escapeHtml(contactEmail());
  return page(
    "Conditions d'utilisation",
    `<p>En utilisant Komparo, vous acceptez les conditions ci-dessous.</p>

<h2>Service</h2>
<p>Komparo est un projet personnel fourni gratuitement, tel quel et sans garantie de disponibilité. Il peut être modifié ou arrêté à tout moment.</p>

<h2>Prix et informations affichés</h2>
<ul>
  <li>Les prix proviennent de sources tierces : catalogues promotionnels publiés par les enseignes et relevés collaboratifs d'Open Prices (Open Food Facts). Ils sont <strong>indicatifs</strong>, peuvent être anciens ou incomplets, et ne couvrent pas tout l'assortiment d'un magasin.</li>
  <li>Chaque résultat indique sa source, sa date et, le cas échéant, sa période de validité. Vérifiez le prix en magasin avant d'acheter.</li>
  <li>Les promotions soumises à condition (lot, carte de fidélité) sont signalées mais ne sont pas appliquées au prix affiché.</li>
</ul>

<h2>Marques et données tierces</h2>
<p>E.Leclerc, Carrefour et Super U sont des marques de leurs propriétaires, avec lesquels Komparo n'a aucun lien. Les données de magasins proviennent d'OpenStreetMap (© les contributeurs d'OpenStreetMap, licence ODbL) et les données de produits et de prix d'Open Food Facts (licence ODbL).</p>

<h2>Responsabilité</h2>
<p>Komparo ne peut être tenu responsable d'une différence entre un prix affiché et le prix réel en magasin, ni d'une indisponibilité du service.</p>

<h2>Compte et utilisation</h2>
<p>La connexion se fait avec votre compte Google. Vous vous engagez à ne pas surcharger le service ni à en contourner les limites d'utilisation.</p>

<h2>Contact</h2>
<p><a href="mailto:${contact}">${contact}</a></p>
${links}`,
  );
};
