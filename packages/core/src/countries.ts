/**
 * Country codes. People give a nationality in two letters or three, passports carry the ICAO
 * three-letter code in their machine-readable zone, and registries name a jurisdiction such as
 * `us_de`. Each is reduced to the ISO 3166-1 two-letter code before two countries are compared.
 */

// ISO 3166-1: each entry is the three-letter code followed by the two-letter one.
const ISO_3166 = [
  'ABWAW AFGAF AGOAO AIAAI ALAAX ALBAL ANDAD AREAE ARGAR ARMAM ASMAS ATAAQ',
  'ATFTF ATGAG AUSAU AUTAT AZEAZ BDIBI BELBE BENBJ BESBQ BFABF BGDBD BGRBG',
  'BHRBH BHSBS BIHBA BLMBL BLRBY BLZBZ BMUBM BOLBO BRABR BRBBB BRNBN BTNBT',
  'BVTBV BWABW CAFCF CANCA CCKCC CHECH CHLCL CHNCN CIVCI CMRCM CODCD COGCG',
  'COKCK COLCO COMKM CPVCV CRICR CUBCU CUWCW CXRCX CYMKY CYPCY CZECZ DEUDE',
  'DJIDJ DMADM DNKDK DOMDO DZADZ ECUEC EGYEG ERIER ESHEH ESPES ESTEE ETHET',
  'FINFI FJIFJ FLKFK FRAFR FROFO FSMFM GABGA GBRGB GEOGE GGYGG GHAGH GIBGI',
  'GINGN GLPGP GMBGM GNBGW GNQGQ GRCGR GRDGD GRLGL GTMGT GUFGF GUMGU GUYGY',
  'HKGHK HMDHM HNDHN HRVHR HTIHT HUNHU IDNID IMNIM INDIN IOTIO IRLIE IRNIR',
  'IRQIQ ISLIS ISRIL ITAIT JAMJM JEYJE JORJO JPNJP KAZKZ KENKE KGZKG KHMKH',
  'KIRKI KNAKN KORKR KWTKW LAOLA LBNLB LBRLR LBYLY LCALC LIELI LKALK LSOLS',
  'LTULT LUXLU LVALV MACMO MAFMF MARMA MCOMC MDAMD MDGMG MDVMV MEXMX MHLMH',
  'MKDMK MLIML MLTMT MMRMM MNEME MNGMN MNPMP MOZMZ MRTMR MSRMS MTQMQ MUSMU',
  'MWIMW MYSMY MYTYT NAMNA NCLNC NERNE NFKNF NGANG NICNI NIUNU NLDNL NORNO',
  'NPLNP NRUNR NZLNZ OMNOM PAKPK PANPA PCNPN PERPE PHLPH PLWPW PNGPG POLPL',
  'PRIPR PRKKP PRTPT PRYPY PSEPS PYFPF QATQA REURE ROURO RUSRU RWARW SAUSA',
  'SDNSD SENSN SGPSG SGSGS SHNSH SJMSJ SLBSB SLESL SLVSV SMRSM SOMSO SPMPM',
  'SRBRS SSDSS STPST SURSR SVKSK SVNSI SWESE SWZSZ SXMSX SYCSC SYRSY TCATC',
  'TCDTD TGOTG THATH TJKTJ TKLTK TKMTM TLSTL TONTO TTOTT TUNTN TURTR TUVTV',
  'TWNTW TZATZ UGAUG UKRUA UMIUM URYUY USAUS UZBUZ VATVA VCTVC VENVE VGBVG',
  'VIRVI VNMVN VUTVU WLFWF WSMWS YEMYE ZAFZA ZMBZM ZWEZW',
].join(' ');

/** Codes that appear on travel documents (ICAO Doc 9303) but not in ISO 3166-1. */
const ICAO_ONLY: Record<string, string> = {
  D: 'DE',
  GBD: 'GB',
  GBN: 'GB',
  GBO: 'GB',
  GBP: 'GB',
  GBS: 'GB',
  RKS: 'XK',
};

/** Codes for no single country: the UN, stateless people and refugees, and the ICAO specimen. */
const NOT_A_COUNTRY = new Set(['EUE', 'UNA', 'UNK', 'UNO', 'XXA', 'XXB', 'XXC', 'XXX', 'UTO']);

const toAlpha2 = new Map<string, string>(
  ISO_3166.split(' ').map((pair) => [pair.slice(0, 3), pair.slice(3)] as const),
);
const alpha2 = new Set([...toAlpha2.values(), 'XK']);

/**
 * The ISO 3166-1 two-letter code for a country however it was written, or `undefined` when the
 * value names no country this table knows. A specimen or a stateless code keeps its own letters, so
 * it still matches itself.
 */
export function countryCode(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const code = raw.trim().toUpperCase().replace(/<+$/, '').split(/[_-]/)[0] ?? '';
  if (alpha2.has(code)) return code;
  if (NOT_A_COUNTRY.has(code)) return code;
  return toAlpha2.get(code) ?? ICAO_ONLY[code];
}

export const COUNTRY_CODE_HINT = 'Use a country code, such as IR or IRN.';

/** Whether a policy or flow may name this code: a country, in either form, or a travel-document code. */
export const isCountryCode = (raw: string): boolean => countryCode(raw) !== undefined;

/**
 * The countries in `named` that are also in `listed`, as two-letter codes, each once. `PRK` on a
 * passport is found in a list that says `KP`, and the other way round.
 */
export function countriesIn(
  named: readonly (string | null | undefined)[],
  listed: readonly string[],
): string[] {
  const wanted = new Set(listed.map(countryCode).filter((c): c is string => Boolean(c)));
  const found = named.map(countryCode).filter((c): c is string => Boolean(c) && wanted.has(c as string));
  return [...new Set(found)];
}
