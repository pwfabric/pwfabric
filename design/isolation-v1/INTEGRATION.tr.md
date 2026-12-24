# Uygulayıcı eki · Isolation 1.0 taslağı

> **Status (engine 5.3.0).** This is the original proposal, kept as written. Part of it shipped in 5.0; see [README.md](README.md) for what shipped and what did not, and [ACCEPTANCE.md](ACCEPTANCE.md) for each acceptance case. Statements below about the "current" engine describe the 5.0.0 candidate `7d6dd5b`.

Bu ek teknik bağlama kararlarını açıklar. Burada isimlendirilen yeni işlemler öneridir. Bugünkü PWFabric export listesine eklenmiş API'ler değildir.

## 1. Paket sahibi ile host arasındaki sınır

| Belge | Yazan | Doğrulayan | Geçerlilik |
|---|---|---|---|
| İhtiyaç beyanı | Paket yazarı | Pack ve CLI | Tek atomun sabitlenen kaynağı |
| Politika kayıtları | Dağıtım sahibi | CLI ve host | Tek uygulama, yayın ve yerleşim |
| Yürütme planı | Güvenilir derleme işi | Yayın doğrulayıcısı ve host | Tam çıktı ve profil sürümü |
| İşlem kataloğu | Host sahibi | Host ve ilgili backend | Onaylı işlem, bağlama ve veri şeması |
| Etkin yetki | Host'un çalışma zamanı denetçisi | Her kullanımda yeniden hesaplanır | Instance, kullanıcı, sayfa, yerleşim ve sürüm |
| Çağrı zarfı | Host'un kontrolündeki adaptör | Aynı kanalın karşı tarafındaki güvenilir uç | Tek çağrı, tek sonuç |

Paketin kendi verisinden bir politika, kullanıcı, kapsam, imza anahtarı, izinli katalog veya adaptör yüklenmez. Bu kural uygulamanın kendi yerel atomları için de geçerlidir. Host'un güvenilir bileşen listesi açıkça derlenmiş veya yönetilen dağıtımla sağlanır. Aynı yayıncıya ait yeni dosya, aynı sürümde yeni içerik ve kullanıcı tarafından yüklenen başka bir pwapp otomatik olarak bu listeye girmez. Geliştirme modu için ayrıcalıklı istisna yoktur.

**İlk geçiş kararı.** İhtiyaç dosyası dışarıdan bir tasarım girdisidir. Resmi format kabulüne kadar araçlar bugün bu belgeyi okumaz. Bir sonraki sözleşme sürümünde beyanın paket içerik kapsamına girmesi ve planın bu beyanın özetini bağlaması gerekir. Onaylı sürümden eski bir runner ile yeni izole yayın açılmamalıdır. Bunun için yeni yayın formatında zorunlu özellik sürümü ve eski loader'ın tanımadığı, ESM olmayan veri girdileri gerekir. Eski bir loader güvenlik özelliğini sessizce atlayabiliyorsa bu paket yayınlanamaz.

## 2. Yürütme planı

Üretici, kararlı sırada bir kayıt listesi üretir. Yeni format belirlenene kadar bu taslak, saklama dosyasının adına veya dizinine bağlanmaz. Her kayıt uygulama ve yerleşim anahtarını, kaynak ve çıktı özetlerini, beyan özetini, bağımlılık kapanışını, sınıfı, profil sürümünü, gerekli kotaları, izinli katalog sürümünü, host politika neslini ve zorunluluk bilgisini bağlar. Aynı yerleşime iki kayıt çakışmadır. Plan, çıktı dosyalarının yol ve özet dizinini de kapsar. Planın kendi imzası ve planın kendisi bu dizine dahil edilmez. İmza ayrıdır. Çevrimiçi veya statik host aynı doğrulamayı yapar.

Derleme sırasında kaynağın onaylanması son çıktının kabulü anlamına gelmez. Üretici önce izole yapıda adayı çıkarır. Host sahibi yayın planını, kaynak ve çıktı kimliklerini sabitler. Yayın doğrulaması, onaydan sonra değişmemiş aynı baytlar üzerinden gerçekleşir. İşletim anında tekrar bir URL'den farklı içerik alınıp doğrulamasız çalıştırılmaz. Kaynak haritaları, ham kod ve tanılama çıktıları yayımlanacak dizinin parçası değildir.

