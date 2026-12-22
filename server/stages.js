// The nine stages, research levels and option lists. `deps` drives the "needs review" propagation.
const S = (n, th, en, purpose, why, topics, deps, table) => ({ n, title: { th, en }, purpose, why, topics, deps, table });
const T = (s) => s.split('|').map((x) => { const [th, en] = x.split('/'); return { th, en }; });

export const STAGES = [
  S(1, 'แนวโน้มตลาด', 'Market Trend',
    { th: 'ดูว่าตลาดกำลังไปทางไหน ใหญ่แค่ไหน และน่าเข้าไปหรือไม่', en: 'See where the market is heading, how large it is and whether it is worth entering' },
    { th: 'ถ้าเลือกตลาดผิด งานออกแบบที่ดีก็ช่วยไม่ได้ ขั้นตอนนี้ให้ฐานตัวเลขและแรงผลักดันที่ทุกขั้นตอนถัดไปต้องอ้างถึง', en: 'A good design cannot rescue a poor market. This stage gives the figures and drivers that every later stage refers to.' },
    T('แนวโน้มตลาด/Market trends|ขนาดตลาด/Market size|อัตราการเติบโต/Growth rate|การเปลี่ยนแปลงทางสังคมและพฤติกรรมผู้บริโภค/Social and consumer change|ปัจจัยที่ส่งผลต่อตลาด/Market drivers|ความน่าสนใจของตลาด/Market attractiveness'), [],
    'market size and growth figures: columns metric, value, year, area, source'),
  S(2, 'การแบ่งส่วนตลาด', 'Customer Segmentation',
    { th: 'แบ่งผู้บริโภคเป็นกลุ่มที่ต่างกันจริง โดยมีข้อมูลรองรับ', en: 'Divide consumers into groups that truly differ, supported by data' },
    { th: 'คนทุกคนไม่ได้ต้องการสิ่งเดียวกัน การแบ่งกลุ่มที่ดีต้องวัดได้ เข้าถึงได้ ใหญ่พอ และแต่ละกลุ่มตอบสนองต่างกัน', en: 'People do not all want the same thing. Good segments are measurable, reachable, large enough and respond differently.' },
    T('หลักเกณฑ์การแบ่งส่วนตลาด/Segmentation criteria|กลุ่มผู้บริโภคที่มีข้อมูลสนับสนุน/Evidence-based segments|ลักษณะของแต่ละกลุ่ม/Segment profiles|ขนาดและศักยภาพ/Size and potential|ความแตกต่างระหว่างกลุ่ม/Distinctness check'), [1],
    'segment comparison: columns segment, defining traits, size, potential, how it differs from the others'),
  S(3, 'การเลือกกลุ่มเป้าหมาย', 'Targeting',
    { th: 'เลือกกลุ่มที่ควรมุ่งเน้น พร้อมเหตุผลและข้อแลกเปลี่ยน', en: 'Choose the group to focus on, with reasons and trade-offs' },
    { th: 'ทรัพยากรมีจำกัด การเลือกกลุ่มหนึ่งคือการไม่เลือกอีกกลุ่ม จึงต้องเทียบด้วยเกณฑ์เดียวกัน', en: 'Resources are limited. Choosing one group means passing on another, so compare them on the same criteria.' },
    T('ความน่าสนใจของแต่ละกลุ่ม/Segment attractiveness|กำลังซื้อ/Purchasing power|พฤติกรรม/Behaviour|ความต้องการ/Needs|ความสามารถในการเข้าถึง/Accessibility|ศักยภาพทางธุรกิจ/Business potential|ข้อดีและข้อเสียของแต่ละกลุ่ม/Pros and cons|กลุ่มเป้าหมายที่แนะนำ/Recommended target'), [1, 2],
    'targeting matrix: columns segment, purchasing power, need strength, accessibility, business potential, fit with brief'),
  S(4, 'พฤติกรรมผู้บริโภค', 'Consumer Behavior',
    { th: 'เข้าใจว่ากลุ่มเป้าหมายใช้ชีวิต ซื้อ และใช้งานจริงอย่างไร', en: 'Understand how the target group really lives, buys and uses products' },
    { th: 'สิ่งที่คนพูดกับสิ่งที่คนทำมักไม่ตรงกัน พฤติกรรมจริงจึงเป็นหลักฐานที่แข็งแรงกว่าความเห็น', en: 'What people say and what they do often differ. Actual behaviour is stronger evidence than opinion.' },
    T('พฤติกรรมการใช้ชีวิต/Lifestyle|พฤติกรรมการซื้อและใช้งาน/Purchase and usage|ความถี่ในการซื้อ/Purchase frequency|ช่องทางการซื้อ/Purchase channels|ปัจจัยในการตัดสินใจ/Decision factors|พฤติกรรมเฉพาะที่เกี่ยวข้องกับโจทย์/Brief-specific behaviour'), [3],
    'behaviour summary: columns behaviour, frequency or share, context, implication'),
  S(5, 'ความต้องการและ Insight', 'Consumer Needs & Insight',
    { th: 'หาเหตุผลเบื้องหลังพฤติกรรม และความต้องการที่ยังไม่มีใครตอบ', en: 'Find the reasons behind behaviour and the needs nobody meets yet' },
    { th: 'Insight ไม่ใช่ข้อเท็จจริง แต่เป็นคำอธิบายว่าทำไม จึงต้องแยกให้ชัดว่าส่วนใดมีหลักฐาน ส่วนใดเป็นการตีความ', en: 'An insight is not a fact but an explanation of why, so evidence and interpretation must be kept apart.' },
    T('ความต้องการพื้นฐาน/Functional needs|ความต้องการทางอารมณ์/Emotional needs|แรงจูงใจ/Motivations|ความคาดหวัง/Expectations|ความต้องการที่ยังไม่ได้รับการตอบสนอง/Unmet needs|Consumer Insight จากหลักฐาน/Evidence-based insight'), [3, 4],
    'need map: columns need, type (functional/emotional), evidence strength, currently met by'),
  S(6, 'โอกาสและแนวคิดหลัก', 'Opportunity & Core Idea',
    { th: 'แปลงหลักฐานเป็นโอกาส และเทียบแนวคิดหลักหลายทาง', en: 'Turn evidence into opportunities and compare several core ideas' },
    { th: 'แนวคิดแรกมักไม่ใช่แนวคิดที่ดีที่สุด การเทียบหลายทางช่วยลดอคติ และกลับมาปรับได้หลังศึกษา Pain Point', en: 'The first idea is rarely the best. Comparing several reduces bias, and you can return here after the Pain Point stage.' },
    T('โอกาสทางธุรกิจ/Business opportunities|ช่องว่างในตลาด/Market gaps|Opportunity Theme/Opportunity theme|Core Idea/Core idea|ทางเลือกหลายแนวทาง/Alternative directions'), [1, 3, 5],
    'core idea comparison: columns idea, gap addressed, evidence strength, feasibility, fit with brief'),
  S(7, 'ปัญหาและโอกาสผลิตภัณฑ์', 'Pain Point & Product Opportunity',
    { th: 'พิสูจน์ว่าปัญหามีจริง รุนแรงพอ และยังไม่มีทางแก้ที่ดี', en: 'Test whether the problem is real, serious enough and still badly solved' },
    { th: 'ผลิตภัณฑ์จำนวนมากล้มเหลวเพราะแก้ปัญหาที่ไม่มีใครเจ็บจริง ความรุนแรงและความถี่คือตัวชี้ว่าควรทำต่อหรือไม่', en: 'Many products fail by solving a problem that hurts nobody. Severity and frequency show whether to continue.' },
    T('ปัญหาที่เกิดขึ้นจริง/Real problems|สาเหตุของปัญหา/Root causes|ความรุนแรงและความถี่/Severity and frequency|วิธีแก้ที่ผู้บริโภคใช้อยู่/Current workarounds|ผลิตภัณฑ์ที่มีอยู่ในตลาด/Existing products|ความต้องการที่ยังเหลืออยู่/Remaining unmet need|ความคุ้มค่าในการพัฒนา/Worth developing?'), [4, 5, 6],
    'pain point matrix: columns pain point, cause, severity, frequency, current solution, gap'),
  S(8, 'ออกแบบและพัฒนาผลิตภัณฑ์', 'Product Design & Development',
    { th: 'กำหนดผลิตภัณฑ์: ใช้อย่างไร ทำอะไรได้ และต่างจากของเดิมตรงไหน', en: 'Define the product: how it is used, what it does and how it differs' },
    { th: 'ทุกฟังก์ชันต้องโยงกลับไปหา Pain Point ได้ ฟังก์ชันที่โยงไม่ได้คือต้นทุนที่ไม่มีเหตุผล', en: 'Every function must trace back to a pain point. One that cannot is cost without a reason.' },
    T('แนวคิดผลิตภัณฑ์/Product concept|รูปแบบการใช้งาน/Use scenario|ฟังก์ชันหลัก/Core functions|ฟังก์ชันเพิ่มเติม/Extra functions|ขนาดและรูปแบบ/Size and form|คุณค่าที่ส่งมอบ/Value proposition|ความแตกต่างจากผลิตภัณฑ์ที่มีอยู่/Differentiation|ความเป็นไปได้ในการผลิตและจำหน่าย/Production and sales feasibility'), [5, 6, 7],
    'function traceability: columns function, pain point it solves, priority, comparable product'),
  S(9, 'วัสดุและงานวิจัยสนับสนุน', 'Material & Supporting Research',
    { th: 'เลือกวัสดุและกระบวนการผลิต พร้อมงานวิจัยที่ยืนยันว่าทำได้จริง', en: 'Choose materials and processes, with research showing it can be done' },
    { th: 'แนวคิดจะเป็นผลิตภัณฑ์ได้เมื่อวัสดุ ความปลอดภัย และต้นทุนไปด้วยกันได้', en: 'A concept becomes a product only when material, safety and cost work together.' },
    T('การเลือกวัสดุ/Material selection|คุณสมบัติของวัสดุ/Material properties|ข้อดีและข้อจำกัด/Advantages and limits|เทคโนโลยีที่เกี่ยวข้อง/Related technology|กระบวนการผลิต/Manufacturing process|ความปลอดภัย/Safety|ต้นทุนเบื้องต้น/Initial cost|งานวิจัยที่สนับสนุน/Supporting research'), [7, 8],
    'material comparison: columns material, key properties, limits, process, safety, cost indication'),
];

