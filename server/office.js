// Word and PowerPoint files written directly (no library): both formats are ZIP files with XML inside.
import { crc32, deflateRawSync } from 'node:zlib';
import { loadProject } from './context.js';
import { reportMd, slides } from './export.js';

function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), raw = Buffer.from(text), body = deflateRawSync(raw), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE(0x5a21, 12);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, body); dir.push(c, n); at += 30 + n.length + body.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22), k = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(k, 8); e.writeUInt16LE(k, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}
// Characters that XML 1.0 does not allow are dropped.
const x = (s) => String(s ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const types = (list) => `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${list.map(([p, t]) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join('')}</Types>`;

// ---------- Word ----------
const FONT = 'TH Sarabun New'; // the usual font for Thai university reports; Word substitutes it when missing
const runs = (s, base = '') => s.split(/(\*\*.+?\*\*|\*.+?\*)/).filter(Boolean).map((p) => {
  const b = /^\*\*(.+)\*\*$/.exec(p), i = !b && /^\*(.+)\*$/.exec(p);
  return `<w:r><w:rPr>${base}${b ? '<w:b/><w:bCs/>' : ''}${i ? '<w:i/><w:iCs/>' : ''}</w:rPr><w:t xml:space="preserve">${x(b?.[1] ?? i?.[1] ?? p)}</w:t></w:r>`;
}).join('');
const para = (s, style = '', extra = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>${runs(s)}</w:p>`;
function table(lines) {
  const cells = (r) => r.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')), [h, , ...b] = lines, n = cells(h).length, w = Math.floor(9026 / n);
  const row = (r, head) => `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells(r).slice(0, n).map((c) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F0EE"/>' : ''}</w:tcPr>${para(head ? `**${c || ' '}**` : c, 'TableText')}</w:tc>`).join('')}</w:tr>`;
  const line = (k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="B6B6B6"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${w * n}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(n)}</w:tblGrid>${row(h, true)}${b.map((r) => row(r, false)).join('')}</w:tbl><w:p/>`;
}
export function reportDocx(pid) {
  const p = loadProject(pid), out = []; let tb = [], inRefs = false;
  const flush = () => { if (tb.length > 1) out.push(table(tb)); tb = []; };
  for (const line of reportMd(pid).split('\n')) {
    if (line.startsWith('|')) { tb.push(line); continue; }
    flush();
    const h = /^(#{1,4}) (.*)/.exec(line);
    if (h) { out.push(para(h[2], h[1].length === 1 ? 'Title' : `Heading${h[1].length - 1}`)); if (h[1].length < 4) inRefs = /APA 7/.test(h[2]); } else if (line.startsWith('- ')) out.push(para(line.slice(2), 'Bullet'));
    else if (line.startsWith('> ')) out.push(para(`**${line.slice(2)}**`)); else if (line.trim()) out.push(para(line, inRefs && !/^\*[^*]+\*$/.test(line) ? 'Reference' : ''));
  }
  flush();
  const style = (id, name, ppr, rpr, based = 'Normal') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : `<w:basedOn w:val="${based}"/>`}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const size = (n) => `<w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`, bold = '<w:b/><w:bCs/>';
  const lang = p.lang === 'en' ? '<w:lang w:val="en-US"/>' : '<w:lang w:val="en-US" w:bidi="th-TH"/>';
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  return zip({
    '[Content_Types].xml': types([['/word/document.xml', 'wordprocessingml.document.main'], ['/word/styles.xml', 'wordprocessingml.styles'], ['/word/numbering.xml', 'wordprocessingml.numbering'], ['/word/footer1.xml', 'wordprocessingml.footer']]),
    '_rels/.rels': rels([['rId1', 'officeDocument', 'word/document.xml']]),
    'word/_rels/document.xml.rels': rels([['rId1', 'styles', 'styles.xml'], ['rId2', 'numbering', 'numbering.xml'], ['rId3', 'footer', 'footer1.xml']]),
    'word/document.xml': `${HEAD}<w:document ${W}><w:body>${out.join('')}<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/footer1.xml': `${HEAD}<w:ftr ${W}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`,
    'word/numbering.xml': `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="425" w:hanging="283"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    'word/styles.xml': `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}" w:eastAsia="${FONT}"/>${size(32)}${lang}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80"/></w:pPr></w:pPrDefault></w:docDefaults>${style('Normal', 'Normal', '', '')}${style('Title', 'Title', '<w:spacing w:after="240"/>', bold + size(48))}${style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="400" w:after="120"/><w:outlineLvl w:val="0"/>', bold + size(40))}${style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/>', bold + size(36))}${style('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="160" w:after="40"/><w:outlineLvl w:val="2"/>', bold + size(32))}${style('Bullet', 'List Bullet', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/>', '')}${style('TableText', 'Table Text', '<w:spacing w:after="0"/>', size(28))}${style('Reference', 'Reference', '<w:ind w:left="720" w:hanging="720"/>', '')}</w:styles>`,
  });
}

