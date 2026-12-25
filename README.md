# راصد — Rased Kalam

تطبيق ويب (PWA) لرصد إحصائيات وأحداث مباريات كرة القدم بالصوت بالعامية المصرية: تتكلم، الكلام يتحول لنص على الجهاز، والذكاء الاصطناعي يوزّع الأحداث على جدول اللاعبين، وبعد الماتش يطلع تحليل ونصائح تكتيكية.

## كيف بيشتغل

- **الصوت لنص:** Web Speech API في المتصفح (`SpeechRecognition`, لغة `ar-EG`). مفيش أي رفع للصوت على السيرفر. لو المتصفح مش داعم، بيظهر مربع الكتابة المباشر.
- **فهم الكلام:** السيرفر بيبعت النص لموديل SovereignEG المتوافق مع OpenAI ويستقبل JSON منظم (أحداث أو تحليل).
- **Fallback محلي:** لو الـAI اتأخر أو وقع، فيه محلل مصري محلي (`server/parsers.ts`) بيسجل الحدث فوراً من غير إنترنت.

## الملفات

```
server/sovereign.ts    عميل SovereignEG (chat/completions متوافق مع OpenAI)
server/rased-core.ts   الـprompts ومنطق /api/process-text و /api/generate-insights
server/parsers.ts      التحليل المحلي (fallback) وتنظيف JSON
server.ts              سيرفر التطوير المحلي (Express + Vite middleware)
api/*.ts               نفس المسارات كـVercel Serverless Functions
```

## متغيرات البيئة

| المتغير | مطلوب | الوصف |
| --- | --- | --- |
| `SOVEREIGN_API_KEY` | نعم | مفتاح SovereignEG (Bearer). |
| `SOVEREIGN_BASE_URL` | لا | افتراضي `https://backend.sovereigneg.com/v1`. |
| `SOVEREIGN_MODEL` | لا | افتراضي `SovereignEG/Qwen3.8-27B-FP8` (الموديل المشمول في خطط سوفيرن). |

انسخ `.env.example` إلى `.env` محلياً، وحط نفس المتغيرات في Vercel (Project → Settings → Environment Variables).

## تشغيل محلي

```bash
npm install
npm run dev        # http://localhost:3000
```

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
# {"status":"ok","ai":"sovereigneg","model":"SovereignEG/Qwen3.8-27B-FP8","keyConfigured":true,...}

curl -X POST https://<domain>/api/process-text \
  -H 'Content-Type: application/json' \
  -d '{"text":"صلاح جاب جون ومرموش أسيست","players":["محمد صلاح","عمر مرموش"]}'
# {"success":true,"events":[...],"source":"ai"}   ← "source":"local" معناها إن الـAI مردّش
```
