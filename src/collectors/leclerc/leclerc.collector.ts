import { MerchantSiteCollector } from '../merchant-site.collector';

/** E.Leclerc Drive : l'alimentaire par magasin n'est publié que sur leclercdrive.fr. */
export const leclercCollector = new MerchantSiteCollector({
  id: 'leclerc-drive',
  label: 'E.Leclerc Drive',
  chain: 'leclerc',
  probeUrls: ['https://www.leclercdrive.fr/', 'https://fd12-courses.leclercdrive.fr/'],
  accessTest: {
    testedAt: '2026-11-30',
    finding:
      'leclercdrive.fr répond 403 (protection DataDome) aux requêtes HTTP et à un navigateur headless standard ; ' +
      "e.leclerc n'expose que le catalogue national non alimentaire",
  },
  // https://www.e.leclerc/mag/e-leclerc-bruges-jean-pommies : page magasin, pas l'identifiant Drive (ex. 033101).
  merchantIdFromWebsite: (website) => website.match(/leclercdrive\.fr\/magasin-(\d{6})/)?.[1] ?? null,
});
