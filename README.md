# سحابة — مختبر تطبيقات Android

لوحة التحكم تتصل بمحاكي Android 14 داخل Docker. تدعم رفع وتثبيت APK حتى 500 MB، تشغيله وإيقافه، بث الشاشة بلقطات دورية، إرسال النقرات والسحب، تغيير دقة الشاشة والشبكة واللغة، وأوامر أزرار النظام وقراءة سجلات Android. إعادة التعيين تعيد الدقة واللغة والشبكة وتمسح السجلات ثم تعيد تشغيل المحاكي؛ لا تمسح بيانات التطبيقات المثبتة. لا تحتاج الخلفية إلى Docker socket؛ في إعداد النشر تتصل بالمحاكي عبر ADB على منفذ محلي.

## المتطلبات

- Ubuntu/Linux x86_64 مع KVM متاح في `/dev/kvm`، وDocker Engine وDocker Compose plugin.
- Node.js 20 أو أحدث وAndroid Debug Bridge (`adb`).
- نطاق DNS يشير إلى الخادم، مع السماح بمنفذي TCP 80 و443 للحصول على شهادة TLS.

يحتاج المحاكي إلى افتراضية عتادية وذاكرة مناسبة. لن يبدأ إعداد Compose على المضيف الحالي إن لم يتوفر KVM.

## تطوير محلي

```sh
docker compose up -d
npm start
```

افتح <http://127.0.0.1:3000>. سيستخدم الخادم Docker CLI محليًا إن لم تضبط `ANDROID_ADB_HOST`.

## الموقع العام

ينشئ GitHub Actions معاينة ثابتة في فرع `gh-pages` عند الدفع إلى فرع `main`، من دون استخدام مساحة تخزين artifacts. لتفعيل الرابط، افتح **Settings → Pages** واختر **Deploy from a branch** ثم `gh-pages` ومجلد `/(root)`. قد يتطلب نشر مستودع خاص خطة GitHub مدفوعة؛ يمكن جعل المستودع عامًا بدلًا من ذلك. المعاينة لا تشغّل Android أو ChatGPT Actions؛ الميزات التفاعلية تحتاج تشغيل الخادم الخلفي ومحاكي KVM على مضيف Linux، وهو غير مستضاف ضمن GitHub Pages. تُبنى ملفات الموقع وحدها في `_site/`، ولا تُنشر ملفات الخادم أو إعداداته.

## النشر على خادم Linux

1. ثبّت Node.js و`adb` وDocker Compose، واجعل `/dev/kvm` متاحًا لـ Docker.
2. انسخ المشروع إلى `/opt/sahaba`، وأنشئ مستخدم خدمة وملف الرفع، ثم شغّل المحاكي:

   ```sh
   sudo useradd --system --create-home --home-dir /var/lib/sahaba sahaba
   sudo install -d -o sahaba -g sahaba /opt/sahaba/uploads
   sudo docker compose -f /opt/sahaba/docker-compose.yml up -d
   ```

3. ثبّت `deploy/sahaba.service` في `/etc/systemd/system/`، ثم فعّل الخلفية:

   ```sh
   sudo systemctl daemon-reload
   sudo systemctl enable --now sahaba
   ```

4. أنشئ مفتاحًا سريًا لتكامل ChatGPT واحفظه في ملف بيئة الخدمة:

   ```sh
   sudo install -d -m 700 /etc/sahaba
   sudo bash -c 'umask 077; printf "CHATGPT_API_KEY=%s\n" "$(openssl rand -hex 32)" > /etc/sahaba/sahaba.env'
   ```

   أعد تشغيل الخلفية بعد حفظ الملف.
5. عدّل قيمة `PUBLIC_URL` في `deploy/sahaba.service` إلى عنوان موقعك، ثم ثبّت الوحدة. ثبّت Caddy، وانسخ `deploy/Caddyfile.example` إلى `/etc/caddy/Caddyfile`. استبدل النطاق بمضيفك، وأنشئ كلمة مرور مشفّرة عبر `caddy hash-password` وضع الناتج بدل `REPLACE_WITH_CADDY_PASSWORD_HASH`. أعد تحميل Caddy؛ سيتولى TLS والمصادقة الأساسية.
6. افتح الموقع عبر `https://<نطاقك>`. قد يستغرق أول إقلاع للمحاكي بضع دقائق.

## ربط ChatGPT

1. افتح إعدادات GPT مخصص في ChatGPT، ثم **Configure → Actions → Create new action**، واستورد `openapi/chatgpt-actions.yaml`.
2. غيّر `servers[0].url` في المخطط إلى نطاقك، ثم اختر **API Key → Bearer** وأدخل قيمة `CHATGPT_API_KEY` المحفوظة في `/etc/sahaba/sahaba.env`.
3. احفظ الـGPT. ارفع APK من لوحة سحابة أولًا؛ بعدها يستطيع ChatGPT فحص شجرة عناصر الشاشة، وتشغيل التطبيق وإيقافه، وإرسال نقرات وسحب، وضبط الدقة والشبكة، وقراءة السجلات.

يتجاوز Caddy مصادقة الموقع فقط لمسار `/api/ai/*`؛ هذه المسارات تتحقق من مفتاح Bearer مستقل. استبدل المفتاح في الجهتين عند تدويره. سيرسل تكامل ChatGPT نصوص الواجهة وسجلات التطبيق إلى ChatGPT؛ لا تستخدم بيانات اختبار سرية.

## الأمان

يربط إعداد النشر ADB وواجهة API على `127.0.0.1` فقط، ويضع Caddy أمام الموقع مع TLS ومصادقة أساسية. لا تغيّر عنوان API إلى `0.0.0.0` ولا تنشر منافذ ADB أو VNC إلى الإنترنت. المحاكي يشغّل APK مرفوعًا؛ استخدم مضيفًا معزولًا وملفات موثوقة، ولا تعتبر المحاكي حدًا أمنيًا كافيًا لتشغيل ملفات خبيثة.
