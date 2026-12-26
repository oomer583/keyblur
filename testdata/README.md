# Test seti: ekran görüntüsünde sır bulma

Her şey SAHTE. Anahtarlar gerçek biçimde ama rastgele üretilmiş. Kart numaraları ödeme sağlayıcılarının herkese açık test numaraları. Gerçek anahtar yok.

## İçindekiler
- `images/pos_01 ... pos_30`: içinde sahte sır olan 30 görüntü (52 sır). Bulanıklaştırılması GEREKİR.
- `images/neg_01 ... neg_20`: bulanıklaştırılmaması gereken 20 görüntü (43 tuzak): commit kodu, UUID, dosya yolu, uzun URL, npm integrity, sipariş kodu, Base64 resim, renk kodu, MAC/IPv6.
- `ground_truth.csv`: her sırrın/tuzağın yeri.
- `gen.py`: aynı seti yeniden üretir (`python3 gen.py`). Seed sabit, aynı dosyalar çıkar.

## ground_truth.csv sütunları
`image` dosya adı, `kind` pos/neg, `role` secret/decoy, `type` türü, `text_len` uzunluk, `text_sha256` yazının kısa özeti (yazının kendisi tabloda YOK: gerçek biçimli sahte anahtarlar GitHub'ın sır korumasını tetikliyor), `x0,y0,x1,y1` son görüntüdeki piksel kutusu (sol-üst, sağ-alt), `theme` dark/light, `font_px`, `format` png/jpg kalitesi, `scale` küçültme.

## Nasıl ölçülür
- Yakalama oranı: `secret` kutularının kaçına senin bulanıklığın (en az %50 örtüşme) denk geldi.
- Yanlış alarm: `decoy` kutularının ve boş alanların kaçı bulanıklaştı.
- Süre: görüntü başına saniye.

## Sınırlar (dürüst olalım)
- Bunlar bilgisayarda çizilmiş görüntüler. Gerçek ekran görüntüsünde yazı tipi, kenar yumuşatma ve renkler daha dağınık olur. Bu set kolay bir alt sınırdır: burada başarısız olan araç gerçekte de başarısız olur, burada başarılı olan gerçekte başarısız olabilir.
- Üstüne kendi 20 gerçek, hassas bilgi içermeyen ekran görüntünü ekle ve oranları ayrı hesapla.
