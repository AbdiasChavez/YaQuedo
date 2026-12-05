(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.YQValidate = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const STATES = [
    ['Aguascalientes', [20, 20]], ['Baja California', [21, 22]], ['Baja California Sur', [23, 23]],
    ['Campeche', [24, 24]], ['Coahuila', [25, 27]], ['Colima', [28, 28]], ['Chiapas', [29, 30]],
    ['Chihuahua', [31, 33]], ['Ciudad de México', [1, 16]], ['Durango', [34, 35]],
    ['Guanajuato', [36, 38]], ['Guerrero', [39, 41]], ['Hidalgo', [42, 43]], ['Jalisco', [44, 49]],
    ['Estado de México', [50, 57]], ['Michoacán', [58, 61]], ['Morelos', [62, 62]], ['Nayarit', [63, 63]],
    ['Nuevo León', [64, 67]], ['Oaxaca', [68, 71]], ['Puebla', [72, 75]], ['Querétaro', [76, 76]],
    ['Quintana Roo', [77, 77]], ['San Luis Potosí', [78, 79]], ['Sinaloa', [80, 82]], ['Sonora', [83, 85]],
    ['Tabasco', [86, 86]], ['Tamaulipas', [87, 89]], ['Tlaxcala', [90, 90]], ['Veracruz', [91, 96]],
    ['Yucatán', [97, 97]], ['Zacatecas', [98, 99]]
  ];
  const ALIAS = {
    'cdmx': 'Ciudad de México', 'df': 'Ciudad de México', 'distrito federal': 'Ciudad de México', 'mexico df': 'Ciudad de México',
    'edomex': 'Estado de México', 'edo mex': 'Estado de México', 'edo de mexico': 'Estado de México', 'mexico': 'Estado de México',
    'coahuila de zaragoza': 'Coahuila', 'michoacan de ocampo': 'Michoacán', 'veracruz de ignacio de la llave': 'Veracruz',
    'bc': 'Baja California', 'bcs': 'Baja California Sur', 'nl': 'Nuevo León', 'qroo': 'Quintana Roo', 'q roo': 'Quintana Roo', 'slp': 'San Luis Potosí',
    'ags': 'Aguascalientes', 'camp': 'Campeche', 'coah': 'Coahuila', 'col': 'Colima', 'chis': 'Chiapas', 'chih': 'Chihuahua',
    'dgo': 'Durango', 'gto': 'Guanajuato', 'gro': 'Guerrero', 'hgo': 'Hidalgo', 'jal': 'Jalisco', 'mich': 'Michoacán',
    'mor': 'Morelos', 'nay': 'Nayarit', 'oax': 'Oaxaca', 'pue': 'Puebla', 'qro': 'Querétaro', 'sin': 'Sinaloa', 'son': 'Sonora',
    'tab': 'Tabasco', 'tamps': 'Tamaulipas', 'tlax': 'Tlaxcala', 'ver': 'Veracruz', 'yuc': 'Yucatán', 'zac': 'Zacatecas'
  };
  const key = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.\-]/g, ' ').replace(/\s+/g, ' ').trim();
  const clean = (s) => String(s).replace(/\s+/g, ' ').trim();
  const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e']);
  const title = (s) => s.toLowerCase().split(' ').map((w, i) => (i && SMALL.has(w)) ? w : w === 's/n' ? 'S/N' : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const LETTERS = /[a-záéíóúüñ]/i;
  const SAMPLE = 'Calle Juárez 12, Centro, 70110, Ixtepec, Oaxaca';
  const FORMAT = 'Calle y número, Colonia, Código postal, Municipio, Estado';

  function findState(s) {
    const k = key(s);
    if (ALIAS[k]) return ALIAS[k];
    const hit = STATES.find(([n]) => key(n) === k);
    return hit ? hit[0] : null;
  }

  function address(input) {
    const raw = clean(input || '');
    const k = key(raw);
    if (k === 'recojo' || /^(lo )?(recojo|recoger|paso)\b.*\b(tienda|local)$/.test(k)) return { ok: true, pickup: true, value: 'Recojo en tienda' };
    const parts = raw.split(',').map(clean).filter(Boolean);
    if (parts.length !== 5) return { ok: false, error: `Escríbela en este formato, separando con comas:\n${FORMAT}\n\nEjemplo: ${SAMPLE}\n\nO escribe "recojo en tienda".` };
    let [street, col, cp, mun, st] = parts;
    col = col.replace(/^(col(onia)?\.?)\s+/i, '');
    cp = cp.replace(/^c\.?\s*p\.?\s*/i, '');
    if (!LETTERS.test(street) || !/(\d|s\/n)/i.test(street) || street.length < 4 || street.length > 80) return { ok: false, error: `La calle debe llevar su número (o "S/N"). Ejemplo: ${SAMPLE}` };
    if (!LETTERS.test(col) || col.length < 2 || col.length > 60) return { ok: false, error: `Falta la colonia. Ejemplo: ${SAMPLE}` };
    if (!/^\d{5}$/.test(cp)) return { ok: false, error: `El código postal debe tener 5 dígitos. Ejemplo: ${SAMPLE}` };
    if (!LETTERS.test(mun) || mun.length < 2 || mun.length > 60) return { ok: false, error: `Falta el municipio o ciudad. Ejemplo: ${SAMPLE}` };
    const state = findState(st);
    if (!state) return { ok: false, error: `No reconozco el estado "${st}". Escribe uno de los 32 estados, por ejemplo Oaxaca o CDMX.` };
    const pre = Number(cp.slice(0, 2));
    const [lo, hi] = STATES.find(([n]) => n === state)[1];
    if (pre < lo || pre > hi) return { ok: false, error: `El código postal ${cp} no corresponde a ${state}. Revisa ambos datos.` };
    street = title(street); col = title(col); mun = title(mun);
    const value = `${street}, Col. ${col}, C.P. ${cp}, ${mun}, ${state}`;
    return { ok: true, pickup: false, value, parts: { street, colonia: col, cp, municipio: mun, estado: state } };
  }

  function phone(input) {
    let d = String(input || '').replace(/[\s\-().]/g, '');
    if (!/^\+?\d+$/.test(d)) return { ok: false, error: 'Escribe solo números: tu celular de 10 dígitos. Ejemplo: 971 123 4567' };
    d = d.replace(/^\+/, '');
    if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
    else if (d.length === 13 && d.startsWith('521')) d = d.slice(3);
    else if (d.length === 13 && /^04[45]/.test(d)) d = d.slice(3);
    if (d.length !== 10) return { ok: false, error: 'El celular debe tener 10 dígitos. Ejemplo: 971 123 4567' };
    if (/^[01]/.test(d)) return { ok: false, error: 'Ese número no es válido en México: no empieza con 0 ni con 1. Revisa tu celular.' };
    if (/^(\d)\1{9}$/.test(d) || /^(\d)\1{6}/.test(d.slice(3))) return { ok: false, error: 'Ese número no parece real. Escribe tu celular de 10 dígitos.' };
    return { ok: true, value: d };
  }

  return { address, phone, FORMAT, SAMPLE };
});
