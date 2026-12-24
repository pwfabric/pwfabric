# Üçüncü taraf kod izolasyonu

> **Status (engine 5.3.0).** This is the original proposal, kept as written. Part of it shipped in 5.0; see [README.md](README.md) for what shipped and what did not, and [ACCEPTANCE.md](ACCEPTANCE.md) for each acceptance case. Statements below about the "current" engine describe the 5.0.0 candidate `7d6dd5b`.

**PWFabric 5.0 · Mimari karar taslağı 01 · Isolation 1.0**

Bir paketi yüklemek, paketin koduna host yetkisi vermez. Her çalıştırılabilir birim, kullandığı framework ve giriş yolu ne olursa olsun, ilk çalıştırmadan önce aynı karardan geçer. İyi tanınan bir yayıncı, geçerli bir imza veya başarılı bir derleme bu kararı tek başına veremez.

## Çalıştırma kararı

| Sonuç | Koşul | Uygulama |
|---|---|---|
| **Trusted** | Host sahibi, kendi güven tabanına aldığı bileşenin tam içeriğini bu kullanım için sabitlemiş. | Doğrudan yükleme. Bileşen host ile aynı yetkiye sahip kabul edilir. |
| **Isolated** | Üçüncü tarafın veri sözleşmesi biliniyor. Gerekli korumaları sağlayan host adaptörü hazır. | Ayrı yürütme ortamı veya kısıtlı veri yorumu. Host yalnızca izinli sonuçları uygular. |
| **Blocked** | Tanımsız tür, geçersiz bütünlük, yasak, eksik izin veya yetersiz adaptör. | Kod çalışmaz. Zorunlu bileşense işlem durur. İsteğe bağlıysa host erişilebilir bir açıklama gösterir. |

## Bir geliştirici için anlamı

Bir React kartı, Vue bileşeni, özel element veya gelecekteki bir renderer aynı kurala tabidir. Mevcut bir DOM modülünün yalnızca adını değiştirmek onu yalıtmaz. Yazar ilk sürümde güvenli görünüm verisi sağlar veya kısıtlı bir hesaplama modülü üretir. Host kendi renderer'ı ile çizer. Ham DOM bağımlılığı olan üçüncü taraf bileşen, uygun ortam gelene kadar engellenir.

> **Karar sınırı** — Bu dosya hedef davranışı tanımlar. Mevcut 5.0 sürüm adayı genel izolasyon sağlamıyor. Tasarım, güvenlik testi veya üretim izni yerine geçmez. Interaction 1.0 ve pwpack 1.3 biçimleri bu öneriyle değişmez.

---

# Güven sınırları

Host, yayınlanacak kodun kimliğini ve yürütme profilini belirler. Çalışan her uygulama için ayrı bir izin denetçisi oluşturur. Misafir, kendisine sunulan verilerle sınırlı bir sonuç hesaplar. Kalıcı değişiklik yapabilecek tek yol host üzerinden geçer.

![Host ve misafir çalışma sınırları](architecture.svg)

## Bileşenlerin sorumlulukları

1. **Politika çözücü** paket, bağımlılık, derleme ve yayın kimliklerini doğrular. Çıktısı hangi girişin hangi profille yüklenebileceğini belirler. Karar kaydı oturum yetkisi taşımaz.
2. **İzolasyon yöneticisi** her yerleşime ayrı kapsam, bütçe ve iptal sinyali verir. Yalnızca host'un kurduğu adaptörleri seçer. Runner başlangıcı, sayfa değişimi ve kapanışla uyumludur.
3. **İzin denetçisi** kullanıcı, oturum, işlem, kaynak, etki ve güncel sürümü kontrol eder. Aynı denetim fare, klavye, dokunma, Interaction ve MCP çağrıları için geçerlidir.
4. **Güvenilir çizici ve yürütücü** sınırlı görünüm verisini erişilebilir kontrollere çevirir. Mevcut state, form, behavior, action ve connector mekanizmalarına gider. Misafire çalıştırılabilir callback vermez.

