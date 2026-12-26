# راصد — Rased Kalam

تطبيق ويب (PWA) لرصد إحصائيات وأحداث مباريات كرة القدم بالصوت بالعامية المصرية: تتكلم، الكلام يتحول لنص على الجهاز، والذكاء الاصطناعي يوزّع الأحداث على جدول اللاعبين، وبعد الماتش يطلع تحليل ونصائح تكتيكية.

## كيف بيشتغل

- **الصوت لنص:** Web Speech API في المتصفح (`SpeechRecognition`, لغة `ar-EG`). مفيش أي رفع للصوت على السيرفر. لو المتصفح مش داعم، بيظهر مربع الكتابة المباشر.
- **فهم الكلام:** السيرفر بيبعت النص لموديل SovereignEG المتوافق مع OpenAI ويستقبل JSON منظم (أحداث أو تحليل).
- **مفيش تخمين محلي للأحداث:** لو الـAI ما ردّش، الجملة تفضل في السجل بحالتها ومحاولة إعادة، ومفيش حدث بيتسجل من غير موديل.

## سلسلة الاحتياط (الـAI مش بيوقف اللاعب)

كل طلب فهم بيمشي على السلسلة دي بالترتيب، وكل خطوة محسوبة على ساعة واحدة (`budgetMs`) عشان الطلب ما يعلّقش أبداً:

1. **الموديل الأساسي** (`deepseek-v4-flash`) على أول مفتاح سليم.
2. **إعادة محاولة واحدة** بعد تأخير قصير (`350ms` ثم يتضاعف) لو الخطأ مؤقت: `5xx`، مشكلة شبكة، رد فاضي أو مش JSON.
3. **تبديل المفتاح** لو المشكلة في المفتاح نفسه: `401` (ملغي) أو `402` (مفيش رصيد) أو `429` (تجاوز الحد). المفتاح بيرتاح (cooldown) والباقي بيكمل.
4. **تبديل الموديل** لـ`Qwen3.8-27B-FP8` (المغطى من بدل خطة الطالب) لو الأساسي فشل أو اتأخر. موديل بطيء مش بيتعاد عليه، بياخد مكانه الموديل اللي بعده فوراً.
5. **Gemini** كاحتياطي أخير بره سوفيرن (لو `GEMINI_API_KEY` متظبط).
6. لو كله وقع: اللاعب بيشوف رسالة واضحة (`الـAI مش متاح دلوقتي — بيحاول تلقائيًا`) والتطبيق بيعيد الجملة لوحده ٣ مرات كل ٢٠ ثانية قبل ما يسيبها للاعب بزر «إعادة تحليل».

الملف اللي فيه السلسلة كلها: `api/_ai.ts`. كل الدوال بتستخدمه: `api/process-text.ts`، `api/generate-insights.ts`، `api/health.ts`، وسيرفر التطوير المحلي.

**اللي مش في إيدينا:** لو سوفيرن نفسها وقعت أو المفتاح اتلغى من الحساب، مفيش كود في راصد يخلي ديب سيك يشتغل. اللي بيحصل إن راصد يحوّل على Qwen أو Gemini ويكمّل، ولو الاتنين كمان واقعين اللاعب بيشوف رسالة واضحة والجملة بتستنى.

## الملفات

```
api/_ai.ts             عميل SovereignEG: مفتاح متعدد + retry + timeout + سلسلة موديلات + Gemini
api/process-text.ts    /api/process-text: الجملة → أحداث
api/generate-insights.ts /api/generate-insights: الإحصائيات → تحليل
api/health.ts          /api/health: الموديلات والمفاتيح وسياسة الاحتياط
server.ts              سيرفر التطوير المحلي (Express + Vite middleware)
server/rased-core.ts   بيعيد تصدير نفس دوال api/ عشان التطوير والإنتاج يبقوا نفس الكود
test/                  سيناريوهات الاحتياط (mock provider) + سكرين شوتس للتطبيق
```

## متغيرات البيئة

| المتغير | مطلوب | الوصف |
| --- | --- | --- |
| `SOVEREIGN_API_KEY` | نعم | مفتاح SovereignEG الأساسي (Bearer). |
| `SOVEREIGN_API_KEY_2` | لا | مفتاح تاني (حساب تاني) بيتاخد لو الأول اتلغى أو خلص رصيده أو اتحدد. |
| `SOVEREIGN_API_KEY_3` | لا | مفتاح تالت اختياري. |
| `SOVEREIGN_BASE_URL` | لا | افتراضي `https://backend.sovereigneg.com/v1`. |
| `SOVEREIGN_MODEL` | لا | الموديل الأساسي، افتراضي `deepseek-v4-flash`. |
| `SOVEREIGN_MODEL_2` | لا | موديل الاحتياط، افتراضي `SovereignEG/Qwen3.8-27B-FP8` (المغطى من بدل خطة الطالب). |
| `GEMINI_API_KEY` | لا | احتياطي أخير بره سوفيرن. |
| `BLOB_READ_WRITE_TOKEN` | لا | لكتابة سجل الجمل (textlog) على Vercel Blob. |

انسخ `.env.example` إلى `.env` محلياً، وحط نفس المتغيرات في Vercel (Project → Settings → Environment Variables).

## تشغيل محلي

```bash
npm install
npm run dev        # http://localhost:3000
```

## اختبار الاحتياط

```bash
npm run test:ai    # mock provider + 9 سيناريوهات على نفس handler الإنتاج
```

السيناريوهات: الأساسي سليم، الأساسي `500`، الأساسي بطيء، مفتاح `429`، مفتاح `401`، الكل واقع، Gemini بينقذ، رد فاضي، وتحليل الماتش.

## النشر على Vercel

المشروع جاهز للنشر كـ:
- static build من `vite build` → `dist/`
- دوال سيرفرلس من `api/` لمسارات `/api/*`

```bash
npx vercel --prod
```

أو اربط الريبو في Vercel وحدد `SOVEREIGN_API_KEY` في Environment Variables.

## فحص سريع بعد النشر

```bash
curl https://<domain>/api/health
# {"status":"ok","ai":"sovereigneg","model":"deepseek-v4-flash",
#  "modelChain":["deepseek-v4-flash","SovereignEG/Qwen3.8-27B-FP8"],
#  "keyConfigured":true,"keys":{"count":2,"cooling":0,...},
#  "resilience":{"budgetMs":20000,"attemptMs":8000,"attemptsPerTarget":2,...}}

curl -X POST https://<domain>/api/process-text \
  -H 'Content-Type: application/json' \
  -d '{"text":"صلاح جاب جون ومرموش أسيست","players":["محمد صلاح","عمر مرموش"]}'
# {"success":true,"events":[...],"source":"ai","ai":{"model":"deepseek-v4-flash","attempts":1,...}}
# "ai":{"model":"SovereignEG/Qwen3.8-27B-FP8","degraded":true} معناها إن الأساسي وقع والحمد لله الاحتياطي شالها
```
