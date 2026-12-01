import { contactEmail, home, privacy, terms } from '../../src/handlers/site/pages';

const original = process.env.CONTACT_EMAIL;
afterEach(() => {
  if (original === undefined) delete process.env.CONTACT_EMAIL;
  else process.env.CONTACT_EMAIL = original;
});

describe('pages publiques', () => {
  it.each([
    ['accueil', home, 'Komparo'],
    ['confidentialité', privacy, 'Politique de confidentialité'],
    ['conditions', terms, "Conditions d'utilisation"],
  ])('sert la page %s en HTML, sans authentification ni base', async (_name, handler, title) => {
    const res: any = await handler();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.body).toContain(`<h1>${title}</h1>`);
    expect(res.body).toContain('href="/confidentialite"');
    expect(res.body).toContain('href="/conditions"');
  });

  it('la politique cite les données et prestataires réellement utilisés', async () => {
    const res: any = await privacy();
    for (const word of ['Google', 'Amazon Cognito', 'MongoDB Atlas', 'OpenStreetMap', 'Open Prices', 'Position', 'journaux', 'suppression']) {
      expect(res.body).toContain(word);
    }
  });

  it("les conditions rappellent que les prix sont indicatifs et citent les licences", async () => {
    const res: any = await terms();
    for (const word of ['indicatifs', 'ODbL', 'E.Leclerc', 'Carrefour', 'Super U']) expect(res.body).toContain(word);
  });

  it('affiche CONTACT_EMAIL, échappé, sinon l’adresse par défaut', async () => {
    process.env.CONTACT_EMAIL = 'moi@example.org';
    expect(contactEmail()).toBe('moi@example.org');
    expect(((await home()) as any).body).toContain('mailto:moi@example.org');
    process.env.CONTACT_EMAIL = '<script>alert(1)</script>@x.fr';
    expect(contactEmail()).toBe('cyril.marchive@gmail.com');
    expect(((await home()) as any).body).not.toContain('<script>');
    delete process.env.CONTACT_EMAIL;
    expect(contactEmail()).toBe('cyril.marchive@gmail.com');
  });
});
