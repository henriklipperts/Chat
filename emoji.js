// Emoji-Daten und Suche für Reaktionen und das Eingabefeld.
// Reine Daten und Logik, ohne DOM und ohne externe Bibliothek.
// Suche über deutsche Schlagwörter (ohne Beachtung von Groß/Klein und Umlauten).
// Emojis ohne Schlagwort findet man über die Kategorien oder den Kategorienamen (z. B. "tiere").

export const MAX_EMOJI_LEN = 16; // gleiche Grenze wie die Datenbank (char_length(emoji) <= 16)

// Schnellleiste beim Reagieren (unverändert zu den bisherigen Reaktionen)
export const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🔥'];

// Nur Emojis mit Text-Darstellung bekommen den Variation Selector, damit "❤" und "❤️" nie zwei verschiedene Reaktionen werden.
const fix = e => (/^\P{Emoji}*$/u.test(e) || [...e].length !== 1 || /[0-9#*]/.test(e) || /\p{Emoji_Presentation}/u.test(e)) ? e : e + '️';
const list = s => s.trim().split(/\s+/).map(fix);

const RAW = [
  ['smileys', 'Smileys', '😀', `
    😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 ☺️ 😚 😙 🥲 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🤥
    😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞
    😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 ☠️ 💩 🤡 👹 👺 👻 👽 👾 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾 🙈 🙉 🙊
    💋 💌 💘 💝 💖 💗 💓 💞 💕 💟 ❣️ 💔 ❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍 💯 💢 💥 💫 💦 💨 💬 💭 💤`],
  ['gesten', 'Gesten', '👋', `
    👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 🖕 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾
    🦵 🦶 👂 🦻 👃 🧠 🫀 🫁 🦷 🦴 👀 👁️ 👅 👄 👶 🧒 👦 👧 🧑 👱 👨 🧔 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🧏 🙇 🤦 🤷
    👮 🕵️ 💂 🥷 👷 🤴 👸 👳 👲 🧕 🤵 👰 🤰 🤱 👼 🎅 🤶 🦸 🦹 🧙 🧚 🧛 🧜 🧝 🧞 🧟 💆 💇 🚶 🧍 🧎 🏃 💃 🕺 👯 🧖
    🧗 🏄 🏊 🚴 🧘 🛀 👣`],
  ['tiere', 'Tiere', '🐶', `
    🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐽 🐸 🐵 🐒 🐔 🐧 🐦 🐤 🐣 🐥 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐜 🦟 🦗
    🕷️ 🦂 🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🦧 🐘 🦛 🦏 🐪 🐫 🦒 🦘 🐃 🐂 🐄 🐎 🐖 🐏
    🐑 🦙 🐐 🦌 🐕 🐩 🦮 🐈 🐓 🦃 🦚 🦜 🦢 🦩 🕊️ 🐇 🦝 🦨 🦡 🦦 🦥 🐁 🐀 🐿️ 🦔 🐾 🐉 🐲
    🌵 🎄 🌲 🌳 🌴 🌱 🌿 ☘️ 🍀 🎍 🍃 🍂 🍁 🍄 🌾 💐 🌷 🌹 🥀 🌺 🌸 🌼 🌻 🌞 🌝 🌛 🌜 🌚 🌕 🌖 🌗 🌘 🌑 🌒 🌓 🌔 🌙
    🌎 🌍 🌏 🪐 ⭐ 🌟 ✨ ⚡ ☄️ 🔥 🌪️ 🌈 ☀️ 🌤️ ⛅ 🌥️ ☁️ 🌦️ 🌧️ ⛈️ 🌩️ 🌨️ ❄️ ☃️ ⛄ 🌬️ 💧 ☔ ☂️ 🌊 🌫️`],
  ['essen', 'Essen', '🍔', `
    🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🌽 🥕 🧄 🧅 🥔 🍠 🥐 🥯 🍞 🥖 🥨
    🧀 🥚 🍳 🧈 🥞 🧇 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🥙 🧆 🌮 🌯 🥗 🥘 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍤 🍙 🍚 🍘 🍥 🥠 🥮 🍢 🍡
    🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 🍼 ☕ 🍵 🧃 🥤 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🍾 🧊 🥄 🍴 🍽️ 🥣 🥡 🥢 🧂`],
  ['aktivitaeten', 'Aktivitäten', '⚽', `
    ⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🥏 🎱 🏓 🏸 🏒 🏑 🥍 🏏 🥅 ⛳ 🏹 🎣 🤿 🥊 🥋 🎽 🛹 ⛸️ 🥌 🎿 ⛷️ 🏂 🏋️ 🤼 🤸 ⛹️ 🤺 🤾 🏌️ 🏇
    🤽 🚣 🚵 🏆 🥇 🥈 🥉 🏅 🎖️ 🏵️ 🎗️ 🎫 🎟️ 🎪 🤹 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 🎲 ♟️ 🎯 🎳 🎮 🎰 🧩
    🎵 🎶 🎁 🎈 🎉 🎊 🎀 🎆 🎇 🧨 🎃 🎋 🎎 🎏 🎐 🎑 🧧`],
  ['reisen', 'Reisen', '🚗', `
    🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🏍️ 🛵 🚲 🛴 🛺 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉
    ✈️ 🛫 🛬 🛩️ 💺 🛰️ 🚀 🛸 🚁 🛶 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ ⛽ 🚧 🚦 🚥 🚏 🗺️ 🗿 🗽 🗼 🏰 🏯 🏟️ 🎡 🎢 🎠 ⛲ ⛱️ 🏖️ 🏝️ 🏜️
    🌋 ⛰️ 🏔️ 🗻 🏕️ ⛺ 🏠 🏡 🏘️ 🏚️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ ⛪ 🕌 🕍 ⛩️ 🕋 🌁 🌃 🏙️ 🌄 🌅 🌆 🌇 🌉 ♨️ 🌌 🌠 🌐`],
  ['objekte', 'Objekte', '💡', `
    ⌚ 📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 💽 💾 💿 📀 📷 📸 📹 🎥 📽️ 🎞️ 📞 ☎️ 📟 📠 📺 📻 🎙️ 🎚️ 🎛️ 🧭 ⏱️ ⏲️ ⏰ 🕰️ ⌛ ⏳ 📡
    🔔 🔕 📢 📣 🔋 🔌 💡 🔦 🕯️ 🧯 🛒 💸 💵 💴 💶 💷 💰 💳 💎 ⚖️ 🧰 🔧 🔨 ⚒️ 🛠️ ⛏️ 🔩 ⚙️ 🧱 ⛓️ 🧲 🔫 💣 🔪 🗡️ ⚔️ 🛡️ 🚬 🏺 🔮 📿 🧿
    💈 ⚗️ 🔭 🔬 🩹 🩺 💊 💉 🩸 🧬 🦠 🧫 🧪 🌡️ 🧹 🧺 🧻 🚽 🚰 🚿 🛁 🧼 🧽 🧴 🛎️ 🔑 🗝️ 🚪 🛋️ 🛏️ 🧸 🖼️ 🛍️
    ✉️ 📩 📨 📧 📥 📤 📦 🏷️ 📪 📫 📬 📭 📮 📜 📃 📄 📑 🧾 📊 📈 📉 🗒️ 🗓️ 📆 📅 🗑️ 📇 🗃️ 🗳️ 🗄️ 📋 📁 📂 🗂️ 🗞️ 📰
    📓 📔 📒 📕 📗 📘 📙 📚 📖 🔖 🧷 🔗 📎 🖇️ 📐 📏 🧮 📌 📍 ✂️ 🖊️ 🖋️ ✒️ 🖌️ 🖍️ 📝 ✏️ 🔍 🔎 🔏 🔐 🔒 🔓
    👓 🕶️ 🥽 🥼 🦺 👔 👕 👖 🧣 🧤 🧥 🧦 👗 👘 🥻 🩱 🩲 🩳 👙 👚 👛 👜 👝 🎒 👞 👟 🥾 🥿 👠 👡 🩰 👢 👑 👒 🎩 🎓 🧢 ⛑️ 💄 💍 💼`],
  ['symbole', 'Symbole', '🔣', `
    ✅ ❌ ❎ ✔️ ✖️ ➕ ➖ ➗ ➰ ➿ 〽️ ✳️ ✴️ ❇️ ‼️ ⁉️ ❓ ❔ ❕ ❗ 〰️ ©️ ®️ ™️ #️⃣ *️⃣ 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟
    🔠 🔡 🔢 🔣 🔤 🅰️ 🆎 🅱️ 🆑 🆒 🆓 ℹ️ 🆔 Ⓜ️ 🆕 🆖 🅾️ 🆗 🅿️ 🆘 🆙 🆚 🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫ ⚪ 🟥 🟧 🟨 🟩 🟦 🟪 🟫
    ⬛ ⬜ ◼️ ◻️ ◾ ◽ ▪️ ▫️ 🔶 🔷 🔸 🔹 🔺 🔻 💠 🔘 🔳 🔲 ⚠️ 🚸 ⛔ 🚫 🚳 🚭 🚯 🚱 🚷 📵 🔞 ☢️ ☣️
    ⬆️ ↗️ ➡️ ↘️ ⬇️ ↙️ ⬅️ ↖️ ↕️ ↔️ ↩️ ↪️ ⤴️ ⤵️ 🔃 🔄 🔙 🔚 🔛 🔜 🔝 🛐 ⚛️ 🕉️ ✡️ ☸️ ☯️ ✝️ ☦️ ☪️ ☮️ 🕎 🔯
    ♈ ♉ ♊ ♋ ♌ ♍ ♎ ♏ ♐ ♑ ♒ ♓ ⛎ 🔀 🔁 🔂 ▶️ ⏩ ⏭️ ⏯️ ◀️ ⏪ ⏮️ 🔼 ⏫ 🔽 ⏬ ⏸️ ⏹️ ⏺️ ⏏️ 🎦 🔅 🔆 📶 📳 📴
    ♀️ ♂️ ♾️ ♻️ ⚜️ 🔱 📛 🔰 ⭕ ☑️ 💲 💱 🏁 🚩 🎌 🏴 🏳️ 🏴‍☠️ 🇩🇪 🇦🇹 🇨🇭 🇪🇺 🇺🇸 🇬🇧 🇫🇷 🇮🇹 🇪🇸`],
];

export const CATS = RAW.map(([id, name, icon, s]) => ({ id, name, icon: fix(icon), list: list(s) }));

// Deutsche Schlagwörter: "Emoji Wort Wort ..." pro Zeile
const KEYWORDS = `
😀 lachen grinsen froh glücklich lächeln
😃 lachen grinsen froh glücklich
😄 lachen grinsen froh freude
😁 lachen grinsen strahlen zähne
😆 lachen lustig haha
😅 lachen schweiß erleichtert puh
🤣 lachen rollen lol rofl
😂 lachen tränen weinen vor lachen lustig lol haha
🙂 lächeln freundlich nett
🙃 kopfstehen ironie umgedreht
😉 zwinkern flirten
😊 lächeln erröten froh süß
😇 engel heilig unschuldig
🥰 verliebt herz liebe lieb
😍 verliebt herzaugen liebe herz
🤩 begeistert sterne wow
😘 kuss küsschen kussmund herz
😗 kuss
😚 kuss
😋 lecker schmecken yummy
😛 zunge
😜 zunge zwinkern verrückt
🤪 verrückt crazy albern
😝 zunge albern
🤑 geld reich dollar
🤗 umarmung knuddeln drücken
🤭 kichern hand mund
🤫 psst leise ruhe geheimnis
🤔 nachdenken denken überlegen hmm
🤐 reißverschluss schweigen geheim
🤨 skeptisch augenbraue zweifel
😐 neutral emotionslos
😑 genervt ausdruckslos
😶 sprachlos stumm
😏 grinsen schmunzeln frech
😒 genervt unzufrieden
🙄 augen rollen genervt
😬 grimasse peinlich zähne
😌 erleichtert entspannt
😔 traurig nachdenklich
😪 müde schlafen
🤤 sabbern lecker
😴 schlafen müde schnarchen zzz
😷 maske krank
🤒 krank fieber thermometer
🤕 verletzt verband kopf
🤢 übel ekel schlecht grün
🤮 erbrechen kotzen übel
🤧 niesen erkältet schnupfen
🥵 heiß schwitzen hitze
🥶 kalt frieren
🥴 benommen schwindelig betrunken
😵 schwindelig tot k.o.
🤯 explodiert kopf wow schock
🤠 cowboy
🥳 party feiern geburtstag
😎 cool sonnenbrille
🤓 nerd streber brille
🧐 monokel prüfen genau
😕 verwirrt
😟 besorgt sorge
🙁 traurig enttäuscht
☹️ traurig
😮 überrascht staunen wow offen
😯 überrascht
😲 erstaunt schock wow
😳 erröten peinlich verlegen
🥺 bitte betteln flehen süß
😦 entsetzt
😧 ängstlich
😨 angst furcht schreck
😰 angst schweiß nervös
😥 traurig erleichtert
😢 weinen traurig träne
😭 weinen heulen laut traurig
😱 schreien schock angst
😖 verzweifelt
😣 anstrengen
😞 enttäuscht traurig
😓 schweiß traurig
😩 erschöpft müde
😫 erschöpft müde
🥱 gähnen müde langweilig
😤 schnauben wütend
😡 wütend sauer zornig rot
😠 wütend sauer böse
🤬 fluchen wütend schimpfen
😈 teufel böse
👿 teufel wütend böse
💀 totenkopf tot
☠️ totenkopf gefahr gift
💩 haufen kot scheiße
🤡 clown
👻 geist gespenst halloween
👽 alien außerirdischer
🤖 roboter
🙈 affe nicht sehen
🙉 affe nicht hören
🙊 affe nicht sprechen
💋 kuss lippen
💌 liebesbrief brief herz
💘 herz pfeil amor liebe
💝 herz geschenk schleife liebe
💖 herz glitzer liebe
💗 herz wachsend liebe
💓 herz schlagen liebe
💞 herz kreisend liebe
💕 herz zwei herzen liebe
💟 herz liebe
❣️ herz ausrufezeichen liebe
💔 gebrochenes herz traurig trennung
❤️ herz liebe rot lieb
🧡 herz orange liebe
💛 herz gelb liebe
💚 herz grün liebe
💙 herz blau liebe
💜 herz lila liebe
🤎 herz braun liebe
🖤 herz schwarz liebe
🤍 herz weiß liebe
💯 hundert perfekt volle punktzahl
💢 wut ärger
💥 explosion knall boom
💫 schwindelig sterne
💦 wasser tropfen schweiß
💨 wind schnell rennen
💬 sprechblase nachricht chat
💭 gedanken gedankenblase
💤 schlafen zzz müde
👋 winken hallo tschüss hi
✋ hand stopp hoch
👌 ok perfekt gut
✌️ frieden sieg victory
🤞 daumen drücken glück hoffen
🤟 liebe ich dich
🤘 rock metal
🤙 ruf mich an hang loose
👈 links zeigen
👉 rechts zeigen
👆 oben zeigen
👇 unten zeigen
☝️ eins oben zeigen
👍 daumen hoch gut ok super like
👎 daumen runter schlecht dislike
✊ faust kraft
👊 faust schlag
👏 klatschen applaus bravo
🙌 jubeln hände hoch feiern
🤝 handschlag deal einigung
🙏 bitte danke beten falten
💪 stark muskeln kraft bizeps
🧠 gehirn denken schlau
👀 augen schauen gucken
👅 zunge
👄 mund lippen
👶 baby
🙋 melden hand heben frage
🤦 facepalm peinlich kopf hand
🤷 schulterzucken keine ahnung
💃 tanzen tänzerin party
🕺 tanzen tänzer party
🐶 hund haustier
🐱 katze haustier
🐭 maus
🐹 hamster
🐰 hase kaninchen
🦊 fuchs
🐻 bär
🐼 panda
🐨 koala
🐯 tiger
🦁 löwe
🐮 kuh
🐷 schwein
🐸 frosch
🐵 affe
🐔 huhn hahn
🐧 pinguin
🐦 vogel
🦆 ente
🦅 adler
🦉 eule
🐺 wolf
🐴 pferd
🦄 einhorn
🐝 biene honig
🦋 schmetterling
🐌 schnecke langsam
🐞 marienkäfer
🕷️ spinne
🐢 schildkröte
🐍 schlange
🐙 krake tintenfisch oktopus
🦀 krabbe
🐠 fisch
🐬 delfin
🐳 wal
🦈 hai
🐘 elefant
🐒 affe
🦒 giraffe
🐑 schaf
🐇 hase kaninchen
🌹 rose blume liebe
🌷 tulpe blume
🌸 kirschblüte blume frühling
🌻 sonnenblume blume
🌲 tanne baum wald
🌳 baum
🍀 kleeblatt glück
🍁 ahorn herbst blatt
🍄 pilz
🌈 regenbogen
☀️ sonne sonnig sommer
⭐ stern
🌟 stern glitzer
✨ funkeln glitzer magie sterne
⚡ blitz schnell energie
🔥 feuer heiß flamme brennt stark
❄️ schnee winter kalt schneeflocke
☃️ schneemann winter
☔ regen regenschirm
🌊 welle meer wasser
🌙 mond nacht
🌍 erde welt globus
🍎 apfel
🍌 banane
🍓 erdbeere
🍉 wassermelone
🍇 trauben
🍕 pizza
🍔 burger hamburger
🍟 pommes fritten
🌭 hotdog
🌮 taco
🍝 nudeln pasta spaghetti
🍣 sushi
🍰 kuchen torte
🎂 geburtstag kuchen torte
🍫 schokolade
🍩 donut
🍪 keks plätzchen
🍦 eis softeis
🍿 popcorn kino
☕ kaffee tee heiß
🍺 bier
🍻 prost bier anstoßen
🥂 prost sekt anstoßen
🍷 wein rotwein
🍾 sekt champagner feiern
⚽ fußball
🏀 basketball
🏈 football
🎾 tennis
🏆 pokal sieg gewinner
🥇 gold erster platz sieg medaille
🎮 spielen videospiel gamer konsole
🎲 würfel spiel
🎯 ziel treffer dart
🎁 geschenk
🎈 luftballon party
🎉 party feiern konfetti glückwunsch gratulation
🎊 konfetti feiern party
🎵 musik note
🎤 mikrofon singen karaoke
🎧 kopfhörer musik
🎸 gitarre musik
🎬 film klappe kino
🚗 auto
🚀 rakete schnell start
✈️ flugzeug reisen urlaub
🚲 fahrrad
🚂 zug bahn
🏠 haus zuhause
🏖️ strand urlaub
⌚ uhr zeit
📱 handy smartphone telefon
💻 laptop computer
📷 foto kamera
📞 telefon anruf
💡 idee glühbirne licht
🔑 schlüssel
🔒 schloss sicher
💰 geld sack reich
💸 geld fliegen ausgeben
💎 diamant edelstein
📚 bücher lesen lernen
📝 notiz schreiben
📌 pin anpinnen wichtig
📎 büroklammer anhang
✅ erledigt haken ok ja fertig
❌ falsch kreuz nein abbrechen
⚠️ warnung achtung vorsicht
❓ frage fragezeichen
❗ ausrufezeichen wichtig achtung
➕ plus
➖ minus
🔴 roter kreis punkt
🟢 grüner kreis punkt
🔔 glocke benachrichtigung
👑 krone könig
💄 lippenstift
🇩🇪 deutschland flagge
🇦🇹 österreich flagge
🇨🇭 schweiz flagge
`;

// Suche: Kleinschreibung, Umlaute und Digraphen (ae, oe, ue) zusammenführen, ß → ss
const norm = s => s.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
  .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u').replace(/[^a-z0-9. ]/g, ' ').replace(/\s+/g, ' ').trim();

const KW = new Map();
KEYWORDS.trim().split('\n').forEach(line => {
  const i = line.indexOf(' ');
  if (i > 0) KW.set(fix(line.slice(0, i)), norm(line.slice(i + 1)));
});

const INDEX = [];
CATS.forEach(c => c.list.forEach(e => INDEX.push({ e, k: KW.get(e) || '', c: norm(c.name) })));
export const KEYWORD_COUNT = [...KW.keys()].filter(e => INDEX.some(x => x.e === e)).length;

// Liefert passende Emojis. Mehrere Wörter müssen alle passen. Wortanfang zählt mehr als Teilstück.
export function searchEmoji(query, limit = 150) {
  const raw = (query || '').trim(), exact = fix(raw);
  if (INDEX.some(x => x.e === exact)) return [exact];          // das Emoji selbst eingegeben
  const q = norm(raw); if (!q) return [];
  const toks = q.split(' ');
  const hits = [];
  for (const { e, k, c } of INDEX) {
    const words = k.split(' ');
    let score = 0;
    for (const t of toks) {
      let s = Infinity;
      if (words.includes(t)) s = 0;
      else if (words.some(w => w.startsWith(t))) s = 1;
      else if (k.includes(t)) s = 2;
      else if (c.startsWith(t)) s = 3;      // Kategorienamen wie "tiere"
      if (s === Infinity) { score = Infinity; break; }
      score += s;
    }
    if (score !== Infinity) hits.push([score + words.length / 100, e]);   // bei Gleichstand: weniger Schlagwörter = treffender
  }
  return hits.sort((a, b) => a[0] - b[0]).slice(0, limit).map(h => h[1]);
}