// ---------- PowerPoint (16:9, 12192000 x 6858000 EMU) ----------
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const col = (c) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
const box = (id, name, ph, [l, t, w, h], paras, anchor = 't') => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${ph}"${ph === 'body' ? ' idx="1"' : ''}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${l}" y="${t}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
const tp = (s, sz, c, { b = 0, bullet = false } = {}) => `<a:p><a:pPr${bullet ? ' marL="342900" indent="-342900"' : ' marL="0" indent="0"'}><a:lnSpc><a:spcPct val="110000"/></a:lnSpc><a:spcAft><a:spcPts val="800"/></a:spcAft>${bullet ? '<a:buClr><a:srgbClr val="B15F2C"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>' : '<a:buNone/>'}</a:pPr><a:r><a:rPr lang="th-TH" sz="${sz}" b="${b}">${col(c)}</a:rPr><a:t>${x(s)}</a:t></a:r></a:p>`;
const fitSize = (n) => (n < 220 ? 2600 : n < 420 ? 2200 : n < 700 ? 1800 : n < 1100 ? 1500 : 1200);
function chunk(s) { // long conclusions continue on another slide instead of shrinking until unreadable
  const out = []; let cur = '';
  for (const part of s.split(/\n+|(?<=[.!?]) |(?<= ) {1,}/).filter((v) => v?.trim())) { if (cur && (cur + part).length > 650) { out.push(cur.trim()); cur = ''; } cur += `${part.trim()}\n`; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
export function slidesPptx(pid) {
  const list = slides(pid).flatMap((s) => { const c = !s.cover && s.body ? chunk(s.body) : [s.body]; return c.map((body, i) => ({ ...s, title: c.length > 1 ? `${s.title} (${i + 1}/${c.length})` : s.title, body })); });
  const slide = (s, i) => {
    const ink = !!s.cover, fg = ink ? 'FFFFFF' : '111111', items = s.bullets || String(s.body || '').split('\n').filter(Boolean), sz = s.small ? 1300 : fitSize(items.join('').length);
    const shapes = ink
      ? box(2, 'Title', 'title', [914400, 1900000, 10363200, 1900000], tp(s.title, 4000, fg, { b: 1 }), 'b') + box(3, 'Body', 'body', [914400, 4050000, 9400000, 1800000], tp(s.body || ' ', 2000, 'B6B6B6'))
      : box(2, 'Title', 'title', [762000, 560000, 10668000, 900000], tp(s.title, 2800, fg, { b: 1 }), 'ctr') + box(3, 'Body', 'body', [762000, 1700000, 10668000, 4400000], items.map((b) => tp(b, sz, fg, { bullet: !!s.bullets })).join('') || '<a:p/>') + `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Number"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="10430000" y="6330000"/><a:ext cx="1000000" cy="280000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr rIns="0"/><a:p><a:pPr algn="r"/><a:r><a:rPr lang="en-US" sz="1100">${col('8D8D8D')}</a:rPr><a:t>${i + 1}</a:t></a:r></a:p></p:txBody></p:sp>`;
    return `${HEAD}<p:sld ${NS}><p:cSld><p:bg><p:bgPr>${col(ink ? '0A0A0A' : 'FFFFFF')}<a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  };
  const fonts = (k) => `<a:${k}><a:latin typeface="Leelawadee UI"/><a:ea typeface=""/><a:cs typeface="Leelawadee UI"/></a:${k}>`;
  const clr = (n, v) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`, fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const theme = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Research"><a:themeElements><a:clrScheme name="Research">${clr('dk1', '111111')}${clr('lt1', 'FFFFFF')}${clr('dk2', '0A0A0A')}${clr('lt2', 'F1F0EE')}${clr('accent1', 'B15F2C')}${clr('accent2', 'CF8047')}${clr('accent3', '97501F')}${clr('accent4', '8D8D8D')}${clr('accent5', 'B6B6B6')}${clr('accent6', 'E3E2DF')}${clr('hlink', 'B15F2C')}${clr('folHlink', '97501F')}</a:clrScheme><a:fontScheme name="Research">${fonts('majorFont')}${fonts('minorFont')}</a:fontScheme><a:fmtScheme name="Research"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  const ph = box(2, 'Title', 'title', [762000, 560000, 10668000, 900000], '<a:p/>') + box(3, 'Body', 'body', [762000, 1700000, 10668000, 4400000], '<a:p/>');
  const files = {
    '[Content_Types].xml': types([['/ppt/presentation.xml', 'presentationml.presentation.main'], ['/ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster'], ['/ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout'], ['/ppt/theme/theme1.xml', 'theme'], ...list.map((_, i) => [`/ppt/slides/slide${i + 1}.xml`, 'presentationml.slide'])]),
    '_rels/.rels': rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${list.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ...list.map((_, i) => [`rId${i + 3}`, 'slide', `slides/slide${i + 1}.xml`])]),
    'ppt/slideMasters/slideMaster1.xml': `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr>${col('FFFFFF')}<a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}${ph}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': `${HEAD}<p:sldLayout ${NS} type="obj"><p:cSld name="Title and content"><p:spTree>${TREE}${ph}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/theme/theme1.xml': theme,
  };
  list.forEach((s, i) => { files[`ppt/slides/slide${i + 1}.xml`] = slide(s, i); files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]); });
  return zip(files);
}
