import { MerchantSiteCollector } from '../merchant-site.collector';

export const carrefourCollector = new MerchantSiteCollector({
  id: 'carrefour-drive',
  label: 'Carrefour Drive',
  chain: 'carrefour',
  probeUrls: ['https://www.carrefour.fr/s?q=steak+hache', 'https://www.carrefour.fr/magasin/lormont'],
  accessTest: {
    testedAt: '2026-11-30',
    finding: 'carrefour.fr répond 403 (challenge Cloudflare « Vérifions que vous n\'êtes pas un robot ») aux requêtes HTTP et à un navigateur headless standard',
  },
  // https://www.carrefour.fr/magasin/market-bordeaux-grands-hommes -> market-bordeaux-grands-hommes
  merchantIdFromWebsite: (website) => website.match(/carrefour\.fr\/magasin\/([a-z0-9-]+)/i)?.[1] ?? null,
});
