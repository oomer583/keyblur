'use strict';
// Two languages: English (the source text, used as the key) and Turkish. A text without a Turkish entry simply stays English.
// {n} style holes are filled by t(). Keep the keys EXACTLY as they appear in the UI.
const TR = {
  // top bar of the editor
  'New screenshot (Ctrl+N)': 'Yeni ekran görüntüsü (Ctrl+N)',
  'Capture mode': 'Yakalama modu',
  'Delay': 'Gecikme',
  'Show / hide a hidden region (click it)': 'Gizli bir bölgeyi göster / gizle (tıkla)',
  'Hide an area: drag a box over something the scan missed (a name, a picture)': 'Bir alanı gizle: tarama kaçırdıysa (isim, resim) üstüne kutu çiz',
  'Pen (click again for colour and size)': 'Kalem (renk ve boyut için tekrar tıkla)',
  'Highlighter (click again for colour and size)': 'Fosforlu kalem (renk ve boyut için tekrar tıkla)',
  'Eraser: removes drawings only, never the blur': 'Silgi: sadece çizimleri siler, bulanıklığı asla',
  'Crop': 'Kırp',
  'Apply crop (Enter)': 'Kırpmayı uygula (Enter)',
  'Cancel (Esc)': 'İptal (Esc)',
  'Reset crop': 'Kırpmayı sıfırla',
  'Remove crop': 'Kırpmayı kaldır',
  'Undo (Ctrl+Z)': 'Geri al (Ctrl+Z)',
  'Redo (Ctrl+Y)': 'Yinele (Ctrl+Y)',
  'Save (Enter)': 'Kaydet (Enter)',
  'Copy (Ctrl+C): regions you opened stay open in the copy, all others stay hidden': 'Kopyala (Ctrl+C): açtığın bölgeler kopyada açık kalır, diğerleri gizli kalır',
  'More': 'Daha fazla',
  'Rectangle': 'Dikdörtgen',
  'Window': 'Pencere',
  'Full screen': 'Tam ekran',
  'Screenshot': 'Ekran görüntüsü',
  'No delay': 'Gecikme yok',
  '3 seconds': '3 saniye',
  '5 seconds': '5 saniye',
  '10 seconds': '10 saniye',
  '{n}s': '{n} sn',
  'Settings…': 'Ayarlar…',
  'Open the save folder': 'Kayıt klasörünü aç',
  'Size': 'Boyut',
  // name popup
  'Name this screenshot': 'Bu ekran görüntüsüne ad ver',
  'Project': 'Proje',
  'e.g. keyblur': 'ör. keyblur',
  'Topic (optional)': 'Konu (isteğe bağlı)',
  'e.g. login bug': 'ör. giriş hatası',
  'Enter = save · Esc = skip naming': 'Enter = kaydet · Esc = adlandırmayı atla',
  'Save': 'Kaydet',
  // status line
  'Scanning…': 'Taranıyor…',
  'Scanning… the image is blurred until it is ready': 'Taranıyor… hazır olana kadar resim bulanık',
  'Scanning… the clipboard only holds a "scanning" text for now': 'Taranıyor… şimdilik panoda sadece bir "taranıyor" yazısı var',
  '{n} region(s) hidden · hover a region and click to show/hide it · the automatic copy is fully hidden · Copy (Ctrl+C) keeps the regions you opened · Save always hides every region': '{n} bölge gizlendi · bir bölgenin üstüne gel, tıklayıp göster/gizle · otomatik kopya tamamen gizli · Kopyala (Ctrl+C) açtığın bölgeleri açık bırakır · Kaydet her bölgeyi her zaman gizler',
  'No secrets found · the clipboard has the original screenshot': 'Sır bulunamadı · panoda orijinal ekran görüntüsü var',
  'Area hidden · hover it and click to show it again · the clipboard has every box closed': 'Alan gizlendi · üstüne gelip tıklarsan tekrar gösterirsin · panoda her kutu kapalı',
  'Copied · {n} region(s) you opened are VISIBLE in this copy': 'Kopyalandı · açtığın {n} bölge bu kopyada GÖRÜNÜYOR',
  'Copied · every region is hidden in the copy': 'Kopyalandı · kopyada her bölge gizli',
  // capture bar and window picker
  'Click a window to capture it (Esc = cancel)': 'Yakalamak için bir pencereye tıkla (Esc = iptal)',
  // settings window
  'Settings': 'Ayarlar',
  'keyblur settings': 'keyblur ayarları',
  'One folder per project': 'Proje başına bir klasör',
  "A screenshot you name goes into a folder with the project's name, inside the save folder.": 'Adını verdiğin ekran görüntüsü, kayıt klasörünün içinde projenin adıyla bir klasöre gider.',
  'Auto-save every capture': 'Her çekimi otomatik kaydet',
  'Saves the redacted copy right after each capture. Off by default. The original picture is never saved.': 'Gizlenmiş kopyayı her çekimden hemen sonra kaydeder. Varsayılan olarak kapalı. Orijinal resim hiçbir zaman kaydedilmez.',
  'Save folder': 'Kayıt klasörü',
  "keyblur's own folder. Project folders are created inside it, not instead of it.": "keyblur'un kendi klasörü. Proje klasörleri bunun içinde oluşur, yerine geçmez.",
  'Change…': 'Değiştir…',
  'Open folder': 'Klasörü aç',
  'Changes apply at once.': 'Değişiklikler hemen uygulanır.',
  'Language': 'Dil',
  'The language of keyblur windows and notifications.': 'keyblur pencerelerinin ve bildirimlerinin dili.',
  // notifications, tray, dialogs
  'Edit and share': 'Düzenle ve paylaş',
  'Screenshot captured ({s} s). The clipboard has the fully redacted image.': 'Ekran görüntüsü alındı ({s} sn). Panoda tamamen gizlenmiş resim var.',
  ' Saved to {folder}.': ' {folder} klasörüne kaydedildi.',
  ' Click to edit.': ' Düzenlemek için tıkla.',
  'Could not capture the screen: ': 'Ekran yakalanamadı: ',
  'Ctrl+Shift+K is already used by another app, so keyblur cannot start from the keyboard. Use the tray icon (Capture now) instead.': 'Ctrl+Shift+K başka bir uygulama tarafından kullanılıyor, bu yüzden keyblur klavyeyle başlatılamıyor. Bunun yerine tepsi simgesini (Şimdi yakala) kullan.',
  'Capture now (Ctrl+Shift+K)': 'Şimdi yakala (Ctrl+Shift+K)',
  'Quit': 'Çık',
  'Choose the keyblur save folder': 'keyblur kayıt klasörünü seç',
  'keyblur: scanning… (the image is not ready yet)': 'keyblur: taranıyor… (resim henüz hazır değil)',
};
const LANGS = ['en', 'tr'];
function t(lang, s, vars) {
  let o = lang === 'tr' && TR[s] ? TR[s] : s;
  if (vars) for (const k of Object.keys(vars)) o = o.split('{' + k + '}').join(String(vars[k]));
  return o;
}
module.exports = { TR, LANGS, t };