// These numbers are what makes the four levels really different. web/academic = queries per round.
export const LEVELS = {
  quick: { rounds: 1, web: 2, academic: 1, perQuery: 4, depth: 'basic', chars: 2500, maxSources: 10, fullText: 0, doiChecks: 2, verify: false },
  standard: { rounds: 2, web: 3, academic: 2, perQuery: 5, depth: 'basic', chars: 5000, maxSources: 20, fullText: 0, doiChecks: 6, verify: false },
  academic: { rounds: 2, web: 2, academic: 4, perQuery: 8, depth: 'basic', chars: 9000, maxSources: 28, fullText: 5, doiChecks: 16, verify: true },
  deep: { rounds: 3, web: 4, academic: 4, perQuery: 8, depth: 'advanced', chars: 12000, maxSources: 40, fullText: 10, doiChecks: 24, verify: true },
};
export const ASSESS_BATCH = 10;
/** Upper bound for one research run, shown to the user before starting. The plan itself costs one more AI call. */
export function estimate(level) {
  const l = LEVELS[level], perDepth = l.depth === 'advanced' ? 2 : 1;
  return { ai: (l.rounds - 1) + Math.ceil(l.maxSources / ASSESS_BATCH) + 1 + (l.verify ? 1 : 0), tavily: l.rounds * l.web * perDepth + Math.ceil(l.fullText / 5), openalex: l.rounds * l.academic, crossref: l.doiChecks };
}
export const SOURCE_TYPES = ['research', 'journal', 'government', 'market_research', 'company', 'news', 'web'];
export const GEO = ['thailand', 'international', 'custom', 'compare'];

export function downstream(n) {
  const out = new Map();
  for (const s of STAGES) {
    if (s.n <= n) continue;
    if (s.deps.includes(n)) out.set(s.n, 'direct');
    else if (s.deps.some((d) => out.has(d))) out.set(s.n, 'indirect');
  }
  return out;
}
