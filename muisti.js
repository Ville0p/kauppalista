// Tälle puhelimelle tallennettavat tiedot (localStorage). Ne eivät mene tietokantaan eivätkä muille.
//
// - Omat listat: listat, joita tällä puhelimella on käytetty. Aloitussivu tarjoaa niiden jatkamista,
//   jotta kotinäytön kuvakkeesta avattaessa kesken oleva lista ei jää vahingossa uuden listan alle.
//   Sovellus ei kuitenkaan avaa mitään listaa itsestään.
// - Valmislistat: käyttäjän itse nimeämät tuotejoukot (esim. "Yleislista"), jotka voi lisätä listaan.

const OMAT = 'kauppalista-omat';
const NIMI = 'kauppalista-nimi';
const VALMISLISTAT = 'kauppalista-valmislistat';
const VIIKKO_MS = 7 * 24 * 60 * 60 * 1000;   // lista päättyy, kun sitä ei ole muokattu 7 päivään

const lue = (avain, oletus) => {
  try { return JSON.parse(localStorage.getItem(avain)) ?? oletus; } catch { return oletus; }
};
const kirjoita = (avain, arvo) => {
  try { localStorage.setItem(avain, JSON.stringify(arvo)); } catch {}
};

// --- Omat listat ---

// nimet: listan tuotteiden nimet näyttöjärjestyksessä; muokattu: listan viimeisin muutos (ms).
export function muistaLista(id, nimet, muokattu, kuriiri) {
  const omat = lue(OMAT, {});
  omat[id] = { nimet: nimet.slice(0, 3), maara: nimet.length, muokattu, kuriiri };
  kirjoita(OMAT, omat);
}

export function unohdaLista(id) {
  const omat = lue(OMAT, {});
  if (!(id in omat)) return;
  delete omat[id];
  kirjoita(OMAT, omat);
}

// Voimassa olevat omat listat, viimeksi muokattu ensin. Vanhentuneet unohdetaan samalla.
export function omatListat() {
  const omat = lue(OMAT, {});
  const raja = Date.now() - VIIKKO_MS;
  const voimassa = Object.entries(omat).filter(([, l]) => l && l.muokattu > raja);
  if (voimassa.length !== Object.keys(omat).length) kirjoita(OMAT, Object.fromEntries(voimassa));
  return voimassa
    .sort(([, a], [, b]) => b.muokattu - a.muokattu)
    .map(([id, l]) => ({ id, ...l }));
}

// --- Oma nimi kuriirilistoja varten (näkyy pyydettyjen tuotteiden perässä) ---

export const omaNimi = () => lue(NIMI, '');
export const tallennaNimi = nimi => kirjoita(NIMI, nimi.trim().slice(0, 30));

// --- Valmislistat ---

export const valmislistat = () => lue(VALMISLISTAT, []);
const samaNimi = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const onValmislista = nimi => valmislistat().some(v => samaNimi(v.nimi, nimi));

// Tallentaa (tai korvaa samannimisen) valmislistan. tuotteet: tuotteiden nimet.
export function tallennaValmislista(nimi, tuotteet) {
  const listat = valmislistat().filter(v => !samaNimi(v.nimi, nimi));
  listat.push({ nimi: nimi.trim(), tuotteet });
  listat.sort((a, b) => a.nimi.localeCompare(b.nimi, 'fi'));
  kirjoita(VALMISLISTAT, listat);
}

export function poistaValmislista(nimi) {
  kirjoita(VALMISLISTAT, valmislistat().filter(v => !samaNimi(v.nimi, nimi)));
}