Önbellek için paylaşılabilen en geniş veri, içerik özeti doğrulanmış pasif baytlardır. Cache eşleşmesi kaynak/paket, kapanış, araç sürümü, seçenekler ve yürütme profili ile ayrıştırılır. Yetki, modül örneği, mutable state, promise, kanal, connector factory ve oturum bilgisi süreç genelinde aynı atom adıyla saklanmaz. Uygulama düzeyinde iki kurulum aynı isimli atomu farklı sürümlerle kullanabilir.

## 3. Adaptör yaşam döngüsü

| Geçiş | Gerekli davranış |
|---|---|
| Boş → Hazırlanıyor | Önce kapsam ve iptal kaydı, ardından doğrulanmış profil seçimi. Uygun adaptör yoksa sıfır değerlendirme. |
| Hazırlanıyor → Etkin | Dış süre gözetimi başlatılmış, özel kanal kurulmuş, operasyona ait giriş ve çıkış şemaları bağlanmış. Ancak bundan sonra keşif. |
| Etkin → Etkin | Sadece bu kanalın bekleyen tek çağrısına ait cevap bir kez tüketilebilir. Yeni işlem taze girdi ile başlar. |
| Hazırlanıyor / Etkin → Kapanıyor | İlk iş atomik olarak geçersiz kılmak. Başlatma promise'i sonradan çözülürse elindeki kaynak hemen kapatılır. |
| Kapanıyor → Kapalı | Aktif işler sonuçlandırılır, kanallar ve kayıtlar silinir, sahip olunan worker ve süreç sonu doğrulanır. |
| Kapanıyor → Karantina | Sınır içinde sonlanma doğrulanamadı. Adaptörü yeniden kullanma. Üst süreci sonlandır ve kanıt üret. |

Yürütücünün iç portu dört işlemden oluşur. `supports(profile, limits)` adaptörün güvenilir yetenek tablosuna bakar. `open(binding, signal)` özel bir yürütme oturumu verir. `evaluate(input, signal)` kısıtlı sonuç üretir. `close()` tekrar çağrıldığında aynı kapanış tamamlanmasını döndürür. Bu metotlar misafirden çağrılamaz. Sonlandırma beklenirken eski handle anında etkisizdir. Sonlandırma hatası başarı olarak işaretlenmez.

### Hesaplama adaptörünün çağrı biçimi

- `compute-js/1` kendi içinde tamamlanmış bir kaynak alır. Misafirin tek girişi salt okunur JSON metni, tek çıkışı JSON metni olan eşzamanlı bir hesaplamadır. Bu profil üçüncü taraf kodunun ana JavaScript ortamında import edilmesini gerektirmez. Kısıtlı VM içinde onaylı, paketler arası import yapmayan bir çalıştırma sarmalayıcısı kullanılır.
- Host tarafı güvenilir worker veya süreç açar. Worker, VM'in dışında kalır. Misafir ayrı VM'in standart kitaplığıyla sınırlıdır. Dış kaynak, modül çözümleyici, çevre değişkeni, zaman ve rastgelelik API'leri bağlanmaz. VM içinden ağ ve depolama çağrıları mümkün olmamalıdır. Tek başına bir Worker, Node vm, aynı sayfada bir iframe veya statik tarama bu profili sağlamaz.
- Misafir gideni yalnızca düz metin olarak verir. Adaptör bir VM nesnesi üzerinde serbest getter veya callback çalıştırmaz. Çıktı uzunluğu sınırları kopyalamadan önce, sonra tekrar doğrulanır. Mesaj boyutu başlık dahil UTF-8 baytlarıyla ölçülür. Başarısızlık durumunda yalnızca sınırlı hata sınıfı çıkar. Dış zamanlayıcı süresi VM'in hazırlanmasıyla başlar.
- İşlem başına yeni bir bağlam gerekir. Host güvenilir derleyici baytlarını tekrar kullanabilir. Dosya, oturum ve misafir global durumları başka çağrıya aktarılmaz. Görsel devamlılık mevcut PWFabric state'inden gelir. Diğer profillere otomatik geçiş yoktur.

