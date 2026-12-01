import { MerchantSiteCollector } from '../merchant-site.collector';

export const superUCollector = new MerchantSiteCollector({
  id: 'superu-drive',
  label: 'Courses U (Super U)',
  chain: 'superu',
  probeUrls: ['https://www.coursesu.com/recherche?q=steak', 'https://www.magasins-u.com/magasin/superu-eysines.m95524'],
  accessTest: {
    testedAt: '2026-11-30',
    finding: 'coursesu.com et magasins-u.com répondent 403 (blocage Cloudflare « Sorry, you have been blocked ») aux requêtes HTTP et à un navigateur headless standard',
  },
  // https://www.magasins-u.com/magasin/superu-eysines.m95524 -> m95524
  merchantIdFromWebsite: (website) => website.match(/magasins-u\.com\/magasin\/[a-z0-9-]+\.(m\d+)/i)?.[1] ?? null,
});