> **Varsayım** — Host yazılımı, politika deposu, doğrulayıcı, platform izolasyon mekanizması ve yetkili backend güven tabanındadır. Ele geçirilmiş bir host, tarayıcı veya işletim sistemine karşı bu tasarım koruma vaat etmez.

---

# Türler ve yürütme profilleri

Her çalıştırılabilir öğe için kategori ve profil ayrı doğrulanır. Aşağıdaki tablo hedef kapsamı gösterir. Bugün yalnızca sınırlı QuickJS metin deneyi var. Profilin bu tabloda yer alması çalıştırma yetkisi sağlamaz.

| Girdi | Hedef profil | Sınır |
|---|---|---|
| Görsel blok, özel çizici çıktısı | `view/1` | Kod içermez. Doğrulanmış veri ağacını host çizer. |
| Blok mantığı, hesaplama, capability, action handler | `compute-js/1` | Yeni bir QuickJS bağlamında tek, saf çağrı. Çıktı veri veya doğrulanabilir görünüm. |
| Connector ve provider | `broker/1` | Host'un tanımlı operasyonu. Gerekli veri dönüşümü ayrı bir saf hesaplama olarak sınıflanır. |
| WASM | `compute-wasm/1` | Ayrılmış profil. Bellek, komut sayacı ve sonlandırma doğrulanana kadar kapalı. |
| React DOM, Vue, Angular, Svelte, Web Components, özel JS renderer | `dom/1` | Ayrılmış profil. Serbest tarayıcı kodu ilk sürümde engellenir. |
| Tema, CSS, SVG, pattern, ifade, medya | Kısıtlı veri yolu | Host şeması ve izinli dönüşümler. Kod, etkin içerik veya dış kaynak türetiyorsa reddet. |
| Tanınmayan tür, özel derleyici, yükleyici, eklenti | Yok | Engelle. Yeni profil ve güvenlik testleri olmadan çalıştırma. |

## Neden iframe tek başına yeterli değil?

Sandbox uygulanmış bir iframe kendi belgesinde kod çalıştırabilir. Üst belgeye erişimi kısıtlamak tüm ağ çıkışlarını, kendi sayfasını değiştirmeyi ve CPU tüketimini garanti altına almaz. Worker da tek başına ağ yetkisini kaldırmaz. Bu yüzden serbest DOM koduna otomatik geçiş yoktur.

Gelecekteki DOM profili ayrı ve kimliksiz köken, asgari iframe izinleri, host denetimli ağ ve yönlendirme engeli, ayrı kaynak bütçesi, kapatılabilir süreç ve özel kanal gerektirir. İzinler ispatlanamıyorsa profil kapalı kalır. Başlangıçta yalnızca güvenilir host çizicisi DOM'a dokunur.

---

# Paketten yayına güven zinciri

## 1 · Kabul ve sınıflandırma

`pwf add` paketi çalıştırmadan okur. Arşiv yolu, link, boyut ve tekrar kontrolleri korunur. Paket içeriği, sabitlenen bağımlılıklar ve ortak kütüphaneler birlikte taranır. Blok, capability, connector ve provider dışında üretilen kod ve veri içindeki çalıştırma noktaları da envantere girer. Tespit edilemeyen dinamik bağımlılık reddedilir.

Kaynak sınıflandırması derleme öncesinde yapılır. Güvenilir giriş, izole bağımlılığı kendi bundle'ına gömemez. Bu kenar veri sözleşmesine dönüşür veya derleme durur. Aynı modülü paylaşan provider işlevleri ayrı ayrı denetlenir. En az birinin sınırlaması paylaşılan koda zarar veriyorsa doğrudan import yasaktır.

## 2 · Üretim ve doğrulama

`hashPack` içerik özetiyle arşiv baytlarının özeti ayrıdır. İlki onay kapsamındaki kaynakları, ikincisi indirilen dosyayı doğrular. Çalıştırılacak gerçek baytlar için ayrıca SHA-256 alınır. Araç sürümü, seçenekler ve erişilen dosyalar önbellek anahtarına katılır. Host, kullanıcı tarafından taşınan derleme önbelleğine kendiliğinden güvenmez.

