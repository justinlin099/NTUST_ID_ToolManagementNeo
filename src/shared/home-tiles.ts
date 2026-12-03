import type { Tile } from './types';

// Form URLs come from the supplied 1.0.0.38 executable; social URLs from its home QR codes.
export const legacyHomeTiles: Tile[] = [
  ['woodworking', '危險木工機具使用', 'https://forms.gle/qfrWPfrfi1pJKkQZ6'],
  ['materials', '領材料', 'https://forms.gle/w1exHgXau1tomvqD6'],
  [
    'lockers',
    '置物櫃',
    'https://docs.google.com/spreadsheets/d/1Z62shkzM5L-JKljw33f_p7CiabPQTGgkATKSIziBQmE/edit#gid=0',
  ],
  ['storage', '大型暫放區', 'https://forms.gle/9KJQqMg3HTzxXaZv6'],
  ['line', '工廠 LINE', 'https://lin.ee/aYC9N70'],
  ['instagram', '工廠 Instagram', 'https://www.instagram.com/ttid_factory?utm_source=qr'],
].map(([id, title, target], order) => ({
  id: `legacy-${id}`,
  title,
  subtitle: '',
  kind: 'url',
  target,
  icon: 'link',
  color: 'blue',
  enabled: true,
  order: order + 4,
}));
