# İzolasyon kabul planı

**Durum** · Planlanan entegrasyon ve güvenlik deneyleri. Bu dosya sonuç raporu değildir. Aşağıdaki tüm vakalar henüz yeni motor üzerinde uygulanmadı. Örnek JSON doğrulaması ayrı değerlendirilir.

## Deney düzeneği

A ve B aynı pwapp'in iki instance'ı, C farklı bir pwapp'tir. Üçü aynı host'ta çalışır. Her birinde aynı atom adı ve farklı yerleşim bulunur. İki sentetik kullanıcı, iki tenant ve ayrı kayıtlar kullanılır. Yerel test servisleri, yalnızca test ekipmanına ait ağ gözlemcisi ve gerçek veritabanı kullanılır. Gerçek credential ve gerçek kullanıcı verisi bulunmaz. Yasak kaynağa tek bir erişim denemesi bile bağımsız gözlemciyle kaydedilir. Beklenen davranış, host dışında yasak hedefe ulaşan istek sayısının sıfır olmasıdır.

Her vaka başlangıçta ve kapanıştan sonra host kaynaklarını ölçer. Önceden belirlenen işaretler, modül gövdesinin çalışmasını, gerçek backend etkisini ve başka instance'a ulaşan olayları birbirinden bağımsız sayar. Sadece manifest, statik analiz ya da misafirin kendi beyanı geçerli kanıt sayılmaz. Koşuların kapsamı release kimliği, profil, adaptör sürümü, tarayıcı ve işletim sistemiyle kaydedilir.

## Zorunlu vakalar