Derleme işi salt okunur girdiler, ayrı geçici çıktı dizini, ağ ve sır erişimi olmayan kısıtlı süreçte çalışır. Paket kurulum betiği, keyfi config, eklenti veya migration modülü çalıştırılmaz. Sınır sağlanamıyorsa yalnızca veri doğrulaması yapılır. Dev, watch, önizleme, test, SSR ve statik HTML üretimi de aynı kurala uyar.

## 3 · Yayın ve ilk çizim

İzole kodun baytları pasif veri olarak taşınır. Normal modül manifestine, preload listesine, import map'e, ortak registry'ye veya ilk HTML'e girmez. Misafir varlıklarının doğrudan açılması etkin belge üretmemelidir. Host sabit boyutlu güvenli yer tutucu çizer. Hydration yalnızca doğrulanmış kararla başlar.

> **Bütünlük kökü** — Host sürümüyle güvenilir kanaldan dağıtılan kilit, yayın planının özetini sabitler. Alternatif olarak önceden güvenilen anahtarla plan doğrulanır. Paketin kendi anahtarı geçersizdir. Statik site kendi doğrulayıcısını da değiştirebilen bir yayıncıya karşı bağımsız güven kökü sağlayamaz.

---

# Politika ve yetki hesabı

## İki ayrı sahip

Paket yazarı neye ihtiyaç duyduğunu bildirir. Bu beyan önerilen bağımsız `request` belgesidir. Bir uygulamaya yüklenmesi herhangi bir izin vermez. Host sahibi kendi güvenilir kaynağından `policy` belgesini sağlar. Örneklerdeki bu belgeler mevcut pwpack manifestine doğrudan eklenmez.

Politika uygulama, paket, sürüm, tam içerik özeti, bağımlılık kapanışı, atom, tür, profil, yayın baytları ve yerleşime bağlanır. Kapanış özeti, kök dahil erişilen tüm paket kimlikleri ile içerik özetlerinin UTF-8 bayt sırasına konmuş, RFC 8785 ile kanonikleştirilmiş JSON dizisinin SHA-256 değeridir. Aynı ada ve sürüme sahip farklı içerikler farklı kimliklerdir. Derleme kararı ile çalışan host'un sürüm kuralı uyuşmazsa yükleme durur.

## Karar sırası

1. Sürümü, şemayı, güven kökünü ve gerçekte kullanılacak baytları doğrula. Çakışma, iptal, açık yasak ve bilinmeyen durum her iznin önüne geçer.
2. Host'un güven tabanı listesi yalnızca host bileşenlerini doğrudan çalıştırabilir. Paket beyanı veya kullanıcı tıklaması bir misafiri bu listeye taşıyamaz.
3. Tam eşleşen tek politika kaydı ve desteklenen profil ara. Profil yoksa **Blocked**. Sürüm aralığı, ad öneki, wildcard, URL veya imza ile toplu yetki verilmez.
4. İstenen işlemleri, host'un bu yerleşim için tanımladığı işlemlerle kesiştir. Gerekli işlem eksikse başlatma. İsteğe bağlı işlem yoksa API, görünüm ve keşiften düşür.
5. Her çağrıda sonucu mevcut kullanıcı izinleri, tenant, uygulama, sayfa, görünürlük, alan, satır, veri sınıfı ve oturum geçerliliği ile tekrar sınırla. Backend son kararı verir. Çelişkide reddet.

> **Dağıtım** — Güncelleme, geri alma ve kaldırma eski oturumları sonlandırır. Yetkiler yeni özete taşınmaz. Çevrimdışı yalnızca yerel olarak doğrulanabilen geçerli politika kullanılabilir. Güncel revokasyon bilgisi gerektiren işlemler çevrimdışı kapalıdır.

---

# Veri ve işlem sözleşmesi

