// Central content/config for the site. Edit values here, not in components.

export const band = {
  name: "Swallow's Rose",
  origin: 'Bayerischer Wald',
  // Steht im Footer. Im Impressum steht swallowsrose@web.de (leitet an booking@ weiter).
  bookingEmail: 'booking@swallowsrose.com',
  bookingPhone: '+49 171 2262714',
};

export const album = {
  title: 'The Beginning',
  releaseDate: '2026-03-06',
  releaseLabelDE: '6. März 2026',
  releaseLabelEN: 'March 6th, 2026',
  orderUrl: 'https://shop.uncle-m.com/cat/index/sCategory/2233',
  label: 'Uncle M Music',
};

export const links = {
  instagram: 'https://www.instagram.com/swallowsrose/',
  youtube: 'https://www.youtube.com/channel/UCWJp8pyROUpRSmTRXNFiTxA',
  // TODO: Apple-Music-Artist-URL ergänzen, sobald verfügbar.
  appleMusic: '#',
  shop: 'https://shop.uncle-m.com/cat/index/sCategory/2233',
  bandcamp: 'https://unclem.bandcamp.com/album/the-beginning',
};

// Spotify artist embed — wird erst nach Klick geladen (DSGVO, siehe Music.astro).
export const spotifyEmbedSrc =
  'https://open.spotify.com/embed/artist/6tJMwSfznqmbuudBww2qUw?utm_source=generator&theme=0';

export type Member = {
  name: string;
  role: string;
  /** path under /public */
  photo: string;
};

// Fotos aus dem picdrop-Set zuschneiden und unter dem jeweiligen Pfad ablegen:
// https://www.picdrop.com/flogge/gd7DKjaWCw
export const members: Member[] = [
  { name: 'Dominik', role: 'Vocals', photo: '/img/band/dominik.jpg' },
  { name: 'Manuel', role: 'Rhythm Guitar / Backing Vocals', photo: '/img/band/manuel.jpg' },
  { name: 'Korbi', role: 'Bass / Backing Vocals', photo: '/img/band/korbi.jpg' },
  { name: 'Fabi', role: 'Lead Guitar', photo: '/img/band/fabi.jpg' },
  { name: 'Michael', role: 'Drums', photo: '/img/band/michael.jpg' },
];

export const nav = [
  { href: '#music', labelDE: 'Musik', labelEN: 'Music' },
  { href: '#about', labelDE: 'Band', labelEN: 'Band' },
  { href: '#tour', labelDE: 'Tour', labelEN: 'Tour' },
  { href: '#merch', labelDE: 'Merch', labelEN: 'Merch' },
  { href: '#contact', labelDE: 'Kontakt', labelEN: 'Contact' },
] as const;
