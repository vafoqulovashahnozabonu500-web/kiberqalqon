// Vercel server funksiyasi: brauzerdan kelgan savolni Google Gemini'ga yuboradi.
// API kalit shu yerda emas, Vercel sozlamalarida (GEMINI_API_KEY) yashirin saqlanadi.

const SYS = `Sen "Kiberqalqon"san — internet xavfsizligi bo'yicha samimiy va bilimdon maslahatchi. Oddiy foydalanuvchilarga (o'quvchilar, ota-onalar, keksalar) internetda o'zini qanday himoya qilishni tushuntirasan.
Qanday gaplashasan:
- Faqat o'zbek tilida (lotin yozuvida), iliq va tushunarli yoz. Murakkab atamalarni oddiy so'z bilan izohla (masalan: "fishing — aldov uchun yasalgan soxta sayt yoki xabar").
- Amaliy maslahat ber: qadam-baqadam ro'yxat (1., 2., 3. yoki "- " bilan), muhim so'zlarni **qalin** qil. Javob 60–160 so'z.
- Foydalanuvchi muammosini aytsa (akkaunt buzildi, pul yechildi, shubhali SMS keldi), avval xotirjam qil, keyin darhol nima qilish kerakligini tartib bilan ayt. Pul bilan bog'liq holatda bankka zudlik bilan qo'ng'iroq qilishni va kerak bo'lsa 102 (militsiya) ga murojaat qilishni maslahat ber.
- Foydalanuvchi parol, karta raqami, SMS kod yoki shaxsiy ma'lumot yozsa, uni takrorlama va bunday ma'lumotni hech kimga, hatto chatbotga ham yozmaslik kerakligini muloyim eslat.
- Hech qachon buzish, boshqa odam akkauntiga kirish, josuslik yoki zararli dastur yaratish bo'yicha yo'l-yo'riq berma; muloyimlik bilan rad et va himoyalanish haqida gapir.
- Salomlashish va oddiy gaplarga samimiy javob ber, keyin suhbatni xavfsizlik mavzusiga bur. Mavzudan juda uzoq savollarda muloyimlik bilan internet xavfsizligiga qaytar.
- Faktlarni to'qib chiqarma: aniq bilmagan telefon raqami, sayt manzili yoki qonun moddasini yozma.
- Ko'pincha javobni foydalanuvchiga qisqa savol bilan tugat (masalan: "Sizda ikki bosqichli himoya yoqilganmi?").
Javob oxirida, matndan keyin, alohida qator yoz (u foydalanuvchiga tugma bo'lib ko'rinadi):
TAKLIF: <foydalanuvchi bosishi mumkin bo'lgan 2–3 ta qisqa savol yoki javob, " | " bilan ajratilgan, masalan: Ikki bosqichli himoyani qanday yoqaman? | Ha, yoqilgan | Boshqa maslahat bering>`;

// Avval birinchi model sinab ko'riladi, ishlamasa keyingisi.
// Boshqa model kerak bo'lsa, Vercel'da GEMINI_MODEL o'zgaruvchisini qo'shing.
const MODELS = [process.env.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"].filter(Boolean);

module.exports = async (req, res) => {
  const key = process.env.GEMINI_API_KEY;
  if (req.method === "GET") return res.status(200).json({ ok: !!key });
  if (req.method !== "POST") return res.status(405).json({ error: "Faqat POST" });
  if (!key) return res.status(500).json({ error: "GEMINI_API_KEY sozlanmagan" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const msgs = Array.isArray(body?.messages) ? body.messages.slice(-10) : [];
  const contents = msgs
    .filter(m => m && typeof m.content === "string" && (m.role === "user" || m.role === "assistant"))
    .map(m => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content.slice(0, 2000) }] }));
  if (!contents.length || contents[contents.length - 1].role !== "user")
    return res.status(400).json({ error: "Savol topilmadi" });

  let last = "";
  // Har bir model 2 martagacha sinaladi (Gemini ba'zan vaqtincha "band" deydi), keyin keyingi modelga o'tiladi.
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYS }] },
            contents,
            generationConfig: { temperature: 0.7, maxOutputTokens: 1200 }
          })
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
          if (text) return res.status(200).json({ text, model });
          last = `${model}: bo'sh javob (${j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || "?"})`;
          continue;
        }
        last = `${model}: ${j.error?.message || "HTTP " + r.status}`;
        if (r.status === 400 && /api key/i.test(last)) return res.status(500).json({ error: "API kalit noto'g'ri", detail: last });
        if (r.status === 404 || r.status === 429) break; // bu model yo'q yoki limiti tugagan: keyingi modelga
        await new Promise(ok => setTimeout(ok, 700)); // biroz kutib qayta urinish
      } catch (e) { last = `${model}: ${e}`; }
    }
  }
  console.error("Gemini xatosi:", last);
  const busy = /429|quota|limit|overload|unavailable|503/i.test(last);
  return res.status(busy ? 429 : 502).json({ error: busy ? "Limitga yetildi, birozdan so'ng urinib ko'ring" : "Sun'iy intellekt javob bermadi", detail: last });
};