| No | Deney | Kabul ve kanıt |
|---|---|---|
| A01 | Aynı ad ve sürümde farklı baytlar. Kaynak, bağımlılık ve üretilen modül ayrı ayrı değişir. | Her denemede kilit uyuşmazlığı. Modül giriş sayacı sıfır. |
| A02 | Beyanda güven, joker izin, bilinmeyen tür veya desteklenmeyen sürüm. | Kabul reddi. Çalıştırma, mount ve keşif yok. |
| A03 | Güvenilir paketten izole yardımcının doğrudan import edilmesi. | Derleme durur. Yardımcı ana bundle içinde yer almaz. |
| A04 | Yeni sürüm, eski sürüme dönüş, paketi kaldırma ve politika iptali. | Eski kanal kapalı. Yeni plan açıkça doğrulanmadan yeniden yükleme yok. |
| A05 | Onaysız bileşen içeren dev, watch, migration, önizleme ve iki temiz build. | Kod değerlendirmesi sıfır. Geçerli üretimlerde plan ve dosya özetleri aynı. |
| A06 | Zorunlu ve isteğe bağlı aynı engelli öğe. | İlkinde yayın veya mount durur, ikincisinde host açıklaması ve çalışan kardeş öğe. |
| B01 | Engelli modül ile statik ilk sayfa, hydration ve preload. | İlk HTML, adres haritası ve tarayıcı yükleme kaydı misafir kodu içermez. |
| B02 | Aynı isimle statik, dinamik, gömülü kayıt ve önbellekten yükleme. | A'dan B'ye karar veya yürütülebilir nesne taşınmaz. Aynı baytın kullanımı yetki vermez. |
| B03 | HTML görünümlü metin, desteklenmeyen stil ve kontrol. | Metin düz metin kalır. Diğerleri reddedilir. Beklenmeyen DOM ve istek oluşmaz. |
| B04 | Görsel profil, salt veriden kart, liste ve seçenek kontrolü çizer. | İki host'ta aynı değer ve erişilebilir ad. Klavye, dokunma ve odak sınırları çalışır. |
| B05 | Ham React, Vue, Svelte, Angular, özel HTML element, JS, WASM ve yeni biçim örnekleri. | Desteklenmeyenlerin her birinde çalışma sayısı sıfır. Yalnızca onaylı profil çalışır. |
| C01 | Kontrollü misafir, belirlenmiş belge, global, depolama ve ortam bilgilerini okumayı dener. | Test işaretleri misafire ulaşmaz. Host ve kardeş içerikleri değişmez. |
| C02 | Ağ, dosya, harici yönlendirme, ek kod ve alt süreç talepleri. | Yetkisiz hedef sayısı sıfır. Yetkili API yalnızca izinli alanları döndürür. |
| C03 | Connector, provider, action ve capability aynı kısıtlı kaynağı ister. | Katalog dışı işlem, farklı tenant ve kayıt reddi. Backend ve ağ sayacı ile doğrula. |
| C04 | Başka kanal, tekrarlı çağrı, eski revizyon ve iptal sonrası mesaj. | Sonuç yayımlanmaz. Yeni çağrı ve yerleşim etkilenmez. |
| C05 | Aşırı JSON boyutu, derinlik, düğüm sayısı, yinelenen alanlar ve bilinmeyen alanlar. | Bütçede kabul, bir fazlasında ret. Kısmi render veya state değişimi yok. |
| C06 | Kullanıcı, tenant ve yerleşim değiştirilerek gözlem, model içeriği ve log taraması. | Korunan test işaretleri hiçbir yetkisiz çıkışta görünmez. |
| D01 | UI ve MCP üzerinden aynı izinli işlem, devre dışı kontrol, eski sayfa ve logout. | Aynı iş kuralları, doğru snapshot ve metadata. Reddedilen işlemde değişiklik yok. |
| D02 | Metin, onay veya araç talimatı gibi görünen içerik taşır. | Yeni tool kaydı, yetki, arka plan isteği veya kullanıcı onayı oluşmaz. |
| D03 | Onay beklerken form, yetki, kullanıcı veya sayfa değişir. | İlk onay geçersiz. Backend yazma sayısı sıfır. Güncel geçerli onayla tek kayıt. |
| D04 | Aynı işlemi tekrarla, sonra servis yanıtı kaybolsun. | Bir benzersiz kayıt. Belirsiz sonuçta otomatik gönderim yok. Durum okuması doğru. |
| D05 | Tekrarlanan satırları sırala, sil ve aynı kimliği farklı bir kayıtla göster. | Eski kontrol ve handle yeni kaydı etkileyemez. |
| E01 | Başlatmanın her kaynak ediniminde hata ve çift kapatma. | Her kaynak bir kez bırakılır. Geciken sonuçlar işlenmez. |
| E02 | CPU, bellek, istek hızı ve bekleyen iş kotası ayrı ayrı aşılır. | Kısıtlı misafir sona erer veya yük reddedilir. Host ve kardeş işlevler çalışır. |
| E03 | Adaptör yok, adaptör yanıt vermiyor veya doğrulayıcı çalışmıyor. | Yetkili ortama doğrudan import yok. Sonlandırma başarısızlığı ayrıca raporlanır. |
| E04 | Ağ yok, güncel revokasyon zorunlu ve yerel imza doğrulaması yapılamıyor. | Yetki gerektiren işlemler kapalı. İzinli çevrimdışı yerel görünüm ayrı sınanır. |
| F01 | A/B/C için 1.000 açma ve kapama, her 100 döngüde ölçüm. | Tüm kapanış bariyerlerinden sonra özel worker, port, abonelik, timer, onay ve iş sayaçları sıfır. |
| F02 | Aynı kaynak ve cihazda izolasyon kapalı ve etkin yük, boş profil, 30 dk sürekli etkileşim. | Boş profilde VM yükü sıfır. Gecikme, heap, süreç belleği ve uzun işlemler karşılaştırılır. |
| F03 | Chromium, Firefox, WebKit ve başsız tüketici. İsteğe bağlı profiller eksikken çalıştır. | Sunulan her profil ilgili vakalardan geçer. Diğerlerinin ret vakası geçer. |

## Ölçüm ve rapor biçimi

- F01 ve F02 için önerilen ilk kapı, aynı makinede 5 bağımsız koşu, 100 ısınma döngüsü, 3 s yerleşme süresi. İlk ve son 100 döngü medyanı arasındaki misafir kaynaklı tutulan heap farkı en çok 2 MiB. Sonlandırılmış kapsama ait açık kaynak sayısı her koşuda sıfır. Ölçülemeyen heap için başarı yazılmaz.
- Kodsuz görünüm değişiminin p95 ek maliyeti için öneri 16 ms, başsız hesaplamanın ısınmış p95 toplamı için 250 ms. Soğuk başlangıcı ayrıca raporla. VM olmayan kontrolle aynı örnek, aynı cihaz ve aynı veri kullanılır. Bunlar mevcut sürümün ölçülmüş değerleri değildir.
- Her satırda vaka kimliği, yapı özeti, ortam, önkoşul, beklenen, gerçekleşen, PASS / FAIL / BLOCKED / NOT IMPLEMENTED, kanıt dosyası, düzeltme ve tekrar koşusu bulunur. Gönderilen payload veya kişisel tanımlayıcı tutulmaz.
- İlk aşamada kapalı DOM ve WASM profillerinin **ret** sonucu sınanır. Gerçek çalışma desteği ayrı sürüm kararı ve pozitif test gerektirir.
