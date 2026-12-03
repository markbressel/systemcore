// "What's new in SystemCore", newest first. Ships with the app, so it always matches the installed version.
// Release checklist: rename the "next" entry to the new version and date when tagging (add a new "next" entry for
// unreleased work).

export interface Release {
  /** "next" = changes not released yet. */
  version: string;
  date: string;
  title: { en: string; hu: string };
  items: { en: string; hu: string }[];
}

const item = (en: string, hu: string) => ({ en, hu });

export const CHANGELOG: Release[] = [
  {
    version: "0.4.4",
    date: "2026-12-03",
    title: { en: "Online accounts and licenses", hu: "Online fiókok és licencek" },
    items: [
      item("Important: accounts now live on the SystemCore server, so accounts made in 0.4.3 (kept on that PC) do not carry over. Sign up again, the same name is fine; a license key you activated before has to be activated again after signing in", "Fontos: a fiókok mostantól a SystemCore szerveren vannak, ezért a 0.4.3-ban létrehozott (azon a gépen tárolt) fiókok nem jönnek át. Regisztrálj újra, ugyanazzal a névvel is lehet; a korábban aktivált licenckulcsot bejelentkezés után újra aktiválni kell"),
      item("Sign in on any PC with the same account: your profile (name, picture, banner, about me, start page) comes with you. Passwords are hashed on the server and everything travels over HTTPS", "Ugyanazzal a fiókkal bármelyik gépen bejelentkezhetsz: a profilod (név, kép, banner, bemutatkozás, kezdőoldal) veled jön. A jelszavakat a szerver hasheli, és minden HTTPS-en utazik"),
      item("Pro license keys belong to your account: one key, one account. Sign in to activate a key; Remove license frees it for another account", "A Pro licenckulcs a fiókodhoz tartozik: egy kulcs, egy fiók. A kulcs aktiválásához jelentkezz be; a Licenc eltávolítása felszabadítja egy másik fiók számára"),
      item("Remember my password keeps a sign-in token for 30 days, never the password; changing the password signs you out everywhere", "A Jelszó megjegyzése 30 napig egy bejelentkezési tokent tárol, soha nem a jelszót; a jelszócsere mindenhol kiléptet"),
      item("When the server cannot be reached, SystemCore says so within a few seconds; you can always continue as a guest", "Ha a szerver nem érhető el, a SystemCore néhány másodpercen belül jelzi; vendégként mindig folytathatod"),
    ],
  },
  {
    version: "0.4.3",
    date: "2026-12-03",
    title: { en: "Sign-in, profiles, Pro license and fan control on most boards", hu: "Bejelentkezés, profilok, Pro licenc és ventilátorvezérlés a legtöbb alaplapon" },
    items: [
      item("Sign-in screen after the splash: log in, sign up or continue as a guest; accounts stay on this PC, passwords are stored only as salted hashes, and SystemCore can remember your password", "Bejelentkező képernyő a nyitókép után: bejelentkezés, regisztráció vagy folytatás vendégként; a fiókok ezen a gépen maradnak, a jelszó csak sózott hash-ként tárolódik, és a SystemCore meg tudja jegyezni a jelszavad"),
      item("Profile (App menu, or click your card under the logo): display name, picture or avatar color, banner, about me, start page after sign-in, password change, remembered sign-in, log out and account deletion", "Profil (App menü, vagy kattints a logó alatti kártyádra): megjelenített név, kép vagy avatarszín, banner, bemutatkozás, kezdőoldal bejelentkezés után, jelszócsere, megjegyzett belépés, kijelentkezés és fióktörlés"),
      item("Profile achievements from what SystemCore already knows (sign-ins, benchmarks, game sessions), and a My PC card with your best scores and a Copy specs button", "Profil kitüntetések abból, amit a SystemCore már tud (bejelentkezések, benchmarkok, játékmenetek), és egy Gépem kártya a legjobb pontszámaiddal és Adatok másolása gombbal"),
      item("SystemCore Pro: license keys can be activated on the Profile page; during early access every installation gets Pro free for a year", "SystemCore Pro: licenckulcs aktiválható a Profil oldalon; a korai hozzáférés alatt minden telepítés egy évig ingyen Pro"),
      item("Motherboard fan control on most desktop boards: Nuvoton NCT67xx (ASUS, ASRock), Nuvoton NCT668x (MSI) and every ITE chip with 8-bit PWM (Gigabyte), on both Super I/O ports; MSI 800-series boards are not supported yet", "Alaplapi ventilátorvezérlés a legtöbb asztali alaplapon: Nuvoton NCT67xx (ASUS, ASRock), Nuvoton NCT668x (MSI) és minden 8 bites PWM-es ITE chip (Gigabyte), mindkét Super I/O porton; az MSI 800-as sorozat még nem támogatott"),
      item("Clearer message when a PC has no fan controller programs can reach (laptops, many prebuilt PCs)", "Érthetőbb üzenet, ha a gépen nincs programból elérhető ventilátorvezérlő (laptopok, sok gyári gép)"),
    ],
  },
  {
    version: "0.4.2",
    date: "2026-12-02",
    title: { en: "Cooling, fan curves and a new menu", hu: "Hűtés, ventilátorgörbék és új menü" },
    items: [
      item("Cooling page (Hardware): a 3D cooling map of your PC, each part colored by its temperature, with how much it cooled down or warmed up in the last 2 minutes; point at a part to see its temperature", "Hűtés oldal (Hardver): a géped 3D hűtési térképe, minden alkatrész a hőfoka szerint színezve, és hogy az elmúlt 2 percben mennyit hűlt vagy melegedett; mutass egy alkatrészre a hőfokáért"),
      item("Fan curves like in the BIOS, one each for the graphics card, the processor cooler and all case fans: drag five points, apply, and they come back at every start", "Ventilátorgörbék, mint a BIOS-ban, egy-egy a videókártyának, a processzorhűtőnek és az összes házventilátornak: húzz öt pontot, alkalmazd, és minden indításkor visszajönnek"),
      item("Graphics card fans: AMD Radeon RX 5000 and newer through the driver's own fan curve, NVIDIA as administrator; motherboard fan headers on ITE IT8688E/IT8689E boards (e.g. Gigabyte AORUS) as administrator with PawnIO", "Videókártya-ventilátorok: AMD Radeon RX 5000 és újabb a driver saját görbéjével, NVIDIA rendszergazdaként; alaplapi ventilátorcsatlakozók ITE IT8688E/IT8689E lapokon (pl. Gigabyte AORUS) rendszergazdaként, PawnIO-val"),
      item("Fan safety: never below 30%, full speed from 88 °C, and every fan goes back to the driver or BIOS when SystemCore quits", "Ventilátorvédelem: soha nem megy 30% alá, 88 °C-tól teljes fordulat, és kilépéskor minden ventilátor visszakerül a driverhez vagy a BIOS-hoz"),
      item("New half-circle menu: pick a section in the inner ring, its pages fan out around it; the whole menu folds away with the tab on its edge", "Új félkör alakú menü: a belső gyűrűben választott csoport oldalai legyezőszerűen nyílnak körülötte; az egész menü becsukható a szélén lévő füllel"),
      item("Updater: choose the drive or partition the updates download and unpack on, with its free space", "Frissítő: választható, melyik meghajtóra vagy partícióra töltődjenek le és csomagolódjanak ki a frissítések, a szabad hellyel együtt"),
      item("AMD graphics cards: fan speed in percent with a moving bar, and a stopped fan (zero-RPM mode) shows as 0 RPM instead of 'NVIDIA only'", "AMD videókártyák: ventilátorsebesség százalékban, mozgó csíkkal, és az álló ventilátor (Zero RPM mód) 0 RPM-ként jelenik meg az 'NVIDIA only' helyett"),
      item("What's new in SystemCore moved to the About page; News uses the full width", "A SystemCore újdonságai az About oldalra költöztek; a Hírek a teljes szélességet használják"),
      item("Fixes: Storage and Updater no longer stay on 'loading' when Windows was slow to list the drives at start; no status badge while everything works", "Javítások: a Tárhely és a Frissítő nem ragad 'betöltés' állapotban, ha a Windows induláskor lassan listázta a meghajtókat; nincs állapotjelvény, amíg minden működik"),
    ],
  },
  {
    version: "0.4.1",
    date: "2026-12-02",
    title: { en: "Games, My PC, display tools and many fixes", hu: "Játékok, Saját gép, kijelzőeszközök és sok javítás" },
    items: [
      item("Games page: every installed Steam, Epic and GOG game, with a performance mode per game (graphics card, CPU priority, power plan, fullscreen optimizations)", "Játékok oldal: minden telepített Steam-, Epic- és GOG-játék, játékonkénti teljesítmény móddal (videókártya, CPU-prioritás, energiaséma, teljes képernyős optimalizálás)"),
      item("My PC page: build your PC's look (case size and style, cooler, fans, graphics card mount, memory, LED strip); PC lighting shows this PC", "Saját gép oldal: állítsd össze a géped kinézetét (gépház mérete és stílusa, hűtő, ventilátorok, videókártya-rögzítés, memória, LED-szalag); a PC világítás ezt a gépet mutatja"),
      item("Display: test pictures with hold-to-compare, saturation on every graphics card, color-vision correction (lockable), resolution, refresh rate and scaling with automatic undo, reset asks first", "Kijelző: tesztképek nyomva tartható összehasonlítással, telítettség minden videókártyán, színlátás-korrekció (zárolható), felbontás, frissítési ráta és méretezés automatikus visszaállással, a visszaállítás rákérdez"),
      item("AMD and Intel graphics cards: temperature, core and memory clock and fan speed", "AMD és Intel videókártyák: hőmérséklet, mag- és memória-órajel, ventilátor-fordulatszám"),
      item("Every chart opens a large Analyze view: zoom into a part, lowest, average and highest values", "Minden grafikon nagy Elemzés nézetben nyitható: ráközelítés egy szakaszra, legkisebb, átlagos és legnagyobb érték"),
      item("Network: choose whether the internet goes through the cable or Wi-Fi; Hardware shows each adapter's type, link speed and which one carries the internet", "Hálózat: választható, hogy kábelen vagy Wi-Fi-n menjen az internet; a Hardver oldal mutatja az adapterek típusát, sebességét és hogy melyiken megy a net"),
      item("Storage shows how each drive is connected (NVMe, SATA, USB); What takes up space has drive tiles, search and clickable paths, and keeps measuring when you switch pages", "A Tárhely mutatja a meghajtók csatlakozását (NVMe, SATA, USB); a Mi foglalja a helyet meghajtó-csempéket, keresést és kattintható útvonalat kapott, és oldalváltáskor is tovább mér"),
      item("History: FPS per game, and Changes on this PC follows the app language", "Előzmények: FPS játékonként, és a Változások ezen a gépen követi az alkalmazás nyelvét"),
      item("Benchmark: requirement table with resizable columns, your real parts, and upgrade advice from the same maker", "Benchmark: átméretezhető oszlopú követelménytábla, a valódi alkatrészeid, és a saját gyártód termékeiből adott fejlesztési javaslat"),
      item("Peripherals: wireless and Bluetooth connection, headsets found through Windows audio, no duplicate or misnamed RGB devices, a device list to copy for bug reports", "Perifériák: vezeték nélküli és Bluetooth-kapcsolat, fejhallgatók a Windows hangeszközeiből, nincsenek dupla vagy rossz nevű RGB-eszközök, kimásolható eszközlista hibajelentéshez"),
      item("Back button on every page; the slow-PC check keeps running when you switch pages; feedback drafts are kept", "Vissza gomb minden oldalon; a lassú gép ellenőrzése oldalváltáskor is fut; a visszajelzés piszkozata megmarad"),
      item("Fixes: the installer now really installs the PawnIO driver (CPU temperature, RAM lighting); RGB no longer blinks when the window comes back; softer 3D lighting; the speed test bar fills smoothly; the Overview dials fit at every window size", "Javítások: a telepítő most már valóban feltelepíti a PawnIO drivert (CPU-hőmérséklet, RAM-világítás); az RGB nem villan fel, amikor visszahozod az ablakot; lágyabb 3D-fények; a sebességteszt sávja folyamatosan telik; az Áttekintés mérői minden ablakméretben elférnek"),
    ],
  },
  {
    version: "0.4.0",
    date: "2026-11-27",
    title: { en: "Game check, news, Updater, Loadout and more RGB hardware", hu: "Játékellenőrzés, hírek, Frissítő, Felszerelés és több RGB-hardver" },
    items: [
      item("Updater page: see which installed programs have an update, the download size and the free space left, then update them in one go (winget)", "Frissítő oldal: mely telepített programokhoz van frissítés, mekkora a letöltés és mennyi hely marad, majd egy kattintással frissíthetők (winget)"),
      item("Loadout page: game launchers, voice and streaming apps, monitoring and cleanup tools, plus the drivers and vendor tools made for your parts, installed in one click", "Felszerelés oldal: játékindítók, hang- és streamelőprogramok, figyelő- és takarítóeszközök, valamint az alkatrészeidhez való driverek és gyártói programok, egy kattintással telepítve"),
      item("RGB: ASRock Polychrome and Gigabyte RGB Fusion motherboards (USB and older SMBus boards), with the fans and coolers on their headers (Deepcool and others)", "RGB: ASRock Polychrome és Gigabyte RGB Fusion alaplapok (USB-s és régebbi SMBus-os lapok), a csatlakozóikra kötött ventilátorokkal és hűtőkkel (Deepcool és mások)"),
      item("RGB: Gigabyte AORUS and ASRock Radeon graphics cards (tested models only)", "RGB: Gigabyte AORUS és ASRock Radeon videókártyák (csak ellenőrzött modellek)"),
      item("RGB: newer Logitech mice and keyboards (RGB Effects), Logitech keyboards and Bluetooth devices, single-color Keychron backlights", "RGB: újabb Logitech egerek és billentyűzetek (RGB Effects), Logitech billentyűzetek és Bluetooth-eszközök, egyszínű Keychron háttérvilágítás"),
      item("About page with a feedback form: bug reports and ideas go straight to the developer", "Névjegy oldal visszajelzés-űrlappal: a hibajelentések és ötletek egyenesen a fejlesztőhöz jutnak"),
      item("Safety: no SMBus lighting access on DDR5 systems; Logitech colors are no longer saved to the device's memory", "Biztonság: DDR5-ös gépen nincs SMBus-világításhozzáférés; a Logitech-színek már nem mentődnek az eszköz memóriájába"),
      item("Consistent bars, inputs, checkboxes and loading indicators across every page", "Egységes sávok, szövegmezők, jelölőnégyzetek és betöltésjelzők minden oldalon"),
      item("News page: the latest IT, hardware and gaming news from Hungarian and English sites, plus this changelog", "Hírek oldal: a legfrissebb IT-, hardver- és gaming hírek magyar és angol oldalakról, valamint ez a változásnapló"),
      item("Benchmark: search any game on Steam and see how it would run, its minimum and recommended specs and what to upgrade", "Benchmark: bármelyik játék kereshető a Steamen, megmutatja, hogyan futna, mi a minimum és ajánlott gépigénye, és mit kell fejleszteni"),
      item("Overlay: CPU and GPU temperature shown big next to the label, red when the part runs hot", "Overlay: a CPU és GPU hőfoka nagyban a felirat mellett, pirosan, ha túlmelegszik"),
      item("Network: the program list only changes when you press Refresh", "Hálózat: a programlista csak a Frissítés gombra változik"),
    ],
  },
  {
    version: "0.3.0",
    date: "2026-11-27",
    title: { en: "RGB lighting, display profiles and Ryzen temperature", hu: "RGB-világítás, kijelzőprofilok és Ryzen-hőmérséklet" },
    items: [
      item("PC lighting and Peripherals pages with 3D scenes: take the PC apart and pick up your devices", "PC-világítás és Perifériák oldal 3D-s jelenetekkel: szedd szét a gépet, vedd kézbe az eszközeidet"),
      item("RGB control without vendor software: Windows Dynamic Lighting, Logitech, Razer, VIA/QMK keyboards and RGB RAM", "RGB-vezérlés gyártói program nélkül: Windows Dynamic Lighting, Logitech, Razer, VIA/QMK billentyűzetek és RGB RAM"),
      item("Display page: brightness, contrast, gamma, color temperature, NVIDIA vibrance and per-game color profiles", "Kijelző oldal: fényerő, kontraszt, gamma, színhőmérséklet, NVIDIA vibrance és játékonkénti színprofilok"),
      item("CPU temperature straight from the Ryzen sensor", "CPU-hőmérséklet közvetlenül a Ryzen szenzorából"),
      item("Redesigned Overview cockpit with temperature dials", "Megújult Áttekintés-műszerfal hőmérséklet-mutatókkal"),
    ],
  },
  {
    version: "0.2.0",
    date: "2026-11-26",
    title: { en: "Health score, benchmark and Hungarian UI", hu: "Állapotpontszám, benchmark és magyar felület" },
    items: [
      item("PC health score and a 10-second \"Why is my PC slow?\" diagnosis", "Gépállapot-pontszám és 10 másodperces „Miért lassú a gépem?” diagnózis"),
      item("Benchmark page: CPU and GPU load test with temperature curve and run history", "Benchmark oldal: CPU- és GPU-terhelésteszt hőmérsékletgörbével és korábbi mérésekkel"),
      item("Overheating (thermal throttling) detection with alerts", "Túlmelegedés (hőmérsékleti lassítás) felismerése riasztással"),
      item("Network usage per program, game session summaries, bottleneck indicator in the overlay", "Programonkénti hálózathasználat, játékmenet-összesítők, szűk keresztmetszet jelző az overlay-en"),
      item("Storage cleanup, light theme, custom accent color and Hungarian language", "Tárhely-takarítás, világos téma, saját kiemelőszín és magyar nyelv"),
    ],
  },
  {
    version: "0.1.1",
    date: "2026-11-25",
    title: { en: "FPS overlay, history and alerts", hu: "FPS-overlay, előzmények és riasztások" },
    items: [
      item("FPS, frame time and 1% low in the overlay; it can open by itself when a game goes fullscreen", "FPS, képkocka-idő és 1% low az overlay-en; magától megnyílhat, ha egy játék teljes képernyős lesz"),
      item("History page, Startup Apps page, ping and process actions", "Előzmények és Indítópult oldal, ping és folyamatműveletek"),
      item("Tray icon, start with Windows, Ctrl+Shift+O overlay hotkey and temperature/RAM notifications", "Tálcaikon, indulás a Windows-zal, Ctrl+Shift+O overlay-gyorsbillentyű és hőfok/RAM értesítések"),
    ],
  },
  {
    version: "0.1.0",
    date: "2026-11-25",
    title: { en: "First release", hu: "Első kiadás" },
    items: [item("Live CPU, GPU, memory, disk and network monitoring with an always-on-top overlay", "Élő CPU-, GPU-, memória-, lemez- és hálózatfigyelés, mindig felül lévő overlay-jel")],
  },
];