Misafir, erişim anahtarı veya host API nesnesi almaz. Bir işlem adı, host'un doğruladığı katalogdaki tek bir tanıma çözülür. Yetki yalnızca o yerleşimde ve tanımın belirlediği etkiyle geçerlidir. Host kataloğu kapalı bir listedir. Paket bu listeyi genişletemez.

| Alan | İzin verilebilir | Her koşulda yasak |
|---|---|---|
| State | Belirli yerleşimin açıkça tanımlı alanı ve tipi | Tüm store, serbest anahtar yolu, başka instance |
| Veri | Adı sabit sorgunun sınırlı ve filtrelenmiş sonucu | Ham kaynak, kimlik bilgisi, serbest sorgu veya URL |
| Navigation | İzinli sayfa kimliği ve tipli parametre | Keyfi URL, script, dış pencere, kullanıcıdan alınan hedef |
| Olay | Host'un kaydettiği semantik işlem ve sürümü | Genel event bus, DOM olayı taklidi, yeni araç kaydı |
| Yazma | Güvenilir formun gözden geçirilmiş alanları | Misafirin ürettiği onay, otomatik yeniden deneme |

## Connector ve provider

Host katalog kaydı hedef servisi, yolu, metodu, giriş şemasını, cevap alanlarını, veri sınıfını, üst sınırı ve izin koşullarını sabitler. Paket yalnızca adı bilinen işleme veri önerir. Host URL, başlık ve credential oluşturmayı kendi üstlenir. Özel anahtarlar sunucuda kalır. Yetkilendirme kullanıcı ve kayıt düzeyinde backend tarafından yenilenir.

Sunucu vekili hedefi doğrular, yönlendirmeyi kapatır ve izin listesi dışında kalan ağ hedeflerini reddeder. İstek boyutu, zaman aşımı ve yanıt boyutu sınırlıdır. Yetki gerektiren her veri servisi açıkça yapılandırılır. Vekil yoksa ilgili işlem kapanır. Tarayıcıda çalışan imtiyazlı bir üçüncü taraf connector'a geçiş yoktur.

## Bilgi akışı

İlk profilde misafire yalnızca herkese açık veya bu amaç için açıkça çıkarılmış hassas olmayan alanlar gönderilir. Kullanıcı kimliği, serbest metin, özel kayıtlar, form sırları ve ham session hiçbir zaman girmez. Sorgu sonucu, site içi bağlantı, telemetri ve model bağlamı ayrı çıkışlar sayılır. Misafir çıktısı otomatik olarak başka bir hedefe aktarılamaz. Gizli değerler gerekirse güvenilir kontrol içinde kalır.

---

# Mesajlar ve kısıtlı görünüm

## Tek çağrı, tek sonuç

`compute-js/1` için güvenilir adaptör yeni bir VM başlatır. Host'un sahip olduğu özel kanalda **evaluate → result** veya **evaluate → fault** akışı vardır. Misafire MessagePort, window, fetch, import, dosya, saat, timer, paylaşılan bellek ya da host nesnesi verilmez. Misafir yalnızca veri okur ve sonuç döndürür. Adaptör başlığı kendisi üretir. Model ve paket başlık seçemez.

```json
{"v":"1.0","type":"evaluate","call":"c_7","revision":12,
 "input":{"quantity":100}}
{"v":"1.0","type":"result","call":"c_7","revision":12,
 "output":{"kind":"text","text":"100"}}
```

Her satır grubu bağımsız bir JSON belgesidir. Kanal, uygulama instance'ı, yerleşim, sayfa, oturum ve politika nesilleri ile içerik özeti host belleğinde eşleştirilir. `call` o kanalın ömründe bir kez kullanılır. Kimlik doğrulama aracı olarak kullanılamaz. Eşleşmeyen, geç, tekrarlı veya talep edilmemiş sonuç yayınlanmaz.

## Çıktı çeşitleri