## 4. Çağrı sırası ve yetki

1. Host, yerleşimin izinli girişlerinden bir projeksiyon çıkarır. `quantity` örneğinde tek alan onaylı sayıdır. Gerçek session ve tüm data source hiçbir zaman misafire iletilmez.
2. Misafir hesaplaması sonucu güvenilir adaptöre döner. Bekleyen çağrı kaydı yanıt alınır alınmaz tek seferde tüketilir. Çıktı şema, boyut, katalog, etkiler ve güncellik bakımından doğrulanır. Kısmi kabul yoktur.
3. Host kontrolü, kaydı yapan closure ile yerleşime bağlar. Doğrudan DOM özniteliği, olay adı veya tahmin edilebilir bir işlem adı sahiplik kanıtı değildir. İşlem kimliği için çakışmasız, Interaction 1.0 biçimine uygun bir host eşlemesi gerekir. Aynı işleme ait birden çok yerleşim bağımsız eşlenir.
4. İnsan girişi veya MCP aynı `AppInteraction.invoke` sözleşmesine bağlanır. AI kapalı olsa da bu yerel yol çalışır. MCP adaptörü isteğe bağlıdır. Keşif kapalıysa otomatik olarak erişim açılmaz. Gerekli yerel yürütücü kurulmamışsa kontrol etkinleşmez.
5. Mevcut controller aynı anda tek işlem kabul eder. Host'un kayıtlı handler'ı mevcut action yolunu kullanır. Aynı controller'a içeriden ikinci bir `invoke` göndermez. Tüm asenkron duraklardan sonra kapsam yeniden kontrol edilir. Taze sonuç tek seferde commit edilir. Projeksiyon yalnızca commit'ten sonra yeni revizyonla yenilenir. Aynı içeriğin tekrar çizilmesi revizyon üretmemelidir.
6. Host hem keşif hem gözlem hem de sonuçlar için ayrı redaksiyon uygular. `discover` yalnızca eylem listesini filtrelediği için gizli içerik `project` aşamasına girmeden çıkarılır. Kullanıcı değişiminde eski projeksiyonlar temizlenmeden yeni kimlikle gözlem yapılamaz.
7. Yan etkili istekte kullanıcı onayı, güvenilir özette gösterilen normalize edilmiş değerlerin tamamına bağlanır. Paket hiçbir zaman genel bir `approved` bayrağı alamaz. Host kullanıcı onayını tüketip etkiyi başlatır. Backend, başka istemciden de tetiklenebilen kritik işlemlerde onay kaydını sunucu tarafında doğrular. Sonucu bilinmeyen yazma için yalnızca aynı kullanıcıya açık durum sorgusu yapılır.

## 5. Host farkları

| Ortam | Uygulanabilecek ilk seçenek | Güvenli gerileme |
|---|---|---|
| Statik web | Veri görünümü ve destek kanıtı bulunan yerel hesaplama adaptörü | Vekil olmayan servisi ve karşılanmayan profili kapat. |
| Gömülü web | Aynı sözleşme, host'un enjekte ettiği katalog ve sınırlar | Ebeveyn uygulamanın geniş izinlerini miras alma. |
| Node ve test | Saf kararlar, veri ve izole hesaplama. Görünüm ağacı semantik çıktı olarak kalabilir. | DOM isteyen profili reddet. |
| İlerideki platform | Yeni host adaptörünün test edilmiş profilleri | Platform adından destek veya güven türetme. |

Tüm ortamlarda host izolasyonu sağlayamıyorsa doğrudan yürütme yasaktır. Güvenilir kod bir yazılım tedarik zinciri kararıdır. Aynı JavaScript ortamında çalışan bu koda karşı izin denetçisinin zorlayıcı bir sınır oluşturduğu iddia edilmez.
