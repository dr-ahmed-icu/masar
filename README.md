# مسار — تطبيق GPS عربي

موقعك بدقة، بحث عن أي مكان، مسار بالعربية وبالمشي، عداد سرعة، تسجيل رحلات، خرائط أوفلاين، وشبكة القطارات المصرية.

- **الويب:** https://dr-ahmed-icu.github.io/masar/
- **أندرويد:** من صفحة Releases

## مصادر البيانات (كلها مفتوحة ومجانية)
- الخرائط: © مساهمو OpenStreetMap (بلاطات osm.org الرسمية)
- البحث: Nominatim · حساب المسار: Valhalla (FOSSGIS)
- شبكة القطارات: مستخرجة من OpenStreetMap عبر Overpass API (`tools/build_rail.py`)

مفيش مفتاح API مدفوع ولا خدمة بفلوس.

## البناء
- الويب: ملفات ثابتة في الجذر.
- أندرويد: `tools/build_apk.sh <versionCode> <versionName>` (Android SDK + JDK 17).