- `text` ve `stack` güvenilir çiziciye sınırlı metin ve yerleşim sunar. `control` yalnızca önceden onaylı bir UI işlemine referans verir. Etiket, odak sırası, erişilebilir ad ve etkinlik koşulunu host belirler. Bir yazma işlemi doğrudan kontrol olarak çizilemez.
- `value` yalnızca tanımlı hesaplamanın alan şemasına uyan düz veri döndürür. İzin veya eylem oluşturmaz. Host, kod çıktısını komut, URL, stil, HTML veya ifade olarak yeniden yorumlamaz.
- `view/1` aynı görünüm ağacını statik olarak kullanır. `broker/1` misafir JS çalıştırmaz. Genel RPC, misafir kaynaklı asenkron çağrı ve serbest abonelik yoktur.

> **Kodlama sınırı** — UTF-8 JSON, benzersiz anahtarlar, sonlu sayılar, güvenli tamsayılar ve kapalı alan listesi zorunlu. Özel prototip anahtarları, döngü, işlev, erişimci, transfer edilebilir nesne ve ikili yük kabul edilmez. Boyut sınırı ayrıştırmadan önce uygulanır. Düğüm sayısı ve derinlik ayrıştırma sırasında sınırlandırılır.

---

# İnsan ve AI aynı işlemi kullanır

## Örnek · kapasite seçimi

Bir üçüncü taraf kartı, kullanıcının seçtiği birim sayısını gösteriyor. Paketin istediği iki işlem `quantity_read` ve `quantity_set`. Host yazma ve ağ izni vermiyor. Değer yalnızca bu kartın taslağında tutuluyor.

| Aşama | Güvenilir host'un yaptığı işlem |
|---|---|
| Keşif | Kendi kataloğundan `quantity_set` işlemini, 50, 100, 250 seçeneklerini ve güncel revizyonu yayımlar. |
| Kullanım | Kullanıcı ya da MCP istemcisi 100 seçer. İki kanal aynı `invoke` yoluna girer. Misafir kimlik bilgisi almaz. |
| Doğrulama | Gerçek kontrolün bağını, açık sayfayı, rolü, nesli, şemayı ve revizyonu denetler. İşlem etkisi `ui` olarak sabittir. |
| Yürütme | Mevcut action mekanizması yerleşimin alanını değiştirir. Gözlemci yeni revizyonu alır. Görünüm aynı state'ten yeniden hesaplanır. |
| Yarış | İnsan değeri 250 yaptıktan sonra önceki revizyonla gelen çağrı `stale` döner. Tekrar keşif gerekir. |

## Yan etkili işlem

Gönderim, tanımı host tarafından onaylanmış ayrı bir `write` işlemidir. Misafir, salt okunur bir aracı gönderime çeviremez. Güvenilir form, hedefi ve gönderilecek alanları onaydan önce dondurur. Host kaydı kullanıcı, hedef, işlem, alanların özeti, revizyon, geçerlilik süresi ve tek kullanımlık istek kimliğiyle eşler. Onay ekranı misafir alanının dışında çizilir.

İptal veya alan değişikliği onayı geçersiz kılar. Onay sonrası ve gönderimden hemen önce yetki yeniden denetlenir. Backend aynı kullanıcı ve işlem anahtarını atomik olarak tekilleştirir. Sonuç belirsizse durum sorgulanır. Kayıt doğrulanmadan başarı gösterilmez.

> **Keşif sınırı** — Interaction 1.0 korunur. İç isimler ve görünür araç kimlikleri host tarafından çakışmasız eşlenir. Yetkisiz, kapalı veya ilgisiz araçlar listelenmez. Misafir metni veri olarak işaretlenir. Araç açıklamasına, sistem talimatına veya onay kanıtına dönüşmez. MCP yalnızca geçerli handle'ı görür.

---

# Yaşam döngüsü ve bütçeler

## Kapsamın sahibi runner'dır

**Denetle → Hazırla → Etkin → İptal et → Kapat.** Her adımda hata olursa önce yetkiler geri çekilir. Başlatma yarım kaldığında edinilen kaynaklar ters sırada serbest bırakılır. Kapanmış kimlik yeniden etkinleşmez.

