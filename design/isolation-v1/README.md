# PWFabric · Üçüncü taraf kod izolasyonu

[**Mimari karar metni**](DESIGN.tr.md) · [Diyagram](architecture.svg) · [Uygulayıcı eki](INTEGRATION.tr.md) · [Kabul planı](ACCEPTANCE.tr.md)

Bu, `7d6dd5b9b2cc1fe61e6dcb099207667555679f2c` üzerine bir **tasarım önerisidir**. Uygulanmış motor davranışı veya onaylanmış spec değildir. Bağımsız `pwfabric/spec` çalışma alanında bulunmadığından öneri motor deposundaki `design/isolation-v1` dizinindedir. Paket, runner, CLI, mevcut uygulama ve dağıtım ayarları değiştirilmedi.

## Kaynak kodu bağlantısı

Sürüm adayı içine host pinlerine göre çalışan ilk karar sözleşmesi eklendi: [isolation.ts](../../packages/contracts/src/fabric/isolation.ts). Bu saf API yürütme endpoint değildir; paket yükleyicileri ve runner ile henüz entegre edilmedi. [Altı unit test](../../packages/contracts/src/fabric/__tests__/isolation.test.ts) host pin eşleşmesi, izinler, epoch ve adaptör yokluğunu denetler.

## Sözleşme dosyaları

| Şema | Örnek ve anlamı |
|---|---|
| [request](schemas/request.schema.json) | [Paketin istediği işlemler](examples/request.json). `atom` tam dosya yolu yerine host planındaki yerel, benzersiz ad. |
| [policy](schemas/policy.schema.json) | [Tek bir yerleşim için host kararı](examples/policy.json). Örnek özetler temsilidir. Gerçek yayında kullanılamaz. |
| [message](schemas/message.schema.json) | [Çağrı](examples/evaluate.json), [sonuç](examples/result.json) veya [hata](examples/fault.json). İki cevap aynı isteğin alternatifleridir. |
| [view](schemas/view.schema.json) | [Görünüm](examples/view.json). Metin, dikey grup ve host'un onaylı UI işlemi. |

Bunlar semantik doğrulama gerektiren dar bir ilk profildir. Yetkili host bileşenleri için ayrı ve dağıtım sahibinin denetiminde tutulan güven listesi vardır. Üçüncü taraf şemasında `trusted` seçeneği bulunmaz. `epoch` güvenilir host'un etkin politika nesliyle eşleşir. `essential` engellenen bir yerleşimin tüm açılışı durdurup durdurmayacağını belirtir. Profil ve işlem kataloğu host'a aittir. Geçerli şema, yükleme izni vermez.

## Semantik kontroller

1. Bir isteğin kapsamı sabitlenmiş kaynak paketi ve ilgili atomdur. Uygulama, paket, kararlı sürüm, kaynak, bağımlılık kapanışı, yayın baytları ve yerleşim güvenilir plandan gelmelidir. Yalnızca sürüm alanına bakarak eşleştirme yapılamaz. Örnekteki paket adı ve kararlı sürüm sözdizimi bir alt kümedir. Kimlikler kırpılmaz, başka bir kimliğe dönüştürülmez.
2. `view/1` yalnızca block ve renderer verisi içindir. `compute-js/1` block, handler veya capability için saf hesaplamadır. `broker/1` yalnızca connector ve provider bağlamasıdır. Eşleşmeler şemaya ek olarak kontrol edilir. Bilinmeyen profil ve eksik adaptör reddedilir. Veri dışı renderer, özel WASM ve DOM bu protokole dahil edilmez.
3. Gerekli ve isteğe bağlı işlem adları kesişemez. İstenmemiş grant ve eksik zorunlu izin hatadır. İzinli kontrol için host kataloğu `ui` etkisini gerektirir. `quantity_read` yalnızca izinli sayıyı verir. `quantity_set` 50, 100, 250 seçeneklerinden birini yerleşime yazar. `quantity_hint` zorunlu değildir. Misafir çıktısı sayı kaynağı olarak kabul edilmez. Güvenilir denetimde gerçek değer her zaman host'tan gelir.
4. Mesaj başlangıçta ayrıcalıksız veridir. Host, kanal sahipliği, boyut ve oran sınırını JSON ayrıştırmadan önce, sürüm ve alanları kullanmadan önce doğrular. Kök düğüm derinliği 1. Şemadan sonraki kontrol derinliği 6 ve toplam 64 düğümle sınırlar. `allow` yalnızca **bu örnek için belge kabulü** demektir. HTML benzeri metin düz yazı olarak kabul edilir.
5. Kilit için tüm kaynaklar UTF-8 paket adı, sürüm ve `hashPack` özetinden oluşan `[name, version, digest]` üçlüleriyle temsil edilir. Tekilleştirilen üçlüler kanonik JSON baytlarına göre sıralanır. Döngüler ve aynı ad/sürüm için çakışan içerik reddedilir. Host ayrıca kaynak, çıktı ve yerleşim eşleşmelerinin tamamını ve çalışma profilini doğrular. Planın tamamı güven kökünden doğrulanır. İmzalama ve dağıtım altyapısı bu örneğin dışında kalır.

## Tekrarlama

Python 3 ve `jsonschema` 4.x ile bu dizinde çalıştırın.

```sh
python3 check.py
```

[Örnek vakalar](examples/cases.json) her satırda hedef, değişecek alan, yeni değer ve beklenen kararı taşır. [Sonuç](design-check.txt) dört şemayı, altı belgeyi, değişiklikleri ve ağaç sınırlarını kapsar. Denetleyici yalnızca örnek katalog için yazılmıştır. Güvenilmeyen baytları ayrıştırmak veya gerçek bir işlem yetkilendirmek için kullanılamaz.

Eski [metin adaptörü testi](quickjs-baseline.txt) motor kökünde, bağımlılıkları kuruluysa `node tools/isolated-block/test.mjs` ile çalışır. Bu kayıt yeni profil testi değildir. Kabul planındaki çalışma zamanı vakaları bu teslimatta yürütülmedi.
