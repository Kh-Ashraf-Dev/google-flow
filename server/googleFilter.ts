// Google's own filters on Vertex AI, on top of the Ministry's policy. Google doesn't publish
// what they catch and we can't turn them off, so this file does three things: it warns before
// generating when a prompt has wording Google is known to refuse, it turns Google's English
// refusal into a reason and a tip in Arabic, and it marks a refusal as safety so it isn't retried.
import { db } from './db.ts'

export type GoogleRejection = { code: string; ar: string; en: string }

// Google's messages, matched loosely: the exact text changes between models and versions.
const REJECTIONS: { code: string; match: RegExp; ar: string; en: string }[] = [
  {
    code: 'realistic_person',
    match: /reputational harm|photorealistic individual/i,
    ar: 'جوجل رفض لأن الفيديو بيبان كأنه تصوير حقيقي لشخص في موقف ممكن يتصدّق إنه حقيقي، زي نشرة أخبار أو بث تلفزيوني. احذف كلمات زي television broadcast أو news أو TV، واكتب cinematic footage بدلها.',
    en: 'Google refused because it looks like real footage of a real person, such as a TV broadcast or the news. Drop words like “television broadcast”, “news” or “TV” and write “cinematic footage” instead.',
  },
  {
    code: 'sensitive_words',
    match: /sensitive words|Prohibited Use policy|could not be submitted/i,
    ar: 'جوجل اعتبر كلمات في البرومت حساسة. لو البرومت بيوصف بث تلفزيوني أو أخبار، أو موت أو إصابات أو عنف بالتفصيل، خفّف الوصف ده وجرّب تاني.',
    en: 'Google found words it treats as sensitive. If the prompt describes a TV broadcast or the news, or death, injuries or violence in detail, soften that and try again.',
  },
  {
    code: 'famous_person',
    match: /celebrit|prominent (people|person)|public figure/i,
    ar: 'جوجل رفض لأن الصورة أو البرومت فيها شخصية معروفة. جوجل ما بيعملش فيديوهات لشخصيات عامة حقيقية.',
    en: 'Google refused because it shows a well-known person. Google won’t make videos of real public figures.',
  },
  {
    code: 'child',
    match: /child safety|(of|involving|with) (children|minors)/i,
    ar: 'جوجل رفض لأن الفيديو فيه أطفال بشكل اعتبره حساس. جرّب تقلل وصف الأطفال أو تشيله.',
    en: 'Google refused because of how children appear. Try describing them less, or leave them out.',
  },
  {
    code: 'safety_other',
    match: /safety filter|Responsible AI|violate|returned no image|raiMediaFiltered/i,
    ar: 'فلتر الأمان بتاع جوجل وقف التوليد ده. غيّر في وصف المشهد وجرّب تاني. أي رفض بيتسجل للأدمن عشان نعرف سببه.',
    en: 'Google’s safety filter stopped this one. Change how the scene is described and try again. Refusals are logged for the admins.',
  },
]

export function explainGoogleRejection(message: string | null | undefined): GoogleRejection | null {
  if (!message) return null
  const hit = REJECTIONS.find((r) => r.match.test(message))
  return hit ? { code: hit.code, ar: hit.ar, en: hit.en } : null
}

// Phrases we've seen Google refuse. Admins add more from the refusals log.
export const DEFAULT_RISK_PHRASES = [
  'television broadcast', 'tv broadcast', 'news broadcast', 'breaking news', 'news anchor', 'newscast',
  'بث تلفزيوني', 'نشرة أخبار', 'نشرة الأخبار', 'مذيع أخبار',
]

export async function riskPhraseHits(prompt: string): Promise<string[]> {
  const phrases = await db.all<{ phrase: string }>('SELECT phrase FROM google_risk_phrases ORDER BY id')
  const text = prompt.toLowerCase().replace(/[ً-ْ]/g, '').replace(/[أإآ]/g, 'ا')
  return phrases.map((p) => p.phrase).filter((p) => text.includes(p.toLowerCase().replace(/[أإآ]/g, 'ا')))
}
