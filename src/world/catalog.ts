// Quillmoor Home, its factories and its products are invented.
export interface Product {
  sku: string; name: string; factory: string; alias: string; code: string | null
  hs: string; volume: number; cost: number; price: number; pack: number
}
export interface Factory {
  id: string; name: string; country: string; currency: 'USD' | 'EUR'; bank: string; style: Style; port: string; transit: number; terms: number
}
export type Style = 'plain' | 'portuguese' | 'cartons' | 'dozens' | 'turkish' | 'stacked'

export const COMPANY = 'Quillmoor Home'

export const factories: Factory[] = [
  { id: 'F1', name: 'Ninh Phu Ceramics Co.', country: 'Vietnam', currency: 'USD', bank: 'VN-0711-4420-1186', style: 'plain', port: 'Hai Phong', transit: 26, terms: 30 },
  { id: 'F2', name: 'Olaria Vale Verdelho, Lda', country: 'Portugal', currency: 'EUR', bank: 'PT50-0091-2207-5518-3', style: 'portuguese', port: 'Leixoes', transit: 14, terms: 30 },
  { id: 'F3', name: 'Qingwan Lighting Works', country: 'China', currency: 'USD', bank: 'CN-6602-1180-9045', style: 'cartons', port: 'Ningbo', transit: 21, terms: 14 },
  { id: 'F4', name: 'Sethia Loom Works', country: 'India', currency: 'USD', bank: 'IN-3390-0027-6614', style: 'dozens', port: 'Mundra', transit: 24, terms: 30 },
  { id: 'F5', name: 'Karaburan Cam Atolyesi', country: 'Turkey', currency: 'EUR', bank: 'TR33-0006-1005-1978-6', style: 'turkish', port: 'Izmir', transit: 17, terms: 14 },
  { id: 'F6', name: 'Jepun Rotan Studio', country: 'Indonesia', currency: 'USD', bank: 'ID-8812-5503-7721', style: 'stacked', port: 'Semarang', transit: 25, terms: 30 },
]

/** Duty by customs code, in basis points of the goods value. Rates are invented for the exercise. */
export const duty: Record<string, number> = { '6911.10': 1200, '6912.00': 980, '9405.21': 390, '6304.92': 630, '5702.42': 410, '7013.49': 1130, '4602.12': 500 }

const p = (factory: string, sku: string, name: string, alias: string, code: string | null, hs: string, volume: number, cost: number, price: number, pack: number): Product =>
  ({ factory, sku, name, alias, code, hs, volume, cost, price, pack })

/** volume in cubic centimetres, cost in cents of the factory's currency, price in US cents */
export const products: Product[] = [
  p('F1', 'MUG-SPK-350', 'Speckled stoneware mug, 350 ml', 'S/WARE MUG SPECKLE 12OZ', 'NP-2207', '6912.00', 1900, 215, 1800, 24),
  p('F1', 'BWL-RAM-900', 'Ramen bowl, 900 ml', 'DEEP NOODLE BOWL 32OZ', 'NP-3110', '6912.00', 4100, 390, 2800, 12),
  p('F1', 'PLT-DIN-27', 'Dinner plate, 27 cm', 'FLAT PLATE 10.5IN REACTIVE GLAZE', 'NP-1450', '6911.10', 2600, 340, 2400, 12),
  p('F1', 'VAS-BUD-18', 'Bud vase, 18 cm', 'VASE SLIM H18 MATT', 'NP-5031', '6912.00', 2200, 280, 2600, 24),
  p('F2', 'JUG-OAT-1L', 'Oat glaze jug, 1 litre', 'JARRO GRES AVEIA 1L', null, '6912.00', 5200, 760, 4800, 8),
  p('F2', 'DSH-BAK-30', 'Baking dish, 30 cm', 'ASSADEIRA GRES 30CM', null, '6912.00', 6800, 980, 5800, 6),
  p('F2', 'BWL-SAL-28', 'Salad bowl, 28 cm', 'SALADEIRA GRES 28CM', null, '6912.00', 8200, 1120, 6400, 4),
  p('F2', 'CUP-ESP-90', 'Espresso cup, 90 ml', 'CHAVENA CAFE 9CL', null, '6911.10', 700, 230, 1600, 24),
  p('F3', 'LMP-TBL-ARC', 'Arc table lamp', 'QW-88 DESK LIGHT CURVED BRASS', 'QW88', '9405.21', 15000, 1850, 11900, 6),
  p('F3', 'LMP-PEN-DOM', 'Dome pendant lamp', 'QW-41 HANGING SHADE DOME 35', 'QW41', '9405.21', 23000, 2240, 14900, 4),
  p('F3', 'LMP-FLR-TRI', 'Tripod floor lamp', 'QW-60 STANDING LIGHT 3 LEG', 'QW60', '9405.21', 31000, 3380, 21900, 2),
  p('F4', 'THR-WOL-STR', 'Striped wool throw', 'WOVEN BLANKET STRIPE 130X170', 'SLW/T/09', '6304.92', 7600, 1460, 8900, 12),
  p('F4', 'CSH-LIN-50', 'Linen cushion cover, 50 cm', 'CUSHION CVR FLAX 20X20IN', 'SLW/C/14', '6304.92', 900, 410, 3400, 12),
  p('F4', 'RUG-RUN-240', 'Runner rug, 240 cm', 'FLOOR RUNNER HANDLOOM 80X240', 'SLW/R/03', '5702.42', 17000, 2950, 15900, 12),
  p('F5', 'GLS-TUM-300', 'Ribbed tumbler, 300 ml', 'SU BARDAGI FITILLI 30CL', null, '7013.49', 900, 145, 1400, 24),
  p('F5', 'GLS-CAR-1L', 'Glass carafe, 1 litre', 'SURAHI 1L SEFFAF', null, '7013.49', 3900, 520, 3900, 12),
  p('F5', 'GLS-VAS-30', 'Smoked glass vase, 30 cm', 'VAZO FUME 30CM', null, '7013.49', 8800, 890, 5900, 6),
  p('F6', 'BSK-LAU-60', 'Laundry basket with lid', 'KERANJANG ROTAN TUTUP H60', 'JR-L60', '4602.12', 42000, 1580, 11900, 2),
  p('F6', 'BSK-BRD-28', 'Bread basket, 28 cm', 'OVAL TRAY RATTAN 28', 'JR-B28', '4602.12', 3300, 330, 2900, 12),
  p('F6', 'TRY-SRV-45', 'Serving tray, 45 cm', 'ROUND TRAY W/ HANDLE 45', 'JR-T45', '4602.12', 7100, 640, 4900, 6),
]
export const productBySku = new Map(products.map(x => [x.sku, x]))
export const factoryById = new Map(factories.map(x => [x.id, x]))