- **Uygulama** politika anlık görüntüsünü, kimlik neslini ve toplam kaynak bütçesini taşır. Her mount yeni kapsam oluşturur. Statik önbellekte yalnızca doğrulanmış ve değişmez baytlar paylaşılabilir.
- **Sayfa** alt kapsam açar. Sayfa değişimi, kullanıcı değişimi, logout, izin kaybı ve paket değişiminde önce nesil artar. Önceki kanallar, keşif ve onaylar o anda geçersizdir. Yeni kapsam yeniden yetkilendirilir.
- **Yerleşim** kendi kayıtlarını, aboneliklerini, geçici verilerini ve çağrılarını tutar. Repeat satırları ayrı kimlik taşır. Satırın indeksinin değişmesi başka kayda yetki devretmez.
- **Kapatma** yeni çağrıları durdurur, kayıtları kaldırır, bekleyen işleri iptal eder, portları kapatır ve süreç sonunu bekler. Sonlandırılamayan adaptör karantinaya alınır. Aynı işlem tekrar güvenle çağrılabilir.

## İlk ölçüm için önerilen tavanlar

| Kaynak | Tek çağrı veya yerleşim | Uygulama düzeyi |
|---|---|---|
| Kod ve veri | 32 KiB JS, 8 KiB girdi, 8 KiB çıktı | Aynı anda 4 çağrı, en çok 16 bekleyen |
| Görünüm | 64 düğüm, derinlik 6, tek metin 512 karakter | En çok 32 etkin yerleşim |
| Hesap | 4 MiB VM heap, 128 KiB stack, 100 ms hesap bütçesi | Başlangıç dahil 3 s dış sonlandırma süresi |
| Hız | Yerleşim başına saniyede 10 çağrı | Uygulama başına saniyede 40 çağrı |

Host toplam bellek ve süreç sayısını ayrıca sınırlar. VM heap kotası süreç belleğinin tamamını kapsamaz. Gözlemci misafirle aynı olay döngüsüne bağlı olamaz. Kota sağlayamayan adaptör seçilemez. Bunlar test edilmesi gereken tasarım değerleridir.

---

# Hatalar ve güvenlik kontrolleri

## Dışarıya dönen hata sınıfları

| Interaction 1.0 | Kullanım |
|---|---|
| `denied` | İzin, kullanıcı onayı veya görünürlük yok. Kaynağın varlığı açıklanmaz. |
| `invalid_input` | İzinli bir işlemin giriş şeması veya değeri hatalı. |
| `stale` | İşlem uygulanmadan önce revizyon, kapsam veya taslak değişti. |
| `unavailable` | Instance kapalı, adaptör devre dışı veya eski handle kullanıldı. |
| `busy` | Güvenli eşzamanlılık sınırı dolu. Sınırsız kuyruğa alma yok. |
| `failed` | Etki oluşmadığı bilinen hesaplama, protokol veya servis hatası. |
| `outcome_unknown` | Yan etki başlatıldı, kesin sonuç alınamadı. Yeniden gönderme yapılmaz. |

## Tehdit modeli

- **Yanlış güven** — Sağlayıcı adı, önbellek eşleşmesi veya imza tek başına yürütme hakkı vermez. Eski bir kilit yeni içeriğe uygulanamaz. Host'un sürüm tabanı politikayı geriye almayı engeller.
- **İzinlerin başka amaçla kullanılması** — İşlemin etkisi ve hedefi güvenilir katalogdan gelir. Okuma bağlantısı üzerinden yazma, yeni araç ekleme ve yönlendirme yapılamaz. Başka kayda ait kimlik backend tarafından reddedilir.
- **Sahte kullanıcı arayüzü ve model yönlendirme** — Yalıtılmış içerik host etiketiyle sınırlandırılır. Giriş, parola, ödeme ve onay kontrolleri misafir içeriğine gömülemez. Misafir açıklaması yetkili açıklama olarak kullanılamaz.
- **Hizmet kesintisi** — Zaman, bellek veya protokol ihlalinde o yerleşim sonlandırılır. Kardeş yerleşimler çalışmaya devam eder. Otomatik tekrar döngüsü yoktur.

