import {
  doc, onSnapshot, writeBatch, deleteField, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js';
import { kuukausisiivous } from './siivous.js';
import { tunnista, OSASTOT, JARJESTYS, osastonPaikka, kelpaaOsasto } from './osastot.js';
import { kaynnistaAsetukset, kaytaAsetukset } from './asetukset.js';
import { tietokanta, poistaKopio, kunListaPaattyy, siivoaVanhat, kelpaaId } from './kopiot.js';
import {
  muistaLista, unohdaLista, omatListat,
  valmislistat, onValmislista, tallennaValmislista, poistaValmislista, omaNimi, tallennaNimi,
} from './muisti.js';

// Sovellus ei avaa mitään listaa itsestään: perusosoite näyttää aina aloitussivun. Aloitussivu
// tarjoaa tällä puhelimella käytettyjen listojen jatkamista (muisti.js), ja linkki avaa listan suoraan.
// Tässä välilehdessä juuri aloitettu, vielä tyhjä lista säilyy uudelleenlatauksessa
// (sessionStorage, tyhjenee kun välilehti suljetaan).
const LUONNOS = 'kauppalista-luonnos';

const $ = id => document.getElementById(id);
const luo = (tagi, luokka, teksti) => {
  const el = document.createElement(tagi);
  if (luokka) el.className = luokka;
  if (teksti) el.textContent = teksti;
  if (tagi === 'button') el.type = 'button';
  return el;
};
const kpl = n => (n === 1 ? '1 tuote' : n + ' tuotetta');

const lista = $('lista'), tyhja = $('tyhja'), poistaOtetut = $('poista-otetut');
const lomake = $('lomake'), kentta = $('uusi'), jaa = $('jaa'), asetuksetNappi = $('asetukset-nappi');
const paattynyt = $('paattynyt'), uusiLista = $('uusi-lista');
const aloitus = $('aloitus');
const ladataan = $('ladataan'), offline = $('offline'), ilmoitus = $('ilmoitus');
const valmislistatNappi = $('valmislistat-nappi'), kuriiriNappi = $('kuriiri-nappi');

let listaId = null;      // null = aloitussivu
let luonnos = false;     // true = lista on vasta luotu eikä sitä ole vielä tallennettu
let tuotteet = {};       // { tuoteId: { nimi, otettu, luotu, osasto? } }
let listaAsetukset = {}; // listakohtaiset asetukset, esim. { piilotaEmojit: true }
let lopeta = null;       // nykyisen kuuntelijan lopetus
let tallentamatta = null; // tässä välilehdessä luotu lista, jonka tallennus odottaa palvelimen vahvistusta

const lueLuonnos = () => { try { return sessionStorage.getItem(LUONNOS); } catch { return null; } };
const asetaLuonnos = id => {
  try { id ? sessionStorage.setItem(LUONNOS, id) : sessionStorage.removeItem(LUONNOS); } catch {}
};

// --- Tunnukset: kryptografisesti satunnaiset ---

function satunnainen(tavuja) {
  const t = crypto.getRandomValues(new Uint8Array(tavuja));
  return btoa(String.fromCharCode(...t)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const uusiListaId = () => satunnainen(16);   // 128 bittiä, 22 merkkiä
const uusiTuoteId = () => 't' + [...crypto.getRandomValues(new Uint8Array(8))]
  .map(b => b.toString(16).padStart(2, '0')).join('');
const listaRef = () => doc(tietokanta(listaId), 'listat', listaId);

// --- Tilat ---

function nayta(tila) {
  aloitus.hidden = tila !== 'aloitus';
  paattynyt.hidden = tila !== 'paattynyt';
  ladataan.hidden = tila !== 'ladataan';
  const auki = tila === 'lista';
  lista.hidden = !auki;
  lomake.hidden = !(auki || tila === 'ladataan');
  jaa.hidden = !(auki && !luonnos);   // tyhjää luonnosta ei voi jakaa (linkki näyttäisi päättyneen listan)
  asetuksetNappi.hidden = !auki;
  kuriiriNappi.hidden = !auki;
  valmislistatNappi.hidden = !auki;
  if (!auki) { tyhja.hidden = true; poistaOtetut.hidden = true; }
}

// Kun näkymä vaihtuu toiseen listaan tai aloitussivulle, edellisen listan ikkunat suljetaan.
function lopetaKuuntelu() {
  if (lopeta) { lopeta(); lopeta = null; }
  for (const ikkuna of document.querySelectorAll('dialog[open]')) ikkuna.close();
}

// Lista korvaa nykyisen sivun historiassa, joten takaisin-nappi ei palaa aloitussivulle.
function asetaOsoite(id) {
  const uusi = id ? '#' + id : location.pathname;
  if ((id || '') !== location.hash.slice(1)) history.replaceState(null, '', uusi);
}

function naytaAloitus() {
  lopetaKuuntelu();
  listaId = null;
  luonnos = false;
  tuotteet = {};
  listaAsetukset = {};
  kaytaAsetukset(listaAsetukset);
  asetaOsoite(null);
  piirraOmat();
  nayta('aloitus');
}

// Aloitussivu: tällä puhelimella käytetyt, voimassa olevat listat. Niiden jatkaminen on isoin nappi,
// jottei kesken olevan listan päälle aloiteta vahingossa uutta.
function piirraOmat() {
  const omat = omatListat();
  const kohta = $('omat-listat');
  kohta.textContent = '';
  for (const oma of omat) {
    const nappi = luo('button', 'oma-lista');
    const emoji = oma.kuriiri ? '' : tunnista(oma.nimet[0] || '').emoji;
    let nimet = oma.nimet.join(', ') + (oma.maara > oma.nimet.length ? '…' : '');
    if (oma.kuriiri) nimet = 'Kuriirilista' + (nimet ? ': ' + nimet : '');
    else if (emoji) nimet = emoji + ' ' + nimet;
    const otsikko = luo('span', 'oma-nimet', nimet);
    if (oma.kuriiri) otsikko.prepend(Object.assign(luo('img', 'oma-aasi'), { src: 'aasi.png', alt: '' }));
    nappi.append(otsikko, luo('span', 'oma-maara', kpl(oma.maara)));
    nappi.addEventListener('click', () => avaa(oma.id));
    kohta.append(nappi);
  }
  $('omat').hidden = !omat.length;
  aloitus.classList.toggle('on-omia', omat.length > 0);
}

// Uusi lista saa heti oman osoitteen. Se tallennetaan, kun siihen lisätään ensimmäinen tuote.
function aloitaLuonnos(id = uusiListaId()) {
  lopetaKuuntelu();
  listaId = id;
  luonnos = true;
  tuotteet = {};
  listaAsetukset = {};   // uusi lista alkaa aina oletusasetuksilla
  kaytaAsetukset(listaAsetukset);
  asetaLuonnos(id);
  asetaOsoite(id);
  nayta('lista');
  piirra();
}

function avaa(id) {
  lopetaKuuntelu();
  tuotteet = {};
  listaId = id;
  luonnos = false;
  asetaOsoite(id);
  nayta('ladataan');

  // includeMetadataChanges: saadaan tieto myös silloin, kun palvelin vahvistaa,
  // ettei listaa ole (välimuistin tieto ei muutu, vain fromCache).
  lopeta = onSnapshot(listaRef(), { includeMetadataChanges: true }, snap => {
    if (!snap.exists()) {
      // Tässä välilehdessä juuri luotu lista, jonka tallennusta palvelin ei ole vielä vahvistanut.
      // Palvelimen vastaus "ei ole" voi ehtiä ennen tallennusta (varsinkin kun sovellus on auki
      // useammassa välilehdessä), joten se ei vielä tarkoita, että lista on päättynyt.
      if (tallentamatta === id) return;
      // Välimuistissa ei ole listaa eikä palvelimelta saatu vastausta: odotetaan yhteyttä.
      if (snap.metadata.fromCache && !snap.metadata.hasPendingWrites) return nayta('ladataan');
      // Tällä laitteella aloitettu, vielä tyhjä lista (esim. sivu ladattiin uudelleen).
      if (lueLuonnos() === id) return aloitaLuonnos(id);
      return paattyi();
    }
    const data = snap.data();
    tuotteet = data.tuotteet || {};
    listaAsetukset = data.asetukset || {};
    // Tyhjä lista on päättynyt. Kuriirilista saa olla tyhjä, jotta sen voi jakaa ennen pyyntöjä.
    if (!Object.keys(tuotteet).length && !listaAsetukset.kuriiri) return paattyi();
    kaytaAsetukset(listaAsetukset);
    nayta('lista');
    const nimet = piirra();
    // Puhelin muistaa listan aloitussivun "Jatka listaa" -kohtaa varten.
    const muokattu = snap.get('muokattu', { serverTimestamps: 'estimate' });
    muistaLista(id, nimet, muokattu?.toMillis() ?? Date.now(), !!listaAsetukset.kuriiri);
  }, virhe);
}

// Lista päättyi: näytetään ilmoitus ja poistetaan listan offline-kopio tältä laitteelta.
function paattyi() {
  lopetaKuuntelu();
  kaytaAsetukset({});
  nayta('paattynyt');
  if (listaId) { poistaKopio(listaId); unohdaLista(listaId); }
}

// Toinen välilehti huomasi saman listan päättyneen ja poistaa sen kopion.
kunListaPaattyy(id => {
  if (id === listaId && !luonnos) {
    lopetaKuuntelu();
    kaytaAsetukset({});
    nayta('paattynyt');
  }
  poistaKopio(id, false);
  unohdaLista(id);
  if (!listaId) piirraOmat();
});

function virhe(e) {
  // Säännöt estävät tyhjän, vanhentuneen tai olemattoman listan lukemisen ja muokkaamisen.
  if (e?.code === 'permission-denied') paattyi();
  else console.error(e);
}

// --- Piirtäminen ---

// Itse valittu osasto (tallennettu listaan) voittaa automaattisen tunnistuksen.
function osastoOf(t) {
  return kelpaaOsasto(t.osasto) ? t.osasto : tunnista(t.nimi).osasto;
}

function piirra() {
  lista.textContent = '';
  // Kaupan osastojärjestys, saman osaston sisällä lisäysjärjestys.
  const kaikki = Object.entries(tuotteet)
    .filter(([, t]) => t && typeof t.nimi === 'string')
    .map(([tid, t]) => [tid, t, osastonPaikka(osastoOf(t))])
    .sort(([, a, oa], [, b, ob]) => oa - ob || (a.luotu || 0) - (b.luotu || 0));
  const jarjestys = [...kaikki.filter(([, t]) => !t.otettu), ...kaikki.filter(([, t]) => t.otettu)];

  for (const [tid, t] of jarjestys) {
    const rivi = document.createElement('li');
    if (t.otettu) rivi.className = 'otettu';

    const nimi = document.createElement('button');
    nimi.type = 'button';
    nimi.className = 'nimi';
    // Emojin paikka on aina mukana (tyhjänäkin), jotta nimet alkavat samasta kohdasta.
    const emoji = document.createElement('span');
    emoji.className = 'emoji';
    emoji.setAttribute('aria-hidden', 'true');
    emoji.textContent = tunnista(t.nimi).emoji;
    const teksti = document.createElement('span');
    teksti.className = 'teksti';
    teksti.textContent = t.nimi;
    // Kuriirilistalla tuotteen pyytäjä näkyy nimen perässä.
    if (typeof t.pyytaja === 'string' && t.pyytaja) {
      const pyytaja = document.createElement('span');
      pyytaja.className = 'pyytaja';
      pyytaja.textContent = '– ' + t.pyytaja;
      teksti.append(' ', pyytaja);
    }
    nimi.append(emoji, teksti);
    nimi.setAttribute('aria-pressed', t.otettu ? 'true' : 'false');
    pitkaPainallus(nimi, () => valitseOsasto(tid, t));
    nimi.addEventListener('click', () => {
      if (nimi.dataset.pitka) { delete nimi.dataset.pitka; return; }
      muokkaa({ ['tuotteet.' + tid]: { ...t, otettu: !t.otettu } });
    });

    const poista = document.createElement('button');
    poista.type = 'button';
    poista.className = 'poista';
    poista.textContent = '✕';
    poista.setAttribute('aria-label', 'Poista ' + t.nimi);
    poista.addEventListener('click', () => poistaTuotteet([tid]));

    rivi.append(nimi, poista);
    lista.append(rivi);
  }

  tyhja.hidden = kaikki.length > 0;
  tyhja.textContent = listaAsetukset.kuriiri && !luonnos
    ? 'Kuriirilista on tyhjä. Jaa linkki, niin muut voivat lisätä pyyntönsä.'
    : 'Lista on tyhjä. Lisää tuote alta.';
  poistaOtetut.hidden = !kaikki.some(([, t]) => t.otettu);
  return jarjestys.map(([, t]) => t.nimi);   // nimet näyttöjärjestyksessä
}

// --- Osaston valinta pitkällä painalluksella ---

function pitkaPainallus(el, toiminto) {
  let ajastin = null, x = 0, y = 0;
  const peru = () => { clearTimeout(ajastin); ajastin = null; };
  el.addEventListener('pointerdown', e => {
    x = e.clientX; y = e.clientY;
    delete el.dataset.pitka;
    peru();
    ajastin = setTimeout(() => {
      ajastin = null;
      el.dataset.pitka = '1';   // estää samaa painallusta merkitsemästä tuotetta otetuksi
      toiminto();
    }, 500);
  });
  el.addEventListener('pointermove', e => {
    if (Math.abs(e.clientX - x) > 10 || Math.abs(e.clientY - y) > 10) peru();
  });
  el.addEventListener('pointerup', peru);
  el.addEventListener('pointercancel', peru);
  el.addEventListener('pointerleave', peru);
  el.addEventListener('contextmenu', e => e.preventDefault());
}

const valinta = $('osastovalinta');
const valintaOtsikko = $('osastovalinta-nimi');
const valintaNapit = $('osastovalinta-napit');

function valitseOsasto(tid, t) {
  valintaOtsikko.textContent = t.nimi;
  valintaNapit.textContent = '';
  const nykyinen = osastoOf(t);
  JARJESTYS.forEach(i => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = OSASTOT[i];
    if (i === nykyinen) b.className = 'valittu';
    b.addEventListener('click', () => {
      valinta.close();
      if (i !== nykyinen) muokkaa({ ['tuotteet.' + tid]: { ...t, osasto: i } });
    });
    valintaNapit.append(b);
  });
  valinta.showModal();
}

$('osastovalinta-peru').addEventListener('click', () => valinta.close());
valinta.addEventListener('click', e => { if (e.target === valinta) valinta.close(); });

// --- Muutokset ---
// Kirjoituksia ei odoteta: Firestore näyttää muutoksen heti ja lähettää sen,
// kun yhteys toimii (myös sovelluksen uudelleenkäynnistyksen jälkeen).

// Jokainen listan muutos päivittää samalla kirjoituksella myös listan merkinnän
// vanhenemisluettelossa (vain muokkausaika, ei sisältöä). Kuukausisiivous löytää sen avulla
// vanhentuneet listat (ks. siivous.js ja firestore.rules).
const merkintaRef = () => doc(tietokanta(listaId), 'vanhenemiset', listaId);

function kirjoita(muutos) {
  const era = writeBatch(tietokanta(listaId));
  muutos(era);
  return era.commit();
}

function muokkaa(kentat) {
  kirjoita(era => {
    era.update(listaRef(), { ...kentat, muokattu: serverTimestamp() });
    era.set(merkintaRef(), { muokattu: serverTimestamp() });
  }).catch(virhe);
}

function poistaTuotteet(idt) {
  const jaljelle = Object.keys(tuotteet).filter(tid => !idt.includes(tid));
  if (!jaljelle.length && !listaAsetukset.kuriiri) {
    // Viimeinen tuote poistettiin: lista ja sen merkintä poistetaan. Kuriirilista jää odottamaan
    // uusia pyyntöjä ja päättyy, kun sitä ei ole muokattu 7 päivään.
    kirjoita(era => { era.delete(listaRef()); era.delete(merkintaRef()); }).catch(virhe);
    return paattyi();
  }
  muokkaa(Object.fromEntries(idt.map(tid => ['tuotteet.' + tid, deleteField()])));
}

// Luonnos tallennetaan, kun siihen lisätään ensimmäinen tuote.
function tallennaLuonnos(ensimmainen) {
  const uusi = { tuotteet: ensimmainen, muokattu: serverTimestamp() };
  if (Object.keys(listaAsetukset).length) uusi.asetukset = listaAsetukset;
  const id = listaId;
  tallentamatta = id;
  kirjoita(era => {
    era.set(listaRef(), uusi);
    era.set(merkintaRef(), { muokattu: serverTimestamp() });
  })
    .then(() => { if (tallentamatta === id) tallentamatta = null; })
    .catch(e => { if (tallentamatta === id) tallentamatta = null; virhe(e); });
  asetaLuonnos(null);
  avaa(listaId);
}

// --- Kuriirilista: lisääjän nimi ---
// Kuriirilistalla (listan asetus) jokainen lisätty tuote saa pyytäjän nimen. Nimi kysytään kerran,
// ja puhelin muistaa sen (muisti.js). Muilla listoilla nimeä ei kysytä eikä tallenneta.

const nimiIkkuna = $('nimi-ikkuna'), nimiKentta = $('nimi-kentta');
let nimenJalkeen = null;   // mitä tehdään, kun nimi on annettu

// Kutsuu toiminto(pyytaja): kuriirilistalla pyytäjän nimellä (kysytään tarvittaessa), muuten null.
function pyytajanKanssa(toiminto) {
  if (!listaAsetukset.kuriiri) return toiminto(null);
  const nimi = omaNimi();
  if (nimi) return toiminto(nimi);
  kysyNimi(toiminto);
}

function kysyNimi(jalkeen) {
  nimenJalkeen = jalkeen;
  nimiKentta.value = omaNimi();
  nimiIkkuna.showModal();
  nimiKentta.focus();
}

$('nimi-lomake').addEventListener('submit', e => {
  e.preventDefault();
  const nimi = nimiKentta.value.trim();
  if (!nimi) { nimiKentta.focus(); return; }
  tallennaNimi(nimi);
  nimiIkkuna.close();
  const jalkeen = nimenJalkeen;
  nimenJalkeen = null;
  if (jalkeen) jalkeen(omaNimi());
});
$('nimi-peru').addEventListener('click', () => { nimenJalkeen = null; nimiIkkuna.close(); });

// Asetusikkunassa kuriirilistalla: oma nimi ja sen vaihtaminen. Lisätään vasta, kun asetukset.js
// on piirtänyt ikkunan sisällön (se tyhjentää listan avattaessa).
asetuksetNappi.addEventListener('click', () => setTimeout(lisaaNimiRivi));
function lisaaNimiRivi() {
  if (!listaAsetukset.kuriiri) return;
  const rivi = luo('div', 'asetus');
  const vaihda = luo('button', 'nimi-vaihda', 'Vaihda');
  vaihda.addEventListener('click', () => {
    $('asetukset').close();
    kysyNimi(() => naytaIlmoitus('Nimi vaihdettu'));
  });
  rivi.append(luo('span', '', 'Nimesi: ' + (omaNimi() || '–')), vaihda);
  $('asetukset-lista').append(rivi);
}

lomake.addEventListener('submit', e => {
  e.preventDefault();
  if (!listaId) return;
  // Pieni pilke: "pieru" kirjoitetaan listaan muodossa "piaru" (emoji tulee sanastosta).
  const nimi = kentta.value.trim().slice(0, 100).replace(/pieru/gi, m => m[0] === 'P' ? 'Piaru' : 'piaru');
  if (!nimi) { kentta.value = ''; kentta.focus(); return; }
  pyytajanKanssa(pyytaja => {
    kentta.value = '';
    const tid = uusiTuoteId();
    const tuote = { nimi, otettu: false, luotu: Date.now() };
    if (pyytaja) tuote.pyytaja = pyytaja;
    if (luonnos) tallennaLuonnos({ [tid]: tuote });
    else muokkaa({ ['tuotteet.' + tid]: tuote });
  });
});

poistaOtetut.addEventListener('click', () => {
  poistaTuotteet(Object.keys(tuotteet).filter(tid => tuotteet[tid].otettu));
});

// Lisää listaan useita tuotteita kerralla (valmislistasta). Listalla jo olevia ei lisätä uudelleen.
function lisaaTuotteet(nimet, pyytaja) {
  const olemassa = new Set(Object.values(tuotteet).map(t => t.nimi.trim().toLowerCase()));
  const uudet = [...new Set(nimet.map(n => n.trim()).filter(Boolean))]
    .filter(n => !olemassa.has(n.toLowerCase()));
  if (!uudet.length) return 0;
  const nyt = Date.now();
  const lisattavat = Object.fromEntries(uudet.map((nimi, i) =>
    [uusiTuoteId(), { nimi: nimi.slice(0, 100), otettu: false, luotu: nyt + i, ...(pyytaja ? { pyytaja } : {}) }]));
  if (luonnos) tallennaLuonnos(lisattavat);
  else muokkaa(Object.fromEntries(Object.entries(lisattavat).map(([tid, t]) => ['tuotteet.' + tid, t])));
  return uudet.length;
}

// --- Valmislistat (tallentuvat vain tähän puhelimeen, ks. muisti.js) ---

const valmisIkkuna = $('valmislistat-ikkuna'), valmisSisalto = $('valmislistat-sisalto');

// Päänäkymä: valmislistat ja nykyisen listan tallennus valmislistaksi.
function naytaValmislistat() {
  valmisSisalto.textContent = '';
  const listat = valmislistat();
  if (!listat.length) {
    valmisSisalto.append(luo('p', 'valmis-ohje',
      'Tallenna usein ostamasi tuotteet valmislistaksi, niin voit lisätä ne myöhemmin listalle kerralla.'));
  }
  for (const v of listat) {
    const nappi = luo('button', 'valmislista');
    nappi.append(luo('span', 'valmis-nimi', v.nimi), luo('span', 'valmis-maara', kpl(v.tuotteet.length)));
    nappi.addEventListener('click', () => naytaValmislista(v));
    valmisSisalto.append(nappi);
  }
  if (Object.keys(tuotteet).length) {
    const tallenna = luo('button', 'valmis-toissijainen', 'Tallenna tämä lista valmislistaksi');
    tallenna.addEventListener('click', naytaTallennus);
    valmisSisalto.append(tallenna);
  }
}

// Yksi valmislista: tuotteet valintaruutuina (kaikki valittuina), lisäys ja poisto.
function naytaValmislista(v) {
  valmisSisalto.textContent = '';
  valmisSisalto.append(luo('h3', 'valmis-otsikko', v.nimi));
  const ruudut = luo('div', 'valmis-tuotteet');
  for (const nimi of v.tuotteet) {
    const rivi = luo('label', 'asetus');
    const ruutu = document.createElement('input');
    ruutu.type = 'checkbox';
    ruutu.checked = true;
    ruutu.value = nimi;
    const emoji = tunnista(nimi).emoji;
    rivi.append(luo('span', '', (emoji ? emoji + ' ' : '') + nimi), ruutu);
    ruudut.append(rivi);
  }
  const lisaa = luo('button', 'valmis-ensisijainen', 'Lisää valitut listaan');
  lisaa.addEventListener('click', () => {
    const valitut = [...ruudut.querySelectorAll('input:checked')].map(r => r.value);
    valmisIkkuna.close();
    pyytajanKanssa(pyytaja => {
      const lisatty = lisaaTuotteet(valitut, pyytaja);
      naytaIlmoitus(lisatty ? 'Lisätty ' + kpl(lisatty) : 'Valitut ovat jo listalla');
    });
  });
  const takaisin = luo('button', 'valmis-toissijainen', 'Takaisin');
  takaisin.addEventListener('click', naytaValmislistat);
  const poista = luo('button', 'valmis-poista', 'Poista valmislista');
  poista.addEventListener('click', () => {
    if (!confirm(`Poistetaanko valmislista "${v.nimi}"? Kauppalistoihin se ei vaikuta.`)) return;
    poistaValmislista(v.nimi);
    naytaValmislistat();
  });
  valmisSisalto.append(ruudut, lisaa, takaisin, poista);
}

// Nykyisen listan tuotteet tallennetaan valmislistaksi (samanniminen korvataan kysyttäessä).
function naytaTallennus() {
  valmisSisalto.textContent = '';
  const nimet = piirra();
  valmisSisalto.append(luo('p', 'valmis-ohje', `Tallennetaan ${kpl(nimet.length)}. Anna valmislistalle nimi:`));
  const kentta = document.createElement('input');
  kentta.type = 'text';
  kentta.maxLength = 40;
  kentta.placeholder = 'Esim. Yleislista';
  kentta.setAttribute('aria-label', 'Valmislistan nimi');
  kentta.className = 'valmis-kentta';
  const tallenna = luo('button', 'valmis-ensisijainen', 'Tallenna');
  tallenna.addEventListener('click', () => {
    const nimi = kentta.value.trim();
    if (!nimi) { kentta.focus(); return; }
    if (onValmislista(nimi) && !confirm(`Valmislista "${nimi}" on jo olemassa. Korvataanko se?`)) return;
    tallennaValmislista(nimi, [...new Set(nimet)]);
    valmisIkkuna.close();
    naytaIlmoitus('Valmislista tallennettu');
  });
  const peru = luo('button', 'valmis-toissijainen', 'Peruuta');
  peru.addEventListener('click', naytaValmislistat);
  valmisSisalto.append(kentta, tallenna, peru);
  kentta.focus();
}

valmislistatNappi.addEventListener('click', () => { naytaValmislistat(); valmisIkkuna.showModal(); });
$('valmislistat-sulje').addEventListener('click', () => valmisIkkuna.close());
valmisIkkuna.addEventListener('click', e => { if (e.target === valmisIkkuna) valmisIkkuna.close(); });

$('aloita-uusi').addEventListener('click', () => aloitaLuonnos());
uusiLista.addEventListener('click', () => aloitaLuonnos());
$('aloita-kuriiri').addEventListener('click', () => {
  aloitaLuonnos();
  asetaAsetus('kuriiri', true);
});

// --- Listakohtaiset asetukset ---

// Palauttaa false, jos muutosta ei tehty.
function asetaAsetus(avain, arvo) {
  if (avain === 'kuriiri' && !arvo && !luonnos && !Object.keys(tuotteet).length) {
    // Tyhjä tavallinen lista on päättynyt, joten tyhjä kuriirilista pysyy kuriirilistana.
    naytaIlmoitus('Lisää ensin tuote, niin listan voi muuttaa tavalliseksi.');
    kaytaAsetukset(listaAsetukset);
    return false;
  }
  if (!luonnos) {
    muokkaa({ ['asetukset.' + avain]: arvo });
    return true;
  }
  listaAsetukset = { ...listaAsetukset, [avain]: arvo };
  kaytaAsetukset(listaAsetukset);
  // Kuriirilista tallennetaan heti tyhjänä, jotta sen voi jakaa ennen kuin pyyntöjä on.
  if (avain === 'kuriiri' && arvo) tallennaLuonnos({});
  return true;
}

kaynnistaAsetukset(() => listaAsetukset, asetaAsetus);

// Aasinappi hammasrattaan vieressä: kuriirilista päälle ja pois (sama kuin asetusten valinta).
kuriiriNappi.addEventListener('click', () => {
  const paalle = !listaAsetukset.kuriiri;
  if (asetaAsetus('kuriiri', paalle)) {
    naytaIlmoitus(paalle ? 'Kuriirilista päällä: lisääjältä kysytään nimi' : 'Kuriirilista pois päältä');
  }
});

// --- Jakaminen ---

jaa.addEventListener('click', async () => {
  const url = location.origin + location.pathname + '#' + listaId;
  const puhelin = matchMedia('(pointer: coarse)').matches;
  if (puhelin && navigator.share) {
    try { await navigator.share({ title: 'Kauppalista', url }); } catch {}
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    naytaIlmoitus('Linkki kopioitu');
  } catch {
    // Leikepöytä ei ole käytettävissä, eikä kaikki selaimet (esim. sovellusten sisäiset)
    // näytä prompt()-ikkunaa: näytetään linkki omassa ikkunassa, josta sen voi kopioida.
    naytaLinkki(url);
  }
});

const linkkiIkkuna = $('linkki-ikkuna'), linkki = $('linkki');

function naytaLinkki(url) {
  linkki.value = url;
  linkkiIkkuna.showModal();
  linkki.focus();
  linkki.select();
}

$('linkki-kopioi').addEventListener('click', async () => {
  linkki.focus();
  linkki.select();
  let onnistui = false;
  try { await navigator.clipboard.writeText(linkki.value); onnistui = true; } catch {
    try { onnistui = document.execCommand('copy'); } catch {}
  }
  if (onnistui) {
    linkkiIkkuna.close();
    naytaIlmoitus('Linkki kopioitu');
  } else {
    naytaIlmoitus('Kopioi linkki kentästä');
  }
});
$('linkki-sulje').addEventListener('click', () => linkkiIkkuna.close());
linkkiIkkuna.addEventListener('click', e => { if (e.target === linkkiIkkuna) linkkiIkkuna.close(); });

let ilmoitusAjastin;
function naytaIlmoitus(teksti) {
  ilmoitus.textContent = teksti;
  ilmoitus.hidden = false;
  clearTimeout(ilmoitusAjastin);
  ilmoitusAjastin = setTimeout(() => { ilmoitus.hidden = true; }, 2500);
}

// --- Näkyvä alue ---
// Sovelluksen korkeus seuraa näkyvää aluetta (selainpalkki, näppäimistö), jotta Uusi tuote -kenttä
// on aina näkyvissä listan alla eikä peitä listan alinta tuotetta (ks. style.css, --nakyva).
if (window.visualViewport) {
  const paivitaKorkeus = () => {
    // * scale: zoomatessa (nipistys) näkyvä alue pienenee, mutta sovelluksen koko ei saa muuttua.
    const korkeus = visualViewport.height * visualViewport.scale;
    document.documentElement.style.setProperty('--nakyva', korkeus + 'px');
    // iOS siirtää sivua näppäimistön tieltä; sovellus mahtuu nyt näkyvään alueeseen, joten palautetaan.
    if (window.scrollY) window.scrollTo(0, 0);
  };
  visualViewport.addEventListener('resize', paivitaKorkeus);
  visualViewport.addEventListener('scroll', paivitaKorkeus);
  paivitaKorkeus();
}

// --- Yhteyden tila ---

const paivitaYhteys = () => { offline.hidden = navigator.onLine; };
addEventListener('online', paivitaYhteys);
addEventListener('offline', paivitaYhteys);
paivitaYhteys();

// --- Käynnistys ---

// Perusosoite näyttää aina aloitussivun, linkki (#tunnus) avaa listan suoraan.
function kaynnista() {
  const id = location.hash.slice(1);
  if (!id) return naytaAloitus();
  if (!kelpaaId(id)) { lopetaKuuntelu(); listaId = null; return paattyi(); }
  if (id !== listaId) avaa(id);
}

addEventListener('hashchange', kaynnista);

// Aiempien versioiden laitteelle tallentamat tiedot (viimeisin lista, asetukset) poistetaan.
for (const vanha of ['kauppalista-viimeisin', 'kauppalista-asetukset', 'kauppalista-luonnos']) {
  try { localStorage.removeItem(vanha); } catch {}
}

kaynnista();
setTimeout(() => siivoaVanhat(() => listaId), 3000);
// Kuukausisiivous taustalla, kun sovellus on jo käytössä. Epäonnistuessa seuraava avaus yrittää uudelleen.
setTimeout(() => kuukausisiivous().catch(() => {}), 5000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