> **Denetim izi** — Kayıtlar karar sınıfı, politika sürümü, kısaltılmış içerik özeti, geçici iz kimliği, süre ve kota nedenini içerir. Ham veri, oturum tanıtıcısı, girdi, çıktı, model metni, token ve kişisel bilgi kaydedilmez. Politika kopyası veya stack trace kullanıcıya sunulmaz.

---

# Motorda değişecek noktalar

**İncelenen taban** · PWFabric 5.0.0 adayı, commit `7d6dd5b`. Aşağıdaki dosyalar uygulama rehberidir. Bir tüketicinin bunları import etmesi gerekmez. Yol kökü aksi belirtilmedikçe `packages/` dizinidir.

| Mevcut nokta | Uygulama kararı |
|---|---|
| `pack/src/hash.ts` ve `compiler/src/screen.ts` | İçerik kimliği ve statik taramayı koru. İzin kararını ayrı üret. Tarama sonucu güveni yükseltmesin. |
| `cli/src/dev/assemble.ts` ve `compile.ts` | Planı derlemeden önce çıkar, çıkan baytlara bağla. Paketlenmiş modül, ortak yardımcı ve önbellek isabetini de kontrol et. |
| `cli/src/dev/static-paint.ts` | İlk HTML için modül çalıştırılıyor. İzole girdileri değerlendirme aşamasından önce çıkar. Node VM'i güvenlik sınırı sayma. |
| `runner/src/block-registry.ts` ve `runner/src/embed/load-blocks.ts` | Statik, dinamik, erken yükleme ve gömülü yükleme aynı kararı uygulasın. Sonradan kayıt yaparak kararı geçersiz kılma. |
| `runtime/src/render/dynamic-block-loader.ts` | Tür bazlı global kayıt ile yetki paylaşma. Misafirleri import etme. Yalnızca güvenilir, sabitlenmiş modülleri doğrudan yükle. |
| `runtime/src/connectors/module-loader.ts` | Doğrulanmış modül baytlarını import eden yol yalnızca host koduna açık olsun. Misafirler için katalogdaki operasyonu seç. |
| `runner/src/interaction/surface.ts` | DOM üzerinden `pw:publish` yalnızca güvenilir bileşenlere ait. İzole kaydı host doğrudan yerleşim kapsamına bağlasın. |
| `runner/src/interaction/controller.ts` | Projeksiyonları saklamadan önce filtrele. UI ve programatik işlemleri ortak yürüt. Gönderim başladıktan sonraki belirsiz istisnaları `failed` olarak yutma. |
| `runner/src/mount-app.ts` ve `interaction/resource-scope.ts` | Eşzamanlı iptali koru. Asenkron sonlandırma için ayrıca beklenebilir bir kapanış bariyeri ekle. |

> **Mevcut deney** — Depo kökündeki `tools/isolated-block` Node Worker içinde QuickJS ile metin hesaplar. Host metni React çocuğu olarak çizer. Genel tarayıcı sandbox'ı, izin denetçisi, güvenli connector veya keyfi framework desteği içermez.

---

# Teslim planı ve uyumluluk

## Sözleşmeler nerede yaşar?

- **Contracts** saf veri tipleri, şemalar, sürüm ve hata sözlüğünü taşır. MCP, React, browser ve Node bağımlılığı almaz.
- **Pack ve CLI** girdileri okuyup yürütme planı üretir. Derleme çıktısı kullanıcı oturumu, token, yerel dizin veya zaman damgası içermez. Aynı girdi ve politika ile iki build aynı özeti vermelidir.
- **Runtime** saf izin ve projeksiyon kurallarını mevcut action, state ve form mekanizmalarına bağlar. Platform adaptörünün import edilmesi zorunlu değildir.
- **Runner ve host** güven kökünü, adaptörleri, gerçek kullanıcı onayını ve lifecycle yönetimini sağlar. MCP host'u yalnızca Interaction sözleşmesini tüketir. Kullanılmayan izolasyon profillerinin VM kodu normal sayfayla yüklenmez.

## Uygulama sırası

| Sıra | İş | Çıkış koşulu |
|---|---|---|
| A | Sözleşmeler, envanter, politika, kilit ve ret yolları | Tek bir çalıştırılabilir giriş dahi kararsız kalmıyor. |
| B | Derleme, ilk çizim, registry ve loader kapıları | Reddedilen modül hiçbir aşamada çalışmıyor. |
| C | Veri görünümü ve başsız hesaplama | Aynı örnek iki farklı host'ta eşdeğer sonuç veriyor. |
| D | Connector vekili, ortak işlem onayı, MCP ve kapanış | Yetki, güncellik ve kaynak testleri geçiyor. |
| E | Tarayıcılar, olumsuz testler, sürüm ve yük | Zorunlu testler geçiyor. Kanıtlar adayın özetine bağlanıyor. |

## Geçiş

Mevcut 5.0 paketleri otomatik olarak güvenilir kabul edilmez. Önce yalnızca envanter raporu çıkarılır. Host bileşenleri açıkça sabitlenir. Diğerleri izinli veri veya hesaplama profiline taşınır. Yeni dağıtımda rapor modu çalışma izni vermez. Zorunlu öğe engellenirse yayın başarısız olur. Önceki sürüme dönüş yalnızca halen izinli, bütün bir sürümle yapılabilir.

---

# Kabul kapısı

Bu matris uygulanacak testleri tanımlar. **Şema kontrolünün geçmesi, güvenli yürütme kanıtı değildir.** Her koşuda motor ve çıktı özeti, host, profil, beklenen karar, gerçek karar ve hassas veriden arındırılmış kanıt gerekir.

| Grup | Kanıt ve başarı koşulu |
|---|---|
| A · Kaynak | Onaysız, bozuk, güncellenmiş ve geçişli bağımlılıklar hiçbir giriş yolunda çalışmaz. İki temiz üretim aynı çıktıyı verir. |
| B · Çizim | Önizleme, ilk HTML, hydration, statik ve dinamik registry aynı kararı verir. Kontrollü metin düz metin kalır. |
| C · Sınırlar | Misafir host nesnesi, belge, ağ, depolama, credential ve kardeş instance'a erişemez. Yasak hedeflere giden istek sayısı sıfırdır. |
| D · Etkileşim | İnsan ve MCP aynı anda aynı state'i gözler. Yetkisiz eylem keşfedilmez. Değişmiş veriyle eski onay kullanılamaz. |
| E · Hata | Kota, gecikme, kapanış ve kısmi başlangıçta yeni işlem durur. Etkisi belirsiz yazma yinelenmez. |
| F · Kaynak | Her desteklenen host'ta 1.000 döngüden sonra açık misafir kaynağı kalmaz. Bellek eğilimi ve zaman bütçeleri raporlanır. |

## Go / No-go

İlk sürüm için her etkin profil Chromium, Firefox, WebKit ve ilgili başsız host üzerinde kendi kapsamındaki zorunlu vakaları geçer. Desteklenmeyen profiller için ret testi zorunludur. İzole yürütme özelliği sunulmayan bir host, profil desteklediğini bildiremez. Ağ ve kaynak kısıtları bağımsız gözlemle doğrulanır.

Tek bir yetki aşımı, beklenmeyen kod çalışması, sır sızıntısı, host kontrolünün kaybı veya onaysız yan etki sürümü durdurur. Engelli vakalar onay sayılmaz. Electron, Capacitor, Teams ve SPFx için ayrı çalışma gerekir.

> **Teslimat** — Ayrıntılı vaka listesi `ACCEPTANCE.md`, önerilen veri sözleşmeleri `schemas/`, örnekler `examples/` ve tasarım doğrulayıcısı `check.py` içinde. Bu taslak bağımsız spec deposuna henüz alınmadı.
